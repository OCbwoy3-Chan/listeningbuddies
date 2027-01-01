import { useEffect, useState } from 'react';
import { getStorage } from '@/auth/session-storage';
import { useQuery } from '@tanstack/react-query';
import { useAccount } from '@/auth/account-provider';
import { getPlays } from '@/teal/api';
import { availableCopies, libraryAccount } from './sources';
import { useConnection } from './connection-provider';
import { getAlbum, getAlbums, getFavoriteSongs, getSimilarSongs, getSongs, pageSize, searchLibrary, type NavidromeSong } from './navidrome';
import { usePlayer } from './player-provider';
import { songCollection, uniqueCollections, type RecentCollection } from './recent-collections';

export type MixId = 'rotation' | 'favorites' | 'discovery' | 'chill' | 'new' | 'station';
export const mixNames: Record<MixId, string> = {
  rotation: 'Heavy Rotation', favorites: 'Favourites Mix', discovery: 'Discovery Mix',
  chill: 'Chill Mix', new: 'New Music Mix', station: 'Your Station',
};
export const mixIds: MixId[] = ['rotation', 'favorites', 'discovery', 'chill', 'new'];
const normalize = (text?: string) => text?.trim().toLowerCase() || '';
const unique = (songs: NavidromeSong[]) => [...new Map(songs.map(song => [song.id, song])).values()];
function seededOrder(songs: NavidromeSong[], seed: string) {
  function hash(id: string) {
    return Array.from(seed + id).reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261);
  }
  return [...songs].sort((a, b) => hash(a.id) - hash(b.id) || a.id.localeCompare(b.id));
}

export function useHomeRecommendations() {
  const { connection } = useConnection();
  const { did, tealAppViewUrl } = useAccount();
  const player = usePlayer();
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  useEffect(() => {
    const timer = setInterval(() => setDay(new Date().toISOString().slice(0, 10)), 60_000);
    return () => clearInterval(timer);
  }, []);
  const week = Math.floor((Date.parse(day) - 4 * 86400000) / (7 * 86400000));
  const query = useQuery({
    queryKey: ['home-recommendations', connection?.salt, did, tealAppViewUrl, day],
    enabled: !!connection,
    staleTime: 30 * 60_000,
    queryFn: async ({ signal }) => {
      const library = connection!;
      const [favorites, newest, history, first] = await Promise.all([
        getFavoriteSongs(library, signal).catch(() => []),
        getAlbums(library, 'newest', 0, signal, undefined, 30).catch(() => []),
        did ? getPlays(tealAppViewUrl, { did, limit: 100 }, signal).then(result => result.plays).catch(() => []) : [],
        getSongs(library, 0, signal),
      ]);
      const pages = [...first];
      let more = first.more;
      for (let offset = pageSize; offset < pageSize * 6 && more; offset += pageSize) {
        const next = await getSongs(library, offset, signal).catch(() => null);
        if (!next) break;
        pages.push(...next);
        more = next.more;
      }
      const matches = history.map(play => {
        return pages.find(song => (play.recordingMbId && [song.recordingMbId, song.musicBrainzId].includes(play.recordingMbId)) ||
          (normalize(song.title) === normalize(play.trackName) && play.artists.some(artist => normalize(artist) === normalize(song.artist))));
      });
      const missing = [...new Set(history.filter((_, index) => !matches[index]).map(play => play.trackName))].slice(0, 12);
      const searched = (await Promise.all(missing.map(name => searchLibrary(library, name, signal).then(result => result.song || []).catch(() => [])))).flat();
      const recentTracks = (await Promise.all(newest.slice(0, 10).map(album =>
        getAlbum(library, album.id, signal).then(result => result.song || []).catch(() => [])))).flat();
      const catalog = unique([...pages, ...favorites, ...searched, ...recentTracks]);
      const listened = history.flatMap((play, index) => {
        const match = matches[index] || searched.find(song => normalize(song.title) === normalize(play.trackName) && play.artists.some(artist => normalize(artist) === normalize(song.artist)));
        return match ? [match] : [];
      });
      const counts = new Map<string, number>();
      for (const song of listened) counts.set(song.id, (counts.get(song.id) || 0) + 1);
      const score = (song: NavidromeSong) => Math.max(counts.get(song.id) || 0, song.playCount || 0);
      const ranked = catalog.slice().sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
      const seeds = unique([...listened, ...ranked.filter(song => score(song) > 0), ...favorites, ...player.recentlyPlayed]).filter(song => availableCopies(library, song).length > 0).slice(0, 5);
      const related = unique((await Promise.all(seeds.map(song => getSimilarSongs(library, song.id, signal).catch(() => [])))).flat());
      const artistCounts = new Map<string, number>();
      for (const song of [...listened, ...favorites, ...seeds]) if (song.artist) artistCounts.set(song.artist, (artistCounts.get(song.artist) || 0) + 1);
      const artist = [...artistCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
      const familiar = ranked.filter(song => score(song) > 0);
      const recentAlbums = new Set(newest.map(album => album.id));
      const stable = (id: MixId, candidates: NavidromeSong[]) => seededOrder(unique(candidates), id + (id === 'rotation' ? day : week)).slice(0, 40);
      const mixes: Record<MixId, NavidromeSong[]> = {
        rotation: (familiar.length ? familiar : ranked).slice(0, 40),
        favorites: stable('favorites', favorites.length ? favorites : familiar),
        discovery: stable('discovery', related.filter(song => !score(song))),
        chill: stable('chill', catalog.filter(song => /ambient|chill|acoustic|downtempo|lo.fi|jazz/i.test(song.genre || ''))),
        new: stable('new', catalog.filter(song => (recentAlbums.has(song.albumId || '') || (song.year || 0) >= new Date().getFullYear() - 1) && (!artistCounts.size || artistCounts.has(song.artist || '')))),
        station: stable('station', [...seeds, ...related, ...favorites, ...ranked]),
      };
      // Pin daily and weekly mixes to their refresh period on this device.
      for (const id of mixIds) {
        const cacheKey = 'home.mix.' + JSON.stringify([...libraryAccount(library), library.library ? [...library.library.priority].sort() : [], did, id]);
        const period = id === 'rotation' ? day : String(week);
        try {
          const storage = getStorage();
          const saved = JSON.parse(storage.getString(cacheKey) || 'null');
          if (saved?.period === period && Array.isArray(saved.songs) && saved.songs.length) {
            mixes[id] = saved.songs.filter((song: NavidromeSong) => availableCopies(library, song).length > 0);
          } else if (mixes[id].length) {
            storage.set(cacheKey, JSON.stringify({ period, songs: mixes[id] }));
          }
        } catch { /* Recommendations still work without persistent storage. */ }
      }
      return { mixes, artist, recommendations: uniqueCollections(related.filter(song => song.artist !== artist).map(songCollection)).slice(0, 16),
        recent: uniqueCollections(listened.map(songCollection)), newest: newest.map(album => ({ kind: 'album', id: album.id, name: album.name, artist: album.artist, coverArt: album.coverArt } satisfies RecentCollection)) };
    },
  });
  const recent = uniqueCollections([...player.recentCollections, ...(query.data?.recent || [])]);
  return { ...query, recent };
}
