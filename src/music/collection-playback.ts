import type { QueryClient } from '@tanstack/react-query';
import type { PinItem } from './library-pins';
import { getAlbum, getArtist, getFavoriteSongs, getPlaylist, getSong, getTopSongs, type NavidromeConnection, type NavidromeSong } from './navidrome';

export const orderedAlbumSongs = (songs: NavidromeSong[]) => [...songs].sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.track ?? 0) - (b.track ?? 0));
export const favoriteSongsKey = (connection?: NavidromeConnection | null) => ['navidrome', connection?.salt, 'favorites'];
export async function resolvePinSongs(client: QueryClient, connection: NavidromeConnection, item: PinItem): Promise<NavidromeSong[]> {
  const key = ['navidrome', connection.salt];
  switch (item.kind) {
    case 'song': return [await client.fetchQuery({ queryKey: [...key, 'song', item.id], queryFn: ({ signal }) => getSong(connection, item.id, signal) })];
    case 'album': return orderedAlbumSongs((await client.fetchQuery({ queryKey: [...key, 'album', item.id], queryFn: ({ signal }) => getAlbum(connection, item.id, signal) })).song ?? []);
    case 'playlist': return (await client.fetchQuery({ queryKey: [...key, 'playlist', item.id], queryFn: ({ signal }) => getPlaylist(connection, item.id, signal) })).entry ?? [];
    case 'favorites': return client.fetchQuery({ queryKey: favoriteSongsKey(connection), queryFn: ({ signal }) => getFavoriteSongs(connection, signal) });
    case 'artist': {
      const artist = await client.fetchQuery({ queryKey: [...key, 'artist', item.id], queryFn: ({ signal }) => getArtist(connection, item.id, signal) });
      return client.fetchQuery({ queryKey: [...key, 'topSongs', item.id], queryFn: ({ signal }) => getTopSongs(connection, artist.name, signal) });
    }
  }
}
