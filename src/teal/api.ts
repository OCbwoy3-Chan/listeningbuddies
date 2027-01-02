import { mbid } from '@/music/musicbrainz';
import { findReleaseGroup, releaseGroupForRelease } from '@/music/musicbrainz-identity';

export type ChartPeriod = 'day' | 'week' | 'month' | 'year' | 'all';

export type TealTrack = {
  trackName: string;
  artist?: string;
  releaseMbId?: string;
  plays: number;
  listeners?: number;
};

export type TealArtist = { name: string; plays: number; listeners?: number };
export type TealRelease = { releaseName: string; artist?: string; releaseMbId?: string; releaseGroupMbId?: string; plays: number };
export type TealListener = { did: string; plays: number };
export type TopListenerArtists = {
  did: string;
  count: number;
  artists: { name: string; plays: number; listeners: number; totalPlays: number }[];
  stale?: boolean;
};
export type TealPlay = {
  uri: string;
  did: string;
  trackName: string;
  artists: string[];
  releaseName?: string;
  releaseMbId?: string;
  coverMbId?: string;
  artistMbIds?: string[];
  recordingMbId?: string;
  isrc?: string;
  duration?: number;
  playedTime?: string;
};

export type Leaderboard = {
  period: ChartPeriod;
  plays: number;
  listenerCount: number;
  stale?: boolean;
  tracks: TealTrack[];
  artists: TealArtist[];
  listeners: TealListener[];
};

export type ActorStats = {
  stale?: boolean;
  did: string;
  period: ChartPeriod;
  totalPlays: number;
  plays: number;
  artists: TealArtist[];
  tracks: TealTrack[];
  releases: TealRelease[];
};

export type MusicStats = {
  stale?: boolean;
  period: ChartPeriod;
  artist?: string;
  trackName?: string;
  releaseName?: string;
  releaseMbId?: string;
  totalPlays: number;
  plays: number;
  listenerCount: number;
  listeners: TealListener[];
  tracks: TealTrack[];
  releases: TealRelease[];
};

type PlaysPage = { plays: TealPlay[]; cursor?: string };

type QueryName =
  | 'fm.teal.site.getLeaderboard'
  | 'fm.teal.site.getPlays'
  | 'fm.teal.site.getActorStats'
  | 'fm.teal.site.getTopListenerArtists'
  | 'fm.teal.site.getMusicStats';

async function query<T>(appView: string, method: QueryName, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const url = new URL(appView);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid teal.fm AppView URL');
  }
  const queryUrl = new URL(url.href.replace(/\/+$/, '') + '/xrpc/' + method);
  // HappyView requires percent-encoded spaces in query values.
  queryUrl.search = Object.entries(params).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
  const response = await fetch(queryUrl.toString(), { signal, credentials: 'omit', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('teal.fm AppView request failed');
  const data = await response.json();
  if (!data || typeof data !== 'object') throw new Error('Invalid teal.fm response');
  return data as T;
}

function arrayValue<T>(value: T[]): T[] {
  if (Array.isArray(value)) return value;
  // Lua-backed HappyView serializes an empty table as {}.
  if (value && typeof value === 'object' && Object.keys(value).length === 0) return [];
  throw new Error('Invalid teal.fm response');
}

function normalizeLeaderboard(data: Leaderboard): Leaderboard {
  return { ...data, tracks: arrayValue(data.tracks), artists: arrayValue(data.artists), listeners: arrayValue(data.listeners) };
}

export async function getLeaderboard(appView: string, period: ChartPeriod, signal?: AbortSignal) {
  const data = normalizeLeaderboard(await query<Leaderboard>(appView, 'fm.teal.site.getLeaderboard', { period, limit: '10' }, signal));
  if (data.stale) {
    try {
      const refreshed = await query<Leaderboard>(appView, 'fm.teal.site.getLeaderboard', { period, limit: '10', refresh: 'true' }, signal);
      return normalizeLeaderboard(refreshed);
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return data;
}

export async function getPlays(appView: string, options: { did?: string; cursor?: string; artist?: string; track?: string; release?: string; limit?: number }, signal?: AbortSignal) {
  const params: Record<string, string> = { limit: String(options.limit ?? 30) };
  if (options.did) params.did = options.did;
  if (options.cursor) params.cursor = options.cursor;
  if (options.artist) params.artist = options.artist;
  if (options.track) params.track = options.track;
  if (options.release) params.release = options.release;
  const data = await query<PlaysPage>(appView, 'fm.teal.site.getPlays', params, signal);
  return { ...data, plays: arrayValue(data.plays) };
}

export async function consolidateReleases(releases: TealRelease[], signal?: AbortSignal) {
  const resolved = await Promise.all(releases.map(async release => {
    const group = mbid(release.releaseGroupMbId) ?? await (release.releaseMbId
      ? releaseGroupForRelease(release.releaseMbId, signal)
      : findReleaseGroup(release.releaseName, release.artist, signal)).catch(() => null);
    return { ...release, releaseGroupMbId: group ?? undefined };
  }));
  const merged = new Map<string, TealRelease>();
  for (const [index, release] of resolved.entries()) {
    const key = release.releaseGroupMbId ? 'group:' + release.releaseGroupMbId
      : mbid(release.releaseMbId) ? 'release:' + mbid(release.releaseMbId) : 'unresolved:' + index;
    const previous = merged.get(key);
    merged.set(key, previous ? {
      ...(previous.plays >= release.plays ? previous : release),
      releaseMbId: (previous.plays >= release.plays ? previous.releaseMbId : release.releaseMbId) ?? previous.releaseMbId ?? release.releaseMbId,
      plays: previous.plays + release.plays,
    } : release);
  }
  return [...merged.values()].sort((a, b) => b.plays - a.plays);
}

export async function getActorStats(appView: string, did: string, period: ChartPeriod, signal?: AbortSignal) {
  const data = await query<ActorStats>(appView, 'fm.teal.site.getActorStats', { did, period, limit: '10' }, signal);
  return { ...data, artists: arrayValue(data.artists), tracks: arrayValue(data.tracks), releases: data.releases ? arrayValue(data.releases) : [] };
}

export async function getTopListenerArtists(appView: string, did: string, limit: number, signal?: AbortSignal) {
  const params = { did, limit: String(limit) };
  let data = await query<TopListenerArtists>(appView, 'fm.teal.site.getTopListenerArtists', params, signal);
  if (data.stale) {
    try { data = await query<TopListenerArtists>(appView, 'fm.teal.site.getTopListenerArtists', { ...params, refresh: 'true' }, signal); }
    catch (error) { if (signal?.aborted) throw error; }
  }
  if (data.did !== did || !Number.isFinite(data.count)) {
    throw new Error('Invalid top listener statistics');
  }
  return { ...data, artists: arrayValue(data.artists) };
}

export async function getMusicStats(appView: string, artist: string, track: string | undefined, period: ChartPeriod, signal?: AbortSignal, release?: string, limit = 10, offset = 0) {
  const params: Record<string, string> = { artist, period, limit: String(limit), offset: String(offset) };
  if (track) params.track = track;
  if (release) params.release = release;
  const data = await query<MusicStats>(appView, 'fm.teal.site.getMusicStats', params, signal);
  // HappyView occasionally serializes empty array fields as an empty object.
  return { ...data, tracks: arrayValue(data.tracks), listeners: arrayValue(data.listeners), releases: data.releases ? arrayValue(data.releases) : [] };
}

/** Fill missing release/recording fields from the actual indexed listens. */
export async function getTealSongMetadata(appView: string, artist: string, track: string, release?: string, signal?: AbortSignal) {
  const result = await getPlays(appView, { artist, track, release, limit: 30 }, signal);
  const normalized = (name?: string) => name?.normalize('NFKC').trim().toLowerCase();
  const matches = result.plays.filter(play =>
    normalized(play.trackName) === normalized(track) &&
    normalized(play.artists?.[0]) === normalized(artist) &&
    (!release || normalized(play.releaseName) === normalized(release))
  );
  const primary = matches.find(play => play.releaseName && (play.releaseMbId || play.coverMbId))
    ?? matches.find(play => play.releaseName) ?? matches[0];
  if (!primary) return null;
  const sameRelease = matches.filter(play => normalized(play.releaseName) === normalized(primary.releaseName));
  const artwork = sameRelease.find(play => play.releaseMbId || play.coverMbId);
  return {
    ...primary,
    releaseMbId: primary.releaseMbId || artwork?.releaseMbId,
    coverMbId: primary.coverMbId || artwork?.coverMbId,
    duration: primary.duration ?? sameRelease.find(play => (play.duration ?? 0) > 0)?.duration,
  };
}

export async function getSongMusicStats(appView: string, artist: string, track: string, period: ChartPeriod, credits?: string[], signal?: AbortSignal) {
  // Teal indexes a track's statistics under its primary artist, even if the
  // play record credits several artists.
  const primary = credits?.[0] || artist;
  const result = await getMusicStats(appView, primary, track, period, signal);
  if (!result.artist && !credits?.length && artist.includes(', ')) {
    const first = artist.split(', ')[0];
    if (first) return getMusicStats(appView, first, track, period, signal);
  }
  return result;
}

export function coverUrl(releaseMbId?: string, kind: 'release' | 'release-group' = 'release') {
  const id = releaseMbId?.replace(/^mbid:/, '');
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? 'https://coverartarchive.org/' + kind + '/' + id + '/front-250'
    : undefined;
}
