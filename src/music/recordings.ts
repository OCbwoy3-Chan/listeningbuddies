import { appleByIsrc, appleSearch, appleSong, storeCountry } from './apple-catalog';
import { lookup } from './music-cache';
import { mbid, musicBrainzJson } from './musicbrainz';
import { availableCopies, copiesOf, digest, isApple, provider, withSource } from './sources';
import { searchLibrary, type NavidromeConnection as Connection, type NavidromeSong as Song } from './subsonic';

export const normalize = (s?: string) => s?.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ') ?? '';
const codes = (song: Song) => [song.isrc ?? []].flat().map(x => x.replace(/[-\s]/g, '').toUpperCase()).filter(x => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(x));
const recording = (song: Song) => mbid(song.recordingMbId ?? song.musicBrainzId);
const tags = (song: Song) => JSON.stringify([normalize(song.title), normalize(song.artist), normalize(song.album)]);
const fingerprint = (song: Song) => digest(JSON.stringify([recording(song), codes(song), tags(song), song.duration]));
const versions = /\b(live|remix|acoustic|instrumental|remaster(?:ed)?|radio edit|demo|karaoke|clean|explicit|sped up|slowed)\b/gi;
const version = (song: Song) => normalize(song.title + ' ' + (song.album ?? '')).match(versions)?.sort().join() ?? '';

export function sameRecording(a: Song, b: Song) {
  if (a.id === b.id || a.catalogId && a.catalogId === b.catalogId) return true;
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

type Recording = {
  id: string; title: string; length?: number; isrcs?: string[];
  'artist-credit'?: { name: string }[];
  releases?: { id: string; title: string; date?: string }[];
};
async function brainz(song: Song, signal: AbortSignal) {
  return lookup<Partial<Song>>('mb:' + fingerprint(song), async () => {
    const id = recording(song);
    const code = codes(song)[0];
    const query = code ? 'isrc:' + code : 'recording:"' + song.title.replaceAll('"', '') + '" AND artist:"' + song.artist?.replaceAll('"', '') + '"';
    const records = id ? [await musicBrainzJson<Recording>('/ws/2/recording/' + id + '?inc=isrcs+releases+artist-credits&fmt=json', signal)]
      : (await musicBrainzJson<{ recordings: Recording[] }>('/ws/2/recording?fmt=json&limit=10&query=' + encodeURIComponent(query), signal)).recordings;
    const matches = records.flatMap(record => {
      const release = record.releases?.find(item => normalize(item.title) === normalize(song.album));
      const candidate: Song = { id: record.id, recordingMbId: record.id, title: record.title,
        artist: record['artist-credit']?.map(a => a.name).join(', '), album: release?.title,
        duration: record.length ? record.length / 1000 : undefined, isrc: record.isrcs };
      if (!sameRecording(song, candidate)) return [];
      return [{ recordingMbId: record.id, isrc: record.isrcs, releaseMbId: release?.id,
        year: Number(release?.date?.slice(0, 4)) || undefined, artist: candidate.artist, duration: candidate.duration }];
    });
    return matches.length === 1 ? matches[0] : null;
  }, signal);
}

async function catalogMatch(c: Connection, song: Song, signal: AbortSignal) {
  const library = c.library!;
  if (!library.appleCatalog) {
    const results = await appleSearch(library, song.title, true, signal);
    const saved = bestMatch(song, results.song ?? []);
    if (saved || signal.aborted) return saved;
    const key = 'itunes:recording:' + storeCountry() + ':' + fingerprint(song);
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
  track.isrc ??= extra.isrc;
  track.recordingMbId ??= extra.recordingMbId;
  track.artist ||= extra.artist;
  track.duration ||= extra.duration;
  if (track.album && extra.album && normalize(track.album) !== normalize(extra.album)) return;
  track.album ||= extra.album;
  track.releaseMbId ??= extra.releaseMbId;
  track.year ||= extra.year;
  track.genre ||= extra.genre;
  track.coverArt ||= extra.coverArt;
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
    let apple = existing.find(copy => isApple(copy.id));
    for (const source of library.enrichment) {
      if (request.aborted) return;
      if (source === 'apple' && library.apple) {
        if (!codes(linked).length && recording(linked)) {
          const metadata = await brainz(linked, request).catch(() => undefined);
          if (metadata && !request.aborted) fill(linked, metadata);
        }
        if (!apple && !request.aborted && input.title && (input.artist || codes(input).length)) {
          apple = await catalogMatch(c, linked, request).catch(() => undefined);
          if (apple && !request.aborted) linked = linkCopies(linked, [apple]);
        }
        if (apple && enrich && !request.aborted) fill(linked, apple);
      } else if (source === 'musicbrainz' && enrich && (!linked.coverArt || !codes(linked).length) && (recording(linked) || linked.artist)) {
        const metadata = await brainz(linked, request).catch(() => undefined);
        if (request.aborted) return;
        if (metadata) fill(linked, metadata);
        const release = mbid(linked.releaseMbId);
        if (release) linked.coverArt ||= 'https://coverartarchive.org/release/' + release + '/front-500';
      }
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
