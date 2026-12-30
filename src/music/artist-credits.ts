import type { NavidromeSong } from './navidrome';

export type ArtistCredit = { name: string; id?: string };

export function getArtistCredits(
  song?: Pick<NavidromeSong, 'artist' | 'artists' | 'artistId'> | null,
  fallbackArtists?: string[],
): ArtistCredit[] {
  const structured: ArtistCredit[] = song?.artists?.filter(artist => artist.name?.trim()) ?? [];
  if (structured.length) return [...new Map(structured.map(artist => [artist.id || artist.name, artist])).values()];
  const names = fallbackArtists?.length ? fallbackArtists.filter(name => name.trim()) : song?.artist?.split(/,\s+/).filter(name => name.trim()) ?? [];
  return [...new Set(names.map(name => name.trim()))].map(name => ({
    name,
    id: names.length === 1 && song?.artist?.trim() === name ? song.artistId : undefined,
  }));
}
