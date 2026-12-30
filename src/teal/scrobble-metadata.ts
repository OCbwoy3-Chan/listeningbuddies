import type { ScrobbleMetadata } from '@/auth/settings';
import { getArtistCredits } from '@/music/artist-credits';
import { mbid, musicBrainzJson } from '@/music/musicbrainz';
import { getAlbum, getArtist, getSong, type NavidromeConnection, type NavidromeSong } from '@/music/navidrome';

export const clientAgent = 'stream.kralsei.listeningbuddies/1.0.0';
export const playCollection = 'fm.teal.feed.play';

export type PlayItem = {
  trackName: string;
  trackMbId?: string;
  recordingMbId?: string;
  artists: { artistName: string; artistMbId?: string }[];
  releaseName?: string;
  releaseMbId?: string;
  duration?: number;
  isrc?: string;
  playedTime: string;
  submissionClientAgent: string;
};

export type PlayRecord = PlayItem & { $type: typeof playCollection };

function truncateName(value: string) {
  let bytes = 0;
  let result = '';
  for (const character of value) {
    const code = character.codePointAt(0)!;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    if (bytes > 256) break;
    result += character;
  }
  return result;
}

function mbUri(value?: string) {
  const id = mbid(value);
  return id ? `mbid:${id}` : undefined;
}

function isrcOf(value: NavidromeSong['isrc']) {
  const entries = Array.isArray(value) ? value : value ? [value] : [];
  return entries.map(item => item.replace(/-/g, '').trim().toUpperCase()).find(item => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(item));
}

function key(value?: string) {
  return value?.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function makePlayItem(song: NavidromeSong, playedTime: string, metadata: ScrobbleMetadata): PlayItem {
  const artists = getArtistCredits(song).map(artist => ({
    artistName: truncateName(artist.name),
    artistMbId: mbUri(song.artists?.find(entry => entry.id && entry.id === artist.id || key(entry.name) === key(artist.name))?.musicBrainzId),
  }));
  return {
    trackName: truncateName(song.title.trim()),
    trackMbId: mbUri(song.trackMbId),
    recordingMbId: mbUri(song.recordingMbId ?? song.musicBrainzId),
    artists,
    releaseName: metadata.album && song.album ? truncateName(song.album) : undefined,
    releaseMbId: metadata.album ? mbUri(song.releaseMbId) : undefined,
    duration: metadata.duration && song.duration && Number.isFinite(song.duration) && song.duration > 0 ? Math.round(song.duration) : undefined,
    isrc: isrcOf(song.isrc),
    playedTime,
    submissionClientAgent: clientAgent,
  };
}

type Recording = {
  id: string;
  title: string;
  length?: number;
  isrcs?: string[];
  releases?: { id: string; title: string }[];
  'artist-credit'?: { name: string; artist: { id: string; name: string } }[];
};

// Exact matching only. Ambiguous recordings or editions never produce IDs.
const searches = new Map<string, Promise<Recording[]>>();
async function findRecordings(item: PlayItem, song: NavidromeSong, signal?: AbortSignal): Promise<Recording[]> {
  if (!item.artists.length && !item.isrc) return [];
  const quote = (value: string) => '"' + value.replace(/["\\]/g, '\\$&') + '"';
  const query = item.isrc
    ? 'isrc:' + item.isrc
    : 'recording:' + quote(item.trackName) + ' AND artist:' + quote(item.artists[0].artistName);
  const searchKey = query;
  let task = searches.get(searchKey);
  if (!task) {
    task = musicBrainzJson<{ recordings?: Recording[] }>('/ws/2/recording?' + new URLSearchParams({ query, fmt: 'json', limit: '25' }), signal)
      .then(data => data.recordings ?? [])
      .catch(error => {
        searches.delete(searchKey);
        throw error;
      });
    searches.set(searchKey, task);
    if (searches.size > 200) searches.delete(searches.keys().next().value!);
  }
  const results = await task;
  return results.filter(recording => {
    if (key(recording.title) !== key(item.trackName) || !mbid(recording.id)) return false;
    if (item.recordingMbId && mbUri(recording.id) !== item.recordingMbId) return false;
    const credits = recording['artist-credit'] ?? [];
    if (item.artists.length && !item.artists.every(artist => credits.some(credit => key(credit.name) === key(artist.artistName) || key(credit.artist.name) === key(artist.artistName)))) return false;
    if (item.artists.length && credits.length !== item.artists.length) return false;
    if (song.album && !recording.releases?.some(release => key(release.title) === key(song.album))) return false;
    if (song.duration && recording.length && Math.abs(song.duration * 1000 - recording.length) > 5000) return false;
    return true;
  });
}

export async function enrichPlayItem(item: PlayItem, song: NavidromeSong, metadata: ScrobbleMetadata, connection?: NavidromeConnection, parentSignal?: AbortSignal): Promise<PlayItem> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parentSignal?.addEventListener('abort', cancel, { once: true });
  if (parentSignal?.aborted) cancel();
  const timeout = setTimeout(cancel, 10_000);
  try {
    return await enrich(item, song, metadata, connection, controller.signal);
  } finally {
    clearTimeout(timeout);
    parentSignal?.removeEventListener('abort', cancel);
  }
}

async function enrich(item: PlayItem, song: NavidromeSong, metadata: ScrobbleMetadata, connection: NavidromeConnection | undefined, signal: AbortSignal): Promise<PlayItem> {
  const result = { ...item, artists: item.artists.map(artist => ({ ...artist })) };
  if (connection) {
    // Navidrome's OpenSubsonic song musicBrainzId is the recording MBID,
    // while getAlbum/getArtist expose their respective entity IDs.
    const details = await getSong(connection, song.id, signal).catch(() => undefined);
    if (details) {
      const detailed = makePlayItem(details, result.playedTime, metadata);
      if (!result.artists.length || (!song.artists?.length && details.artists?.length)) result.artists = detailed.artists;
      result.recordingMbId ??= mbUri(details.recordingMbId ?? details.musicBrainzId);
      result.trackMbId ??= mbUri(details.trackMbId);
      result.releaseMbId ??= metadata.album ? mbUri(details.releaseMbId) : undefined;
      result.releaseName ??= detailed.releaseName;
      result.duration ??= detailed.duration;
      result.isrc ??= isrcOf(details.isrc);
      for (const artist of result.artists) {
        artist.artistMbId ??= mbUri(details.artists?.find(entry => key(entry.name) === key(artist.artistName))?.musicBrainzId);
      }
    }
    const albumId = song.albumId || details?.albumId;
    const artists = getArtistCredits(details ? { ...song, ...details } : song);
    await Promise.all([
      ...(metadata.album && !result.releaseMbId && albumId ? [
        getAlbum(connection, albumId, signal).then(album => {
          result.releaseMbId ??= mbUri(album.musicBrainzId);
          result.releaseName ??= album.name ? truncateName(album.name) : undefined;
        }).catch(() => undefined),
      ] : []),
      ...result.artists.filter(artist => !artist.artistMbId).map(async artist => {
        const id = artists.find(entry => key(entry.name) === key(artist.artistName))?.id;
        if (id) artist.artistMbId = await getArtist(connection, id, signal).then(detail => mbUri(detail.musicBrainzId)).catch(() => undefined);
      }),
    ]);
  }
  if (signal?.aborted) return result;
  if (!result.recordingMbId || (metadata.album && song.album && !result.releaseMbId) || result.artists.some(artist => !artist.artistMbId)) {
    try {
      const matches = await findRecordings(result, { ...song, album: result.releaseName || song.album }, signal);
      const recordingIds = [...new Set(matches.map(recording => mbid(recording.id)))];
      if (recordingIds.length === 1) result.recordingMbId ??= mbUri(recordingIds[0]);
      if (matches.length) {
        for (const artist of result.artists) {
          const ids = [...new Set(matches.flatMap(recording => (recording['artist-credit'] ?? [])
            .filter(credit => key(credit.name) === key(artist.artistName) || key(credit.artist.name) === key(artist.artistName))
            .map(credit => mbid(credit.artist.id))))];
          if (ids.length === 1) artist.artistMbId ??= mbUri(ids[0]);
        }
        if (metadata.album && song.album && recordingIds.length === 1) {
          const releases = [...new Set(matches.flatMap(recording => (recording.releases ?? [])
            .filter(release => key(release.title) === key(song.album)).map(release => mbid(release.id))))];
          if (releases.length === 1) result.releaseMbId ??= mbUri(releases[0]);
        }
      }
    } catch { /* Missing or ambiguous catalog metadata must not discard a valid play. */ }
  }
  return result;
}
