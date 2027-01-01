import type { NavidromeSong } from './navidrome';

export type RecentCollection = {
  kind: 'album' | 'playlist' | 'favorites' | 'song' | 'mix';
  id: string;
  name: string;
  artist?: string;
  coverArt?: string;
};

export function songCollection(song: NavidromeSong): RecentCollection {
  return {
    kind: song.albumId ? 'album' : 'song',
    id: song.albumId || song.id,
    name: song.album || song.title,
    artist: song.artist,
    coverArt: song.coverArt,
  };
}

export function uniqueCollections(entries: RecentCollection[]) {
  const seen = new Set<string>();
  return entries.filter(entry => {
    const key = entry.kind + ':' + entry.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
