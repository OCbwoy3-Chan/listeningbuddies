import { md5 } from '@noble/hashes/legacy.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { getOAuthClient } from '@/auth/client';

export type NavidromeConnection = {
  server: string;
  username: string;
  salt: string;
  token: string;
  library?: import('./sources').Library;
};

export type NavidromeSong = {
  id: string;
  title: string;
  catalogId?: string;
  libraryId?: string;
  preferredSource?: string;
  queueKey?: string;
  copies?: NavidromeSong[];
  artist?: string;
  artistId?: string;
  artists?: { id: string; name: string; musicBrainzId?: string }[];
  album?: string;
  albumId?: string;
  track?: number;
  discNumber?: number;
  year?: number;
  genre?: string;
  playCount?: number;
  coverArt?: string;
  artworkAlternatives?: string[];
  explicit?: boolean;
  duration?: number;
  musicBrainzId?: string;
  recordingMbId?: string;
  trackMbId?: string;
  releaseMbId?: string;
  releaseGroupMbId?: string;
  isrc?: string[] | string;
  suffix?: string;
  size?: number;
  starred?: string;
};

export type NavidromeAlbum = { id: string; name: string; artist?: string; artistId?: string; artists?: { id: string; name: string; musicBrainzId?: string }[]; coverArt?: string; year?: number; genre?: string; starred?: string; songCount?: number; song?: NavidromeSong[]; musicBrainzId?: string; releaseGroupMbId?: string };
export type NavidromeArtist = { id: string; name: string; coverArt?: string; album?: NavidromeAlbum[]; musicBrainzId?: string };
export type NavidromePlaylist = { id: string; name: string; owner?: string; editable?: boolean; coverArt?: string; entry?: NavidromeSong[] };
export type LyricLine = { value: string; start?: number };

type SubsonicResponse = {
  status: 'ok' | 'failed';
  error?: { code: number };
  searchResult3?: SearchResults;
  albumList2?: { album?: NavidromeAlbum[] };
  artists?: { index?: { artist?: NavidromeArtist[] }[] };
  genres?: { genre?: NavidromeGenre[] };
  song?: NavidromeSong;
  album?: NavidromeAlbum;
  artist?: NavidromeArtist;
  starred2?: { song?: NavidromeSong[] };
  similarSongs2?: { song?: NavidromeSong[] };
  topSongs?: { song?: NavidromeSong[] };
  playlists?: { playlist?: NavidromePlaylist[] };
  playlist?: NavidromePlaylist;
  shares?: { share?: { id: string; url: string; expires?: string }[] };
  lyricsList?: { structuredLyrics?: { synced?: boolean; line?: LyricLine[] }[] };
};

export function normalizeServer(value: string) {
  const url = new URL(value.trim());
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid server URL');
  }
  return url.href.replace(/\/+$/, '');
}

export async function createConnection(server: string, username: string, password: string): Promise<NavidromeConnection> {
  const salt = typeof globalThis.crypto?.getRandomValues === 'function'
    ? bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(16)))
    : await (await getOAuthClient()).runtime.generateNonce(16);
  // Subsonic token authentication requires MD5(password + salt).
  return {
    server: normalizeServer(server),
    username: username.trim(),
    salt,
    token: bytesToHex(md5(utf8ToBytes(password + salt))),
  };
}

export function navidromeUrl(connection: NavidromeConnection, endpoint: string, parameters: Record<string, string | string[]> = {}) {
  const query = new URLSearchParams({
    u: connection.username,
    t: connection.token,
    s: connection.salt,
    v: '1.16.1',
    c: 'Listening Buddies',
    f: 'json',
  });
  for (const [key, value] of Object.entries(parameters)) {
    if (query.has(key)) continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, item);
  }
  return `${connection.server}/rest/${endpoint}.view?${query}`;
}

async function request(connection: NavidromeConnection, endpoint: string, parameters: Record<string, string | string[]> = {}, signal?: AbortSignal): Promise<SubsonicResponse> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 15_000);
  signal?.addEventListener('abort', abort);
  if (signal?.aborted) abort();
  try {
    const response = await fetch(navidromeUrl(connection, endpoint, parameters), { signal: controller.signal });
    if (!response.ok) throw new Error('Navidrome request failed');
    const data: SubsonicResponse | undefined = (await response.json())['subsonic-response'];
    if (data?.status !== 'ok') throw new Error('Navidrome request failed');
    return data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function connectToNavidrome(connection: NavidromeConnection) {
  await request(connection, 'ping');
}

export const pageSize = 50;

export async function getSongs(connection: NavidromeConnection, offset: number, signal?: AbortSignal) {
  const response = await request(connection, 'search3', {
    query: '',
    artistCount: '0',
    albumCount: '0',
    songCount: String(pageSize),
    songOffset: String(offset),
  }, signal);
  return response.searchResult3?.song ?? [];
}

export async function getFavoriteSongs(connection: NavidromeConnection, signal?: AbortSignal) {
  return (await request(connection, 'getStarred2', {}, signal)).starred2?.song ?? [];
}

export async function setSongFavorite(connection: NavidromeConnection, id: string, favorite: boolean) {
  await request(connection, favorite ? 'star' : 'unstar', { id });
}

export async function setAlbumFavorite(connection: NavidromeConnection, id: string, favorite: boolean) {
  await request(connection, favorite ? 'star' : 'unstar', { albumId: id });
}

export async function getSong(connection: NavidromeConnection, id: string, signal?: AbortSignal) {
  const song = (await request(connection, 'getSong', { id }, signal)).song;
  if (!song) throw new Error('Song unavailable');
  return song;
}

export async function getAlbum(connection: NavidromeConnection, id: string, signal?: AbortSignal) {
  const album = (await request(connection, 'getAlbum', { id }, signal)).album;
  if (!album) throw new Error('Album unavailable');
  return album;
}

export async function getArtist(connection: NavidromeConnection, id: string, signal?: AbortSignal) {
  const artist = (await request(connection, 'getArtist', { id }, signal)).artist;
  if (!artist) throw new Error('Artist unavailable');
  return artist;
}

export async function getTopSongs(connection: NavidromeConnection, artist: string, signal?: AbortSignal) {
  return (await request(connection, 'getTopSongs', { artist, count: '10' }, signal)).topSongs?.song ?? [];
}

export async function getPlaylists(connection: NavidromeConnection, signal?: AbortSignal) {
  return (await request(connection, 'getPlaylists', {}, signal)).playlists?.playlist ?? [];
}

export async function getPlaylist(connection: NavidromeConnection, id: string, signal?: AbortSignal) {
  const playlist = (await request(connection, 'getPlaylist', { id }, signal)).playlist;
  if (!playlist) throw new Error('Playlist unavailable');
  return playlist;
}

export async function addSongToPlaylist(connection: NavidromeConnection, playlistId: string, songId: string) {
  await addSongsToPlaylist(connection, playlistId, [songId]);
}

export async function addSongsToPlaylist(connection: NavidromeConnection, playlistId: string, songIds: string[]) {
  for (let offset = 0; offset < songIds.length; offset += 25) {
    await request(connection, 'updatePlaylist', { playlistId, songIdToAdd: songIds.slice(offset, offset + 25) });
  }
}

export async function createShareLink(connection: NavidromeConnection, id: string) {
  const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const value = (await request(connection, 'createShare', { id, expires: String(expires) })).shares?.share?.[0]?.url;
  if (!value) throw new Error('Share unavailable');
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || ['u', 't', 's', 'p', 'apiKey'].some((key) => url.searchParams.has(key))) throw new Error('Invalid public share URL');
  return url.href;
}

export async function getSongLyrics(connection: NavidromeConnection, id: string, signal?: AbortSignal) {
  const lists = (await request(connection, 'getLyricsBySongId', { id }, signal)).lyricsList?.structuredLyrics ?? [];
  return lists.find((item) => item.synced && item.line?.length)?.line ?? lists.find((item) => item.line?.length)?.line ?? [];
}

export function getStreamUrl(connection: NavidromeConnection, song: NavidromeSong, preferOriginal = false) {
  // Original iOS-compatible files support byte-range requests and have a finite duration.
  const nativeFormats = ['mp3', 'm4a', 'aac', 'alac', 'flac', 'wav', 'aiff', 'aif', 'caf', 'mp4'];
  const original = preferOriginal && nativeFormats.includes(song.suffix?.toLowerCase() ?? '');
  return navidromeUrl(connection, 'stream', original ? { id: song.id, format: 'raw' } : { id: song.id });
}

export function getArtworkUrl(connection: NavidromeConnection, coverArt: string, size = 200) {
  return navidromeUrl(connection, 'getCoverArt', { id: coverArt, size: String(size) });
}
export type SearchResults = { song?: NavidromeSong[]; album?: NavidromeAlbum[]; artist?: NavidromeArtist[] };
export type NavidromeGenre = { value: string; albumCount: number; songCount: number };

export async function searchLibrary(connection: NavidromeConnection, query: string, signal?: AbortSignal): Promise<SearchResults> {
  return (await request(connection, 'search3', { query, songCount: '50', albumCount: '30', artistCount: '30' }, signal)).searchResult3 ?? {};
}

export async function getAlbums(connection: NavidromeConnection, type: 'newest' | 'alphabeticalByName' | 'byGenre', offset: number, signal?: AbortSignal, genre?: string, limit = pageSize) {
  return (await request(connection, 'getAlbumList2', { type, size: String(limit), offset: String(offset), ...(genre ? { genre } : {}) }, signal)).albumList2?.album ?? [];
}

export async function getArtists(connection: NavidromeConnection, signal?: AbortSignal) {
  return (await request(connection, 'getArtists', {}, signal)).artists?.index?.flatMap(index => index.artist ?? []) ?? [];
}

export async function getGenres(connection: NavidromeConnection, signal?: AbortSignal) {
  return (await request(connection, 'getGenres', {}, signal)).genres?.genre ?? [];
}


export async function getSimilarSongs(connection: NavidromeConnection, id: string, signal?: AbortSignal) {
  return (await request(connection, 'getSimilarSongs2', { id, count: '40' }, signal)).similarSongs2?.song ?? [];
}
