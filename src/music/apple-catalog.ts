import { getLocales } from 'expo-localization';
import { lookup, memoryLookup } from './music-cache';
import { appleArtworkRef } from './apple-artwork';
import { appleMusic } from './apple-music';
import { appleId, rawId, type Library } from './sources';
import type { NavidromeSong as Song, NavidromeAlbum as Album, NavidromeArtist as Artist, NavidromePlaylist as Playlist, SearchResults } from './subsonic';

type Resource = {
  id: string;
  type: string;
  attributes?: {
    name?: string; artistName?: string; albumName?: string; artwork?: { url?: string };
    contentRating?: string; durationInMillis?: number; isrc?: string; releaseDate?: string; genreNames?: string[];
    trackNumber?: number; discNumber?: number; trackCount?: number; playParams?: { catalogId?: string };
  };
  relationships?: Record<string, Page>;
};
type Page = { data?: Resource[]; next?: string };
type Search = { results?: Record<string, Page> };

type StoreItem = {
  wrapperType?: string; kind?: string; trackId?: number; trackName?: string;
  artistId?: number; artistName?: string; collectionId?: number; collectionName?: string;
  collectionType?: string; trackCount?: number; trackTimeMillis?: number; releaseDate?: string;
  primaryGenreName?: string; trackNumber?: number; discNumber?: number; artworkUrl100?: string; artworkUrl60?: string; isrc?: string; trackExplicitness?: string;
};

export const storeCountry = () => getLocales()[0]?.regionCode ?? 'US';
const storeId = (id?: number) => Number.isSafeInteger(id) && id! > 0 ? appleId('store:' + id) : undefined;
const storeArtwork = (item: StoreItem) => {
  const url = item.artworkUrl100 ?? item.artworkUrl60;
  return url && /^https:\/\/[^/]+\.mzstatic\.com\//i.test(url)
    ? url.replace(/\/\d+x\d+(?=[^/]*\.[a-z]+$)/i, '/{w}x{h}')
    : appleArtworkRef(item.artistName, item.collectionName);
};
const storeYear = (item: StoreItem) => Number(item.releaseDate?.slice(0, 4)) || undefined;

async function storeItems(path: 'search' | 'lookup', params: Record<string, string>, signal?: AbortSignal): Promise<StoreItem[]> {
  const query = new URLSearchParams({ country: storeCountry(), media: 'music', ...params });
  if (signal?.aborted) throw new Error('Cancelled');
  const url = 'https://itunes.apple.com/' + path + '?' + query;
  const items = await lookup('itunes:metadata-v4:' + url, async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error('iTunes search failed: HTTP ' + response.status);
      const data: { results: StoreItem[] } = await response.json();
      const items = data.results.map(({ wrapperType, kind, trackId, trackName, artistId, artistName,
        collectionId, collectionName, collectionType, trackCount, trackTimeMillis, releaseDate,
        primaryGenreName, trackNumber, discNumber, artworkUrl100, artworkUrl60, isrc, trackExplicitness }) => ({
        wrapperType, kind, trackId, trackName, artistId, artistName, collectionId, collectionName,
        collectionType, trackCount, trackTimeMillis, releaseDate, primaryGenreName, trackNumber, discNumber, artworkUrl100, artworkUrl60, isrc, trackExplicitness,
      }));
      return items.length ? items : null;
    } finally { clearTimeout(timeout); }
  });
  if (signal?.aborted) throw new Error('Cancelled');
  return items ?? [];
}

export async function storeAlbumArtwork(artist: string | null, album: string | null, catalogId: string | null, signal?: AbortSignal) {
  const items = catalogId
    ? await storeItems('lookup', { id: catalogId, entity: 'song' }, signal)
    : artist && album ? await storeItems('search', { term: artist + ' ' + album, entity: 'album', limit: '25' }, signal) : [];
  const key = (name?: string | null) => name?.normalize('NFKC').toLowerCase().trim();
  const matches = items.filter(item => catalogId ? String(item.trackId) === catalogId
    : key(item.artistName) === key(artist) && key(item.collectionName) === key(album));
  const artwork = [...new Set(matches.map(storeArtwork).filter(uri => uri?.startsWith('https://')))];
  return artwork.length === 1 ? artwork[0] : undefined;
}

function storeSongs(items: StoreItem[]): Song[] {
  return items.flatMap(item => {
    const id = storeId(item.trackId);
    if (item.kind !== 'song' || !id || !item.trackName || !item.artistName) return [];
    return [{
      id, catalogId: String(item.trackId), title: item.trackName, artist: item.artistName, isrc: item.isrc,
      artistId: storeId(item.artistId), album: item.collectionName, albumId: storeId(item.collectionId),
      coverArt: storeArtwork(item), explicit: item.trackExplicitness ? item.trackExplicitness === 'explicit' : undefined,
      duration: item.trackTimeMillis ? item.trackTimeMillis / 1000 : undefined,
      year: storeYear(item), genre: item.primaryGenreName, track: item.trackNumber, discNumber: item.discNumber,
    }];
  });
}

function storeAlbums(items: StoreItem[]): Album[] {
  return [...new Map(items.flatMap(item => {
    const id = storeId(item.collectionId);
    if (!id || !item.collectionName || !item.artistName || (item.kind !== 'song' && item.collectionType !== 'Album')) return [];
    const album: Album = { id, name: item.collectionName, artist: item.artistName,
      artistId: storeId(item.artistId), coverArt: storeArtwork(item), year: storeYear(item), genre: item.primaryGenreName, songCount: item.trackCount };
    return [[id, album] as const];
  })).values()];
}

function storeArtists(items: StoreItem[]): Artist[] {
  return [...new Map(items.flatMap(item => {
    const id = storeId(item.artistId);
    if (!id || !item.artistName || (item.kind !== 'song' && item.wrapperType !== 'artist')) return [];
    return [[id, { id, name: item.artistName }] as const];
  })).values()];
}

export async function itunesSongs(title: string, artist?: string, catalogId?: string, signal?: AbortSignal) {
  return storeSongs(await (catalogId && /^\d+$/.test(catalogId)
    ? storeItems('lookup', { id: catalogId, entity: 'song' }, signal)
    : storeItems('search', { term: [title, artist].filter(Boolean).join(' '), entity: 'song', limit: '25' }, signal)));
}

export async function appleSongByCatalogId(library: Library, id: string, signal?: AbortSignal, allowStoreFallback = true): Promise<Song | undefined> {
  if (!/^\d+$/.test(id)) return;
  if (library.appleCatalog) {
    const item = await catalog(library).then(path => page(path + '/songs/' + id + '?include=albums,artists', signal)).then(result => result.data?.[0]).catch(() => undefined);
    if (item) return song(item);
  }
  if (allowStoreFallback) return storeSongs(await storeItems('lookup', { id, entity: 'song' }, signal)).find(item => item.catalogId === id);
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

const art = (item: Resource, artist?: string, album?: string, catalogId?: string) => {
  const url = item.attributes?.artwork?.url;
  return url?.startsWith('https://') ? url : appleArtworkRef(artist, album, url?.startsWith('media-art:') ? url.slice(10) : undefined, catalogId);
};
const year = (item: Resource) => Number(item.attributes?.releaseDate?.slice(0, 4)) || undefined;
function song(item: Resource): Song {
  const linked = item.relationships?.catalog?.data?.[0];
  const a = { ...linked?.attributes, ...Object.fromEntries(Object.entries(item.attributes ?? {}).filter(([, value]) => value != null && value !== '' && (!Array.isArray(value) || value.length > 0))) } as NonNullable<Resource['attributes']>;
  const saved = item.type === 'library-songs';
  const catalogId = saved ? a.playParams?.catalogId ?? linked?.id : item.id;
  const artist = item.relationships?.artists?.data?.[0];
  const album = item.relationships?.albums?.data?.[0];
  const coverArt = item.attributes?.artwork?.url?.startsWith('media-art:')
    ? art(item, a.artistName, a.albumName, catalogId)
    : art(item) ?? (linked && art(linked)) ?? art(item, a.artistName, a.albumName, catalogId);
  return {
    id: appleId(item.id), title: a.name ?? '', artist: a.artistName, album: a.albumName,
    artistId: artist && appleId(artist.id), albumId: album && appleId(album.id),
    catalogId, libraryId: saved ? item.id.replace(/^local:/, '') : undefined, isrc: a.isrc,
    coverArt, explicit: a.contentRating ? a.contentRating === 'explicit' : undefined, duration: a.durationInMillis ? a.durationInMillis / 1000 : undefined,
    year: Number(a.releaseDate?.slice(0, 4)) || undefined, genre: a.genreNames?.[0], discNumber: a.discNumber, track: a.trackNumber,
  };
}
function album(item: Resource): Album {
  const artist = item.relationships?.artists?.data?.[0];
  return { id: appleId(item.id), name: item.attributes?.name ?? '', artist: item.attributes?.artistName,
    artistId: artist && appleId(artist.id), coverArt: art(item, item.attributes?.artistName, item.attributes?.name), genre: item.attributes?.genreNames?.[0],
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
    const item = storeSongs(await storeItems('lookup', { id: rawId(id).slice(6), entity: 'song' }, signal)).find(item => item.id === id);
    if (!item) throw new Error('iTunes song unavailable');
    return item;
  }
  const result = song((await resource(library, 'songs', id, signal)).item);
  if (result.libraryId && result.catalogId && (!result.isrc || !result.year || !result.genre || !result.duration || !result.track || !result.discNumber || !result.coverArt)) {
    const details = await appleSongByCatalogId(library, result.catalogId, signal).catch(() => undefined);
    if (details) {
      for (const key of ['isrc', 'year', 'genre', 'track', 'discNumber', 'duration'] as const) {
        if (!result[key] && details[key]) Object.assign(result, { [key]: details[key] });
      }
      result.album ||= details.album;
      result.artist ||= details.artist;
      result.coverArt ||= details.coverArt;
    }
  }
  return result;
}
export async function appleAlbum(library: Library, id: string, signal?: AbortSignal): Promise<Album> {
  if (rawId(id).startsWith('store:')) {
    const items = await storeItems('lookup', { id: rawId(id).slice(6), entity: 'song', limit: '200' }, signal);
    const album = storeAlbums(items).find(item => item.id === id);
    if (!album) throw new Error('iTunes album unavailable');
    return { ...album, song: storeSongs(items).filter(song => song.albumId === id) };
  }
  const { path, item } = await resource(library, 'albums', id, signal);
  const tracks = songs(path ? await all(path + '/tracks', signal) : await localAll('albums', rawId(id), 'tracks', signal));
  return { ...album(item), song: tracks.map(track => ({ ...track, albumId: id, coverArt: track.coverArt ?? art(item) })) };
}
export async function appleArtist(library: Library, id: string, signal?: AbortSignal): Promise<Artist> {
  if (rawId(id).startsWith('store:')) {
    const items = await storeItems('lookup', { id: rawId(id).slice(6), entity: 'album', limit: '200' }, signal);
    const artist = storeArtists(items).find(item => item.id === id);
    if (!artist) throw new Error('iTunes artist unavailable');
    return { ...artist, album: storeAlbums(items).filter(album => album.artistId === id) };
  }
  const { path, item } = await resource(library, 'artists', id, signal);
  return { ...artist(item), album: (path ? await all(path + '/albums', signal) : await localAll('artists', rawId(id), 'albums', signal)).map(album) };
}
export async function applePlaylist(library: Library, id: string, signal?: AbortSignal): Promise<Playlist> {
  const { path, item } = await resource(library, 'playlists', id, signal);
  return { ...playlist(item), entry: songs(path ? await all(path + '/tracks', signal) : await localAll('playlists', rawId(id), 'tracks', signal)) };
}
export async function appleSearch(library: Library, term: string, saved: boolean, signal?: AbortSignal): Promise<SearchResults> {
  if (!library.appleCatalog) {
    if (!saved) {
      // Derive related collections from one request to conserve the public API's request budget.
      const items = await storeItems('search', { term, entity: 'song', limit: '25' }, signal);
      return { song: storeSongs(items), album: storeAlbums(items), artist: storeArtists(items) };
    }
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
