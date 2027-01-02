import { appleByIsrc, appleSearch, appleSong, appleSongByCatalogId, itunesSongs, storeAlbumArtwork, storeCountry } from './apple-catalog';
import { lookup } from './music-cache';
import { mbid } from './musicbrainz';
import { brainzRecordings, findReleaseGroup, releaseGroupForRelease } from './musicbrainz-identity';
import { availableCopies, copiesOf, digest, isApple, provider, withSource } from './sources';
import { searchLibrary, type NavidromeConnection as Connection, type NavidromeSong as Song } from './subsonic';

export const normalize = (s?: string) => s?.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ') ?? '';
const codes = (song: Song) => [song.isrc ?? []].flat().map(x => x.replace(/[-\s]/g, '').toUpperCase()).filter(x => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(x));
const recording = (song: Song) => mbid(song.recordingMbId ?? song.musicBrainzId);
const tags = (song: Song) => JSON.stringify([normalize(song.title), normalize(song.artist), normalize(song.album)]);
const fingerprint = (song: Song) => digest(JSON.stringify([recording(song), codes(song), tags(song), song.duration, song.explicit, song.releaseMbId]));
const versions = /\b(live|remix|acoustic|instrumental|remaster(?:ed)?|radio edit|demo|karaoke|clean|explicit|sped up|slowed)\b/gi;
const version = (song: Song) => normalize(song.title + ' ' + (song.album ?? '')).match(versions)?.sort().join() ?? '';

export function sameRecording(a: Song, b: Song) {
  if (a.id === b.id || a.catalogId && a.catalogId === b.catalogId) return true;
  if (a.explicit !== undefined && b.explicit !== undefined && a.explicit !== b.explicit) return false;
  if (a.duration && b.duration && Math.abs(a.duration - b.duration) > 3) return false;
  if (version(a) !== version(b)) return false;
  const left = recording(a), right = recording(b);
  if (left && right && left !== right) return false;
  const x = codes(a), y = codes(b);
  if (x.length && y.length) return x.some(code => y.includes(code));
  if (left && left === right) return true;
  return !!(a.title && a.artist && a.album && a.duration && b.duration &&
    tags(a) === tags(b) && Math.abs(a.duration - b.duration) <= 2);
}

function metadataMatch(track: Song, options: Song[]) {
  const exact = bestMatch(track, options);
  if (exact) return exact;
  if (!track.title || !track.artist) {
    const matchesById = options.filter(other =>
      (!!recording(track) && recording(track) === recording(other) || codes(track).some(code => codes(other).includes(code)))
      && (!track.duration || !other.duration || Math.abs(track.duration - other.duration) <= 3)
      && (track.explicit === undefined || other.explicit === undefined || track.explicit === other.explicit));
    if (matchesById.length === 1) return matchesById[0];
  }
  const matches = options.filter(other => normalize(track.title) === normalize(other.title)
    && !!track.artist && normalize(track.artist) === normalize(other.artist)
    && (!track.album || normalize(track.album) === normalize(other.album))
    && (!track.duration || !other.duration || Math.abs(track.duration - other.duration) <= 3)
    && (track.explicit === undefined || other.explicit === undefined || track.explicit === other.explicit)
    && version(track) === version(other)
    && (!recording(track) || !recording(other) || recording(track) === recording(other))
    && (!codes(track).length || !codes(other).length || codes(track).some(code => codes(other).includes(code))));
  return matches.length === 1 ? matches[0] : undefined;
}

function bestMatch(track: Song, options: Song[]) {
  const matches = options.filter(other => sameRecording(track, other));
  if (matches.length <= 1) return matches[0];
  const exact = matches.filter(other => tags(other) === tags(track));
  return exact.length === 1 ? exact[0] : undefined;
}

export function linkCopies(primary: Song, others: Song[]) {
  const variants = new Map<string, Song>();
  for (const track of [primary, ...others].flatMap(copiesOf)) {
    if (track.id !== primary.id && sameRecording(primary, track)) variants.set(track.id, track);
  }
  const copies = [...variants.values()];
  if (!copies.length) return primary;
  const merged: Song = { ...primary, copies };
  for (const copy of copies) {
    merged.starred ??= copy.starred;
    merged.explicit ??= copy.explicit;
    merged.isrc ??= copy.isrc;
    merged.recordingMbId ??= copy.recordingMbId ?? copy.musicBrainzId;
    merged.catalogId ??= copy.catalogId;
    merged.libraryId ??= copy.libraryId;
    if (normalize(copy.album) === normalize(primary.album) && !isApple(copy.id)) merged.coverArt ??= copy.coverArt;
  }
  return merged;
}

// Index every reliable identifier so a recording can match across page boundaries.
export function mergeSongs(songs: Song[]) {
  const result: Song[] = [];
  const index = new Map<string, number[]>();
  for (const song of songs) {
    const id = recording(song);
    const keys = ['id:' + song.id, ...(id ? ['mb:' + id] : []), ...codes(song).map(code => 'isrc:' + code),
      ...(song.catalogId ? ['catalog:' + song.catalogId] : []), 'tags:' + tags(song)];
    const candidates = new Set(keys.flatMap(key => index.get(key) ?? []));
    const matches = [...candidates].filter(i => sameRecording(result[i], song));
    const position = matches.length === 1 ? matches[0] : result.length;
    if (position === result.length) result.push(song);
    else result[position] = linkCopies(result[position], [song]);
    for (const key of keys) {
      const bucket = index.get(key) ?? [];
      if (!bucket.includes(position)) bucket.push(position);
      index.set(key, bucket);
    }
  }
  return result;
}

async function brainz(song: Song, signal: AbortSignal) {
  return lookup<Partial<Song>>('mb-resolved-v3:' + fingerprint(song), async () => {
    const records = await brainzRecordings(song.title, song.artist, codes(song)[0], recording(song), signal);
    const matches = records.filter(record => {
      const candidate: Song = { id: record.id, recordingMbId: record.id, title: record.title,
        artist: record['artist-credit']?.map(a => a.name).join(', '),
        album: record.releases?.some(item => normalize(item.title) === normalize(song.album)) ? song.album : record.releases?.length === 1 ? record.releases[0].title : undefined,
        duration: record.length ? record.length / 1000 : undefined, isrc: record.isrcs };
      return !!metadataMatch(song, [candidate]);
    });
    if (matches.length !== 1) return null;
    const record = matches[0];
    const releases = record.releases?.filter(item => !song.album || normalize(item.title) === normalize(song.album)) ?? [];
    const release = releases.length === 1 ? releases[0] : releases.find(item => mbid(item.id) === mbid(song.releaseMbId));
    const groupIds = [...new Set(releases.map(item => item['release-group']?.id))];
    const group = release ? await releaseGroupForRelease(release.id, signal).catch(() => undefined)
      : groupIds.length === 1 && groupIds[0] ? groupIds[0]
      : await findReleaseGroup(song.album, song.artist, signal).catch(() => undefined);
    return { title: record.title, album: release?.title, recordingMbId: record.id, isrc: record.isrcs, releaseMbId: release?.id,
      releaseGroupMbId: group ?? undefined,
      year: Number(release?.date?.slice(0, 4)) || undefined,
      artist: record['artist-credit']?.map(a => a.name).join(', '),
      artists: record['artist-credit']?.map(credit => ({ id: '', name: credit.name, musicBrainzId: credit.artist.id })),
      duration: record.length ? record.length / 1000 : undefined };
  }, signal);
}

async function catalogMatch(c: Connection, song: Song, signal: AbortSignal) {
  const library = c.library!;
  if (!library.appleCatalog) {
    const results = await appleSearch(library, song.title, true, signal);
    const saved = bestMatch(song, results.song ?? []);
    if (saved || signal.aborted) return saved;
    const key = 'itunes:recording-v2:' + storeCountry() + ':' + fingerprint(song);
    const known = await lookup<Song>(key, async () => {
      const matches = await appleSearch(library, song.title + ' ' + song.artist, false, signal);
      return bestMatch(song, matches.song ?? []) ?? null;
    }, signal);
    return !signal.aborted ? known ?? undefined : undefined;
  }
  const storefront = await (library.storefront ??= (await import('./apple-music')).appleMusic.storefront().catch(error => {
    library.storefront = undefined;
    throw error;
  }));
  if (signal.aborted) return;
  const key = 'catalog:' + storefront + ':' + fingerprint(song);
  const known = await lookup<string>(key, async () => {
    const ids = codes(song);
    const candidates = ids.length ? await appleByIsrc(library, ids.slice(0, 25), signal)
      : (await appleSearch(library, song.title + ' ' + song.artist, false, signal)).song ?? [];
    return bestMatch(song, candidates)?.id ?? null;
  }, signal);
  return known && !signal.aborted ? appleSong(library, known, signal).catch(() => undefined) : undefined;
}

function fill(track: Song, extra: Partial<Song>) {
  track.title ||= extra.title ?? "";
  track.explicit ??= extra.explicit;
  track.isrc ??= extra.isrc;
  track.recordingMbId ??= extra.recordingMbId;
  track.artist ||= extra.artist;
  if (extra.artists?.length) {
    track.artists = track.artists?.length ? track.artists.map(artist => ({
      ...artist, musicBrainzId: artist.musicBrainzId ?? extra.artists?.find(credit => normalize(credit.name) === normalize(artist.name))?.musicBrainzId
    })) : extra.artists;
  }
  track.duration ||= extra.duration;
  if (track.album && extra.album && normalize(track.album) !== normalize(extra.album)) return;
  track.album ||= extra.album;
  track.releaseMbId ??= extra.releaseMbId;
  track.trackMbId ??= extra.trackMbId;
  track.releaseGroupMbId ??= extra.releaseGroupMbId;
  track.track ||= extra.track;
  track.discNumber ||= extra.discNumber;
  track.year ||= extra.year;
  track.genre ||= extra.genre;
  if (extra.coverArt && extra.coverArt !== track.coverArt) {
    if (!track.coverArt) track.coverArt = extra.coverArt;
    else track.artworkAlternatives = [...new Set([...(track.artworkAlternatives ?? []), extra.coverArt])];
  }
}

// Public enrichment is independent of the enabled playback sources.
export async function enrichSongMetadata(c: Connection | null, input: Song, priority: ('apple' | 'musicbrainz' | 'coverartarchive' | 'itunes')[], signal: AbortSignal): Promise<Song> {
  const track = { ...input };
  const library = c?.library;
  let musicbrainz: Partial<Song> | null | undefined;
  for (const source of priority) {
    if (signal.aborted) break;
    try {
      if (source === 'apple' && library?.appleCatalog) {
        if (!track.title && track.album && !track.catalogId) {
          const albums = (await appleSearch(library, [track.album, track.artist].filter(Boolean).join(' '), false, signal)).album ?? [];
          const matches = albums.filter(album => normalize(album.name) === normalize(track.album) && normalize(album.artist) === normalize(track.artist));
          if (matches.length === 1) fill(track, matches[0]);
          continue;
        }
        const match = track.catalogId
          ? await appleSongByCatalogId(library, track.catalogId, signal, false)
          : metadataMatch(track, (await appleSearch(library, [track.title, track.artist].filter(Boolean).join(' '), false, signal)).song ?? []);
        if (match) fill(track, match);
      } else if (source === 'itunes') {
        if (!track.title && track.album && !track.catalogId) {
          const coverArt = await storeAlbumArtwork(track.artist ?? null, track.album, null, signal);
          if (coverArt) fill(track, { coverArt });
          continue;
        }
        const match = metadataMatch(track, await itunesSongs(track.title, track.artist, track.catalogId, signal));
        if (match) fill(track, match);
      } else if (source === 'musicbrainz' && (track.title || recording(track) || codes(track).length)) {
        musicbrainz ??= await brainz(track, signal);
        if (musicbrainz) fill(track, musicbrainz);
      } else if (source === 'coverartarchive') {
        // Cover Art Archive uses MusicBrainz identities even if metadata priority puts it first.
        if (!track.releaseMbId && !track.releaseGroupMbId && (track.title || recording(track) || codes(track).length)) musicbrainz ??= await brainz(track, signal);
        const release = mbid(track.releaseMbId ?? musicbrainz?.releaseMbId);
        const group = mbid(track.releaseGroupMbId ?? musicbrainz?.releaseGroupMbId)
          ?? (release ? await releaseGroupForRelease(release, signal) : await findReleaseGroup(track.album, track.artist, signal));
        if (release) fill(track, { coverArt: 'https://coverartarchive.org/release/' + release + '/front-500' });
        if (group) fill(track, { coverArt: 'https://coverartarchive.org/release-group/' + group + '/front-500' });
      }
    } catch { /* Continue to the next provider. */ }
  }
  return track;
}

// Resolve missing providers only for music being viewed or played.
export async function resolveRecording(c: Connection, input: Song, enrich = false, signal?: AbortSignal): Promise<Song> {
  const library = c.library;
  if (!library || signal?.aborted) return input;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const deadline = setTimeout(abort, enrich ? 10000 : 4000);
  signal?.addEventListener('abort', abort, { once: true });
  const request = controller.signal;
  let linked = { ...input };
  const existing = availableCopies(c, input);
  const servers = [...library.servers].map(async ([id, server]) => {
    if (existing.some(copy => provider(copy.id) === id)) return;
    const match = await lookup<Song>('server:' + id + ':' + fingerprint(input), async () => {
      const results = await searchLibrary(server, input.title, request);
      const match = bestMatch(input, (results.song ?? []).map(item => withSource(id, item)));
      return match ? { ...match, starred: undefined } : null;
    }, request).catch(() => undefined);
    if (match && !request.aborted) linked = linkCopies(linked, [match]);
  });
  const enrichRecording = async () => {
    if (enrich) {
      const metadata = await enrichSongMetadata(c, linked, library.enrichment, request);
      if (!request.aborted) {
        fill(linked, metadata);
        if (metadata.artworkAlternatives) linked.artworkAlternatives = metadata.artworkAlternatives;
      }
    }
    if (library.apple && !existing.some(copy => isApple(copy.id)) && input.title && (input.artist || codes(input).length)) {
      if (!codes(linked).length && recording(linked)) {
        const metadata = await brainz(linked, request).catch(() => undefined);
        if (metadata && !request.aborted) fill(linked, metadata);
      }
      const apple = await catalogMatch(c, linked, request).catch(() => undefined);
      if (apple && !request.aborted) linked = linkCopies(linked, [apple]);
    }
  };
  let onAbort: () => void = () => {};
  const cancelled = new Promise<void>(resolve => {
    onAbort = resolve;
    request.addEventListener('abort', onAbort, { once: true });
    if (request.aborted) resolve();
  });
  try {
    await Promise.race([Promise.all([...servers, enrichRecording()]), cancelled]);
    return linked;
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', abort);
    request.removeEventListener('abort', onAbort);
  }
}
