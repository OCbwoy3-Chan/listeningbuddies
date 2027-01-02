// Compatibility facade for the existing screens. Transport calls below always use
// a real account and the provider's raw ID, never the unified connection.
import * as api from './subsonic';
import type { NavidromeConnection as Connection, NavidromeSong as Song, NavidromeAlbum as Album, NavidromeArtist as Artist, NavidromePlaylist as Playlist, SearchResults } from './subsonic';
import { appleAlbum, appleAlbums, appleArtist, appleArtists, applePlaylist, applePlaylists, appleSearch, appleSong, appleSongs } from './apple-catalog';
import { isApple, provider, rawId, serverFor, sourceId, withSource, scoped, type Library } from './sources';
import { mergeSongs, normalize, resolveRecording } from './recordings';
import { cached, remember } from './music-cache';
import { mbid } from './musicbrainz';
import { cachedNamedReleaseGroup, cachedReleaseGroup, findReleaseGroup, releaseGroupForRelease } from './musicbrainz-identity';
import { favoriteSongs, withFavorite } from './favorites';

export type { NavidromeConnection, NavidromeAlbum, NavidromeArtist, NavidromeSong, NavidromePlaylist, NavidromeGenre, LyricLine, SearchResults } from './subsonic';
export { createConnection, connectToNavidrome, normalizeServer, pageSize, navidromeUrl, getStreamUrl } from './subsonic';
export { setSongFavorite } from './favorites';

async function collect<T>(jobs: Promise<T>[]) {
  const values = await Promise.allSettled(jobs);
  const successful = values.flatMap(item => item.status === 'fulfilled' ? [item.value] : []);
  if (!successful.length && values[0]?.status === 'rejected') throw values[0].reason;
  return successful;
}
async function fromSources<T>(c: Connection, load: (server: Connection, id: string) => Promise<T[]>, apple?: (library: Library) => Promise<T[]>) {
  const library = c.library;
  if (!library) return [await load(c, '')];
  const jobs = [...library.servers].map(([id, server]) => load(server, id));
  if (library.apple && apple) jobs.push(apple(library));
  return collect(jobs);
}
function scope<T extends Song | Album | Artist>(id: string, items: T[]): T[] {
  return id ? items.map(item => withSource(id, item)) : items;
}
function collectionGroup(kind: 'album' | 'artist', id: string) {
  return cached<string[]>('collection:' + kind + ':' + id) ?? [id];
}

function saveCollectionGroup(kind: 'album' | 'artist', ids: string[]) {
  const group = [...new Set(ids)];
  if (group.length > 1) for (const id of group) remember('collection:' + kind + ':' + id, group);
}

function mergeCollections<T extends Album | Artist>(kind: 'album' | 'artist', items: T[], keyFor: (item: T) => string, identity: (item: T) => string | undefined) {
  const groups = new Map<string, T[]>();
  const identities = new Map<string, Set<string>>();
  for (const item of items) {
    const id = identity(item);
    if (!id) continue;
    const key = keyFor(item);
    const group = identities.get(key) ?? new Set<string>();
    group.add(id);
    identities.set(key, group);
  }
  for (const item of items) {
    const fallback = keyFor(item);
    const known = identities.get(fallback);
    const id = identity(item) ?? (known?.size === 1 ? [...known][0] : undefined);
    const key = id ? 'mbid:' + id : fallback;

    const group = groups.get(key) ?? [];
    if (!group.some(other => other.id === item.id)) groups.set(key, [...group, item]);
  }
  return [...groups.values()].map(group => {
    saveCollectionGroup(kind, group.map(item => item.id));
    const first = group[0];
    const coverArt = group.find(item => item.coverArt)?.coverArt;
    return { ...first, coverArt };

  });
}
export function albumIdentity(album: Album) {
  return mbid(album.releaseGroupMbId) ?? cachedReleaseGroup(album.musicBrainzId)
    ?? (!album.musicBrainzId ? cachedNamedReleaseGroup(album.name, album.artist) : undefined);
}
export function mergeAlbums(items: Album[]) {
  return mergeCollections('album', items, album => album.artist
    ? JSON.stringify([normalize(album.artist), normalize(album.name), album.year, album.songCount])
    : album.id, album => {
    const group = albumIdentity(album);
    return group ? JSON.stringify([group, normalize(album.name), album.year, album.songCount]) : mbid(album.musicBrainzId);
  });
}
function mergeArtists(items: Artist[]) {
  return mergeCollections('artist', items, artist => normalize(artist.name), artist => mbid(artist.musicBrainzId));
}

// A merged page may have fewer than 50 distinct items, even when all sources
// have more results. Retain the provider page boundary separately.
function paged<T>(groups: T[][], items: T[], limit: number) {
  return Object.assign(items, { more: groups.some(group => group.length >= limit) });
}
export async function getSongs(c: Connection, offset: number, signal?: AbortSignal) {
  const groups = await fromSources(c, async (s, id) => scope(id, await api.getSongs(s, offset, signal)), library => appleSongs(library, offset, signal));
  return paged(groups, mergeSongs(groups.flat()).map(withFavorite), api.pageSize);
}

export async function getAlbums(c: Connection, type: 'newest' | 'alphabeticalByName' | 'byGenre', offset: number, signal?: AbortSignal, genre?: string, limit = api.pageSize) {
  const groups = await fromSources(c, async (s, id) => scope(id, await api.getAlbums(s, type, offset, signal, genre, limit)),
    type === 'byGenre' ? undefined : library => appleAlbums(library, offset, limit, signal));
  return paged(groups, mergeAlbums(groups.flat()), limit);
}
export async function getArtists(c: Connection, signal?: AbortSignal) {
  return mergeArtists((await fromSources(c, async (s, id) => scope(id, await api.getArtists(s, signal)), library => appleArtists(library, signal))).flat())
    .sort((a, b) => a.name.localeCompare(b.name));
}
export async function getGenres(c: Connection, signal?: AbortSignal) {
  const groups = await fromSources(c, server => api.getGenres(server, signal));
  return Array.from(new Map(groups.flat().map(item => [item.value, item])).values());
}
export async function searchLibrary(c: Connection, query: string, signal?: AbortSignal): Promise<SearchResults> {
  const library = c.library;
  if (!library) return api.searchLibrary(c, query, signal);
  const jobs: Promise<SearchResults>[] = [...library.servers].map(async ([id, server]) => {
    const result = await api.searchLibrary(server, query, signal);
    return { song: scope(id, result.song ?? []), album: scope(id, result.album ?? []), artist: scope(id, result.artist ?? []) };
  });
  if (library.apple) jobs.push(appleSearch(library, query, true, signal));
  if (library.apple) jobs.push(appleSearch(library, query, false, signal));
  const results = await collect(jobs);
  return {
    song: mergeSongs(results.flatMap(result => result.song ?? [])).map(withFavorite),
    album: mergeAlbums(results.flatMap(result => result.album ?? [])),
    artist: mergeArtists(results.flatMap(result => result.artist ?? [])),
  };
}

export async function getSong(c: Connection, id: string, signal?: AbortSignal) {
  if (isApple(id) && c.library?.apple) return withFavorite(await appleSong(c.library, id, signal));
  const song = await api.getSong(serverFor(c, id), rawId(id), signal);
  return withFavorite(c.library ? withSource(provider(id) || sourceId(serverFor(c, id)), song) : song);
}
async function albumFromSource(c: Connection, id: string, signal?: AbortSignal): Promise<Album> {
  if (isApple(id) && c.library?.apple) return appleAlbum(c.library, id, signal);
  const server = serverFor(c, id);
  const album = await api.getAlbum(server, rawId(id), signal);
  const source = c.library ? sourceId(server) : '';
  return source ? { ...withSource(source, album), song: scope(source, album.song ?? []).map(withFavorite) } : album;
}
export async function getAlbum(c: Connection, id: string, signal?: AbortSignal): Promise<Album> {
  if (!c.library) return albumFromSource(c, id, signal);
  const albums = await collect(collectionGroup('album', id).map(copy => albumFromSource(c, copy, signal)));
  const primary = albums[0];
  if (!primary) throw new Error('Album unavailable');
  const releaseGroupMbId = albumIdentity(primary) ?? await (primary.musicBrainzId
    ? releaseGroupForRelease(primary.musicBrainzId, signal) : findReleaseGroup(primary.name, primary.artist, signal)).catch(() => null);
  return { ...primary, releaseGroupMbId: releaseGroupMbId ?? undefined, song: mergeSongs(albums.flatMap(album => album.song ?? [])).map(withFavorite) };
}
async function artistFromSource(c: Connection, id: string, signal?: AbortSignal): Promise<Artist> {
  if (isApple(id) && c.library?.apple) return appleArtist(c.library, id, signal);
  const server = serverFor(c, id);
  const artist = await api.getArtist(server, rawId(id), signal);
  const source = c.library ? sourceId(server) : '';
  return source ? { ...withSource(source, artist), album: scope(source, artist.album ?? []) } : artist;
}
export async function getArtist(c: Connection, id: string, signal?: AbortSignal): Promise<Artist> {
  if (!c.library) return artistFromSource(c, id, signal);
  const artists = await collect(collectionGroup('artist', id).map(copy => artistFromSource(c, copy, signal)));
  const primary = artists[0];
  if (!primary) throw new Error('Artist unavailable');
  return { ...primary, album: mergeAlbums(artists.flatMap(artist => artist.album ?? [])) };
}
export async function getTopSongs(c: Connection, artist: string, signal?: AbortSignal) {
  const groups = await fromSources(c, async (server, id) => scope(id, await api.getTopSongs(server, artist, signal)),
    async library => {
      const saved = (await appleSearch(library, artist, true, signal)).song ?? [];
      const catalog = (await appleSearch(library, artist, false, signal).catch(() => ({} as SearchResults))).song ?? [];
      return [...saved, ...catalog].filter(item => normalize(item.artist) === normalize(artist));
    });
  return mergeSongs(groups.flat()).slice(0, 10);
}
export async function getSimilarSongs(c: Connection, id: string, signal?: AbortSignal) {
  if (isApple(id)) return [];
  return scope(provider(id), await api.getSimilarSongs(serverFor(c, id), rawId(id), signal));
}
export async function getFavoriteSongs(c: Connection, signal?: AbortSignal) {
  const groups = await fromSources(c, async (s, id) => scope(id, await api.getFavoriteSongs(s, signal))).catch(error => {
    if (!c.library) throw error;
    return [];
  });
  return favoriteSongs(c, groups.flat());
}
export async function getPlaylists(c: Connection, signal?: AbortSignal) {
  return (await fromSources<Playlist>(c, async (s, id) => (await api.getPlaylists(s, signal)).map(list => ({
    ...list, id: id ? scoped(id, list.id) : list.id, editable: !list.owner || list.owner === s.username,
    coverArt: id && list.coverArt ? scoped(id, list.coverArt) : list.coverArt,
  })), library => applePlaylists(library, signal))).flat();
}
export async function getPlaylist(c: Connection, id: string, signal?: AbortSignal): Promise<Playlist> {
  if (isApple(id) && c.library?.apple) return applePlaylist(c.library, id, signal);
  const server = serverFor(c, id);
  const list = await api.getPlaylist(server, rawId(id), signal);
  const source = c.library ? sourceId(server) : '';
  return { ...list, id: source ? scoped(source, list.id) : list.id,
    coverArt: source && list.coverArt ? scoped(source, list.coverArt) : list.coverArt,
    entry: scope(source, list.entry ?? []).map(withFavorite) };
}
export async function addSongsToPlaylist(c: Connection, id: string, songIds: string[]) {
  const ids = await Promise.all(songIds.map(async songId => {
    if (provider(songId) === provider(id)) return rawId(songId);
    const song = await resolveRecording(c, await getSong(c, songId));
    const copy = [song, ...song.copies ?? []].find(item => provider(item.id) === provider(id));
    if (!copy) throw new Error('This song is unavailable on the playlist server');
    return rawId(copy.id);
  }));
  return api.addSongsToPlaylist(serverFor(c, id), rawId(id), ids);
}
export const addSongToPlaylist = (c: Connection, playlist: string, id: string) => addSongsToPlaylist(c, playlist, [id]);
export const setAlbumFavorite = async (c: Connection, id: string, favorite: boolean) => api.setAlbumFavorite(serverFor(c, id), rawId(id), favorite);
export const createShareLink = async (c: Connection, id: string) => api.createShareLink(serverFor(c, id), rawId(id));
export const getSongLyrics = async (c: Connection, id: string, signal?: AbortSignal) => isApple(id) ? [] : api.getSongLyrics(serverFor(c, id), rawId(id), signal);
export function getArtworkUrl(c: Connection | null | undefined, id: string, size = 200) {
  if (/^https:\/\/(?:[\w.-]+\.mzstatic\.com|coverartarchive\.org)\//i.test(id)) {
    return id.replaceAll('{w}', String(size)).replaceAll('{h}', String(size)).replace('{f}', 'jpg');
  }
  if (!c) return '';
  try { return api.getArtworkUrl(serverFor(c, id), rawId(id), size); }
  catch { return ''; }
}
