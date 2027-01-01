import { getLocales } from 'expo-localization';
import { memoryLookup } from './music-cache';
import { appleMusic } from './apple-music';
import { appleId, rawId, type Library } from './sources';
import type { NavidromeSong as Song, NavidromeAlbum as Album, NavidromeArtist as Artist, NavidromePlaylist as Playlist, SearchResults } from './subsonic';

type Resource = {
  id: string;
  type: string;
  attributes?: {
    name?: string; artistName?: string; albumName?: string; artwork?: { url?: string };
    durationInMillis?: number; isrc?: string; releaseDate?: string; genreNames?: string[];
    trackNumber?: number; discNumber?: number; trackCount?: number; playParams?: { catalogId?: string };
  };
  relationships?: Record<string, Page>;
};
type Page = { data?: Resource[]; next?: string };
type Search = { results?: Record<string, Page> };

type StoreTrack = {
  kind?: string; trackId?: number; trackName?: string; artistName?: string;
  collectionName?: string; trackTimeMillis?: number; releaseDate?: string;
  primaryGenreName?: string; trackNumber?: number; discNumber?: number;
};

async function storeTracks(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<Song[]> {
  const country = getLocales()[0]?.regionCode ?? 'US';
  const query = new URLSearchParams({ ...params, country, media: 'music', entity: 'song' });
  if (signal?.aborted) throw new Error('Cancelled');
  const url = 'https://itunes.apple.com/' + path + '?' + query;
  const items = await memoryLookup('itunes:' + url, async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('iTunes search failed: HTTP ' + response.status);
    const data: { results: StoreTrack[] } = await response.json();
    return data.results.filter(item => item.kind === 'song' && Number.isSafeInteger(item.trackId) && item.trackId! > 0 && item.trackName && item.artistName);
  });
  if (signal?.aborted) throw new Error('Cancelled');
  return items.map(item => ({
    id: appleId('store:' + item.trackId), catalogId: String(item.trackId),
    title: item.trackName!, artist: item.artistName, album: item.collectionName,
    duration: item.trackTimeMillis ? item.trackTimeMillis / 1000 : undefined,
    year: Number(item.releaseDate?.slice(0, 4)) || undefined,
    genre: item.primaryGenreName, track: item.trackNumber, discNumber: item.discNumber,
  }));
}

async function catalog(library: Library) {
  library.storefront ??= appleMusic.storefront().catch(error => { library.storefront = undefined; throw error; });
  return '/v1/catalog/' + encodeURIComponent(await library.storefront);
}

async function page(path: string, signal?: AbortSignal): Promise<Page> {
  if (signal?.aborted) throw new Error('Cancelled');
  const response: Page = path.startsWith('/v1/catalog/')
    ? await memoryLookup('apple-api:' + path, () => appleMusic.get<Page>(path))
    : await appleMusic.get<Page>(path);
  if (signal?.aborted) throw new Error('Cancelled');
  return response;
}

async function all(path: string, signal?: AbortSignal) {
  const values: Resource[] = [];
  const visited = new Set<string>();
  while (path && !visited.has(path)) {
    visited.add(path);
    const result = await page(path, signal);
    values.push(...result.data ?? []);
    path = result.next ?? '';
  }
  return values;
}

const art = (item: Resource) => {
  const url = item.attributes?.artwork?.url;
  return url?.startsWith('https://') ? url : undefined;
};
const year = (item: Resource) => Number(item.attributes?.releaseDate?.slice(0, 4)) || undefined;
function song(item: Resource): Song {
  const linked = item.relationships?.catalog?.data?.[0];
  const a = { ...linked?.attributes, ...item.attributes };
  const saved = item.type === 'library-songs';
  const catalogId = saved ? a.playParams?.catalogId ?? linked?.id : item.id;
  const artist = item.relationships?.artists?.data?.[0];
  const album = item.relationships?.albums?.data?.[0];
  return {
    id: appleId(item.id), title: a.name ?? '', artist: a.artistName, album: a.albumName,
    artistId: artist && appleId(artist.id), albumId: album && appleId(album.id),
    catalogId, libraryId: saved ? item.id.replace(/^local:/, '') : undefined, isrc: a.isrc,
    coverArt: art(item) ?? (linked && art(linked)), duration: a.durationInMillis ? a.durationInMillis / 1000 : undefined,
    year: year(item), genre: a.genreNames?.[0], discNumber: a.discNumber, track: a.trackNumber,
  };
}
function album(item: Resource): Album {
  const artist = item.relationships?.artists?.data?.[0];
  return { id: appleId(item.id), name: item.attributes?.name ?? '', artist: item.attributes?.artistName,
    artistId: artist && appleId(artist.id), coverArt: art(item), genre: item.attributes?.genreNames?.[0],
    year: year(item), songCount: item.attributes?.trackCount };
}
function artist(item: Resource): Artist {
  return { id: appleId(item.id), name: item.attributes?.name ?? '', coverArt: art(item) };
}
const songs = (items: Resource[]) => items.filter(item => ['songs', 'library-songs'].includes(item.type)).map(song);
const libraryPath = '/v1/me/library/';
const playlist = (item: Resource): Playlist => ({ ...artist(item), editable: false, owner: 'Apple Music' });

async function localPage(kind: string, id: string | null = null, relation: string | null = null, term: string | null = null, offset = 0, limit = 50, signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Cancelled');
  const data = await appleMusic.localLibrary<Resource>(kind, id?.replace(/^local:/, '') ?? null, relation, term, offset, limit);
  if (signal?.aborted) throw new Error('Cancelled');
  return data;
}

async function localAll(kind: string, id: string | null = null, relation: string | null = null, signal?: AbortSignal) {
  if (relation) return localPage(kind, id, relation, null, 0, 100, signal);
  const values: Resource[] = [];
  for (let offset = 0; ; offset += 100) {
    const data = await localPage(kind, id, relation, null, offset, 100, signal);
    values.push(...data);
    if (data.length < 100) return values;
  }
}

export async function appleSongs(library: Library, offset: number, signal?: AbortSignal) {
  if (!library.appleCatalog) return library.appleLibrary === false ? [] : songs(await localPage('songs', null, null, null, offset, 50, signal));
  return songs((await page(libraryPath + 'songs?include=catalog,artists,albums&limit=50&offset=' + offset, signal)).data ?? []);
}
export async function appleAlbums(library: Library, offset: number, limit: number, signal?: AbortSignal) {
  if (!library.appleCatalog) return library.appleLibrary === false ? [] : (await localPage('albums', null, null, null, offset, limit, signal)).map(album);
  return ((await page(libraryPath + 'albums?limit=' + limit + '&offset=' + offset, signal)).data ?? []).map(album);
}
export async function appleArtists(library: Library, signal?: AbortSignal) {
  if (!library.appleCatalog) return library.appleLibrary === false ? [] : (await localAll('artists', null, null, signal)).map(artist);
  return (await all(libraryPath + 'artists?limit=100', signal)).map(artist);
}
export async function applePlaylists(library: Library, signal?: AbortSignal) {
  if (!library.appleCatalog) return library.appleLibrary === false ? [] : (await localAll('playlists', null, null, signal)).map(playlist);
  return (await all(libraryPath + 'playlists?limit=100', signal)).map(playlist);
}
async function resource(library: Library, kind: string, id: string, signal?: AbortSignal) {
  const raw = rawId(id);
  if (raw.startsWith('local:') || !library.appleCatalog) {
    const item = (await localPage(kind, raw, null, null, 0, 1, signal))[0];
    if (!item) throw new Error('Apple Music library item unavailable');
    return { path: null, item };
  }
  const local = !/^\d+$/.test(raw);
  const path = (local ? libraryPath : await catalog(library) + '/') + kind + '/' + encodeURIComponent(raw);
  const include = kind === 'songs' ? '?include=albums,artists' + (local ? ',catalog' : '') : '';
  const item = (await page(path + include, signal)).data?.[0];
  if (!item) throw new Error('Apple Music item unavailable');
  return { path, item };
}
export async function appleSong(library: Library, id: string, signal?: AbortSignal) {
  if (rawId(id).startsWith('store:')) {
    const item = (await storeTracks('lookup', { id: rawId(id).slice(6) }, signal)).find(item => item.id === id);
    if (!item) throw new Error('iTunes song unavailable');
    return item;
  }
  return song((await resource(library, 'songs', id, signal)).item);
}
export async function appleAlbum(library: Library, id: string, signal?: AbortSignal): Promise<Album> {
  const { path, item } = await resource(library, 'albums', id, signal);
  const tracks = songs(path ? await all(path + '/tracks', signal) : await localAll('albums', rawId(id), 'tracks', signal));
  return { ...album(item), song: tracks.map(track => ({ ...track, albumId: id, coverArt: track.coverArt ?? art(item) })) };
}
export async function appleArtist(library: Library, id: string, signal?: AbortSignal): Promise<Artist> {
  const { path, item } = await resource(library, 'artists', id, signal);
  return { ...artist(item), album: (path ? await all(path + '/albums', signal) : await localAll('artists', rawId(id), 'albums', signal)).map(album) };
}
export async function applePlaylist(library: Library, id: string, signal?: AbortSignal): Promise<Playlist> {
  const { path, item } = await resource(library, 'playlists', id, signal);
  return { ...playlist(item), entry: songs(path ? await all(path + '/tracks', signal) : await localAll('playlists', rawId(id), 'tracks', signal)) };
}
export async function appleSearch(library: Library, term: string, saved: boolean, signal?: AbortSignal): Promise<SearchResults> {
  if (!library.appleCatalog) {
    if (!saved) return { song: await storeTracks('search', { term, limit: '25' }, signal) };
    if (library.appleLibrary === false) return {};
    const [tracks, albums, artists] = await Promise.all(['songs', 'albums', 'artists'].map(kind =>
      localPage(kind, null, null, term, 0, 25, signal)));
    return { song: songs(tracks), album: albums.map(album), artist: artists.map(artist) };
  }
  const prefix = saved ? 'library-' : '';
  const types = ['songs', 'albums', 'artists'].map(type => prefix + type).join(',');
  const base = saved ? '/v1/me/library' : await catalog(library);
  if (signal?.aborted) throw new Error('Cancelled');
  const path = base + '/search?types=' + types + '&limit=25&term=' + encodeURIComponent(term);
  const response: Search = saved ? await appleMusic.get(path) : await memoryLookup('apple-api:' + path, () => appleMusic.get<Search>(path));
  if (signal?.aborted) throw new Error('Cancelled');
  const results = (kind: string) => response.results?.[prefix + kind]?.data ?? [];
  return { song: songs(results('songs')), artist: results('artists').map(artist), album: results('albums').map(album) };
}
export async function appleByIsrc(library: Library, codes: string[], signal?: AbortSignal) {
  if (!library.appleCatalog) return [];
  const path = await catalog(library) + '/songs?filter%5Bisrc%5D=' + codes.map(encodeURIComponent).join(',');
  return songs((await page(path, signal)).data ?? []);
}
