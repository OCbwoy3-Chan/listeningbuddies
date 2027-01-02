import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import type { NavidromeConnection as Connection, NavidromeSong as Song, NavidromeAlbum as Album, NavidromeArtist as Artist } from './subsonic';

export type Library = {
  servers: Map<string, Connection>;
  account: [string, string];
  apple: boolean;
  appleCatalog: boolean;
  appleLibrary?: boolean;
  priority: string[];
  enrichment: ('apple' | 'musicbrainz' | 'coverartarchive' | 'itunes')[];
  storefront?: Promise<string>;
};

export const digest = (value: string) => bytesToHex(sha256(utf8ToBytes(value)));
export const sourceId = (c: Connection) => digest(JSON.stringify([c.server, c.username]));

export function createLibraryConnection(servers: Connection[], apple: boolean, priority: string[], enrichment: Library['enrichment'], account: [string, string] = [servers[0]?.server ?? 'apple-music', servers[0]?.username ?? ''], appleCatalog = apple, appleLibrary = apple): Connection | null {
  if (!servers.length && !apple) return null;
  const accounts = new Map(servers.map(c => [sourceId(c), c]));
  const enabled = [...accounts.keys(), ...(apple ? ['apple'] : [])];
  const order = Array.from(new Set([...priority, ...enabled])).filter(id => enabled.includes(id));
  // Keep the original account's storage keys across upgrades and priority changes.
  return {
    server: servers[0]?.server ?? 'apple-music',
    username: servers[0]?.username ?? '',
    token: '',
    salt: digest(JSON.stringify([servers.map(c => c.salt), order, enrichment, appleCatalog, appleLibrary])),
    library: { servers: accounts, account, apple, appleCatalog, appleLibrary, priority: order, enrichment },
  };
}

export const libraryAccount = (c: Connection): [string, string] => c.library?.account ?? [c.server, c.username];
export const legacySource = (c: Connection) => digest(JSON.stringify(libraryAccount(c)));

export const scoped = (source: string, id: string) => 'lb:' + source + ':' + id;
export const provider = (id: string) => id.startsWith('lb:') ? id.split(':', 3)[1] : '';
export const rawId = (id: string) => id.startsWith('lb:') ? id.slice(id.indexOf(':', 3) + 1) : id;
export const isApple = (id: string) => provider(id) === 'apple';
export const appleId = (id: string) => scoped('apple', id);

export function serverFor(c: Connection, id: string) {
  if (!c.library) return c;
  const server = c.library.servers.get(provider(id) || legacySource(c));
  if (!server) throw new Error('Music source is unavailable');
  return server;
}

export function sourceName(c: Connection, id: string) {
  if (isApple(id)) return 'Apple Music';
  const server = c.library?.servers.get(provider(id) || legacySource(c));
  return server ? server.username + ' · ' + server.server.replace(/^https?:\/\//, '') : 'Navidrome';
}

export function withSource<T extends Song | Album | Artist>(source: string, item: T): T {
  const key = (id?: string) => id ? scoped(source, id) : undefined;
  return {
    ...item, id: scoped(source, item.id), coverArt: key(item.coverArt),
    ...('artistId' in item && { artistId: key(item.artistId) }),
    ...('albumId' in item && { albumId: key(item.albumId) }),
    ...('artists' in item && { artists: item.artists?.map(artist => ({ ...artist, id: key(artist.id) })) }),
  };
}

export function copiesOf(song: Song) {
  const { copies, ...primary } = song;
  return [primary, ...(copies ?? []).filter(copy => copy.id !== primary.id)];
}

export function availableCopies(c: Connection, song: Song) {
  const library = c.library;
  if (!library) return [song];
  const rank = (s: Song) => provider(s.id) === song.preferredSource ? -1 : library.priority.indexOf(provider(s.id) || legacySource(c));
  return copiesOf(song).filter(s => isApple(s.id) ? library.apple && (library.appleCatalog || !!s.libraryId || rawId(s.id).startsWith('store:')) : library.servers.has(provider(s.id) || legacySource(c)))
    .sort((a, b) => rank(a) - rank(b));
}

export function editablePlaylist(c: Connection | null, item: { owner?: string; editable?: boolean }) {
  return item.editable ?? (!item.owner || item.owner === c?.username);
}
