import { useQuery } from '@tanstack/react-query';

import { useConnection } from '@/music/connection-provider';
import { albumIdentity, getArtist, getArtists, searchLibrary, type NavidromeSong } from '@/music/navidrome';
import { getArtistCredits } from '@/music/artist-credits';

function normalized(value?: string) {
  return value?.normalize('NFKC').trim().toLowerCase() || undefined;
}

function nonempty(value?: string) {
  return value?.trim() || undefined;
}

function songArtist(song: NavidromeSong) {
  return nonempty(song.artist) || nonempty(song.artists?.map(artist => artist.name).filter(Boolean).join(', '));
}

// Different editions may have different album metadata or artwork. Only use
// a field from ambiguous matches if every candidate supplies the same value.
function commonField(songs: NavidromeSong[], field: (song: NavidromeSong) => string | undefined) {
  const first = songs[0] && field(songs[0]);
  return first && songs.every(song => normalized(field(song)) === normalized(first)) ? first : undefined;
}

export function selectSongMetadata(matches: NavidromeSong[], releaseName?: string) {
  const albumKey = normalized(releaseName);
  const albumMatches = albumKey ? matches.filter(song => normalized(song.album) === albumKey) : [];
  const candidates = albumMatches.length ? albumMatches : matches;
  const selected = candidates.length === 1 ? candidates[0] : undefined;
  const credits = getArtistCredits(candidates[0]);
  const creditKey = (song: NavidromeSong) => getArtistCredits(song).map(artist => normalized(artist.name)).join('|');
  const duration = candidates[0]?.duration;
  return {
    candidates,
    selected,
    title: commonField(candidates, song => nonempty(song.title)),
    artist: commonField(candidates, songArtist),
    album: commonField(candidates, song => nonempty(song.album)),
    coverArt: commonField(candidates, song => nonempty(song.coverArt)),
    releaseMbId: commonField(candidates, song => nonempty(song.releaseMbId)),
    duration: duration && candidates.every(song => song.duration === duration) ? duration : undefined,
    artistCredits: candidates.length && candidates.every(song => creditKey(song) === creditKey(candidates[0])) ? credits : [],
  };
}

export function useLocalAlbum(name: string, artist?: string, releaseMbId?: string, releaseGroupMbId?: string) {
  const { connection } = useConnection();
  const nameKey = normalized(name);
  const artistName = normalized(artist);
  const releaseKey = normalized(releaseMbId)?.replace(/^mbid:/, '');
  const lookup = useQuery({
    queryKey: ['navidrome', connection?.salt, 'community-album', nameKey],
    queryFn: async ({ signal }) => {
      const results = await searchLibrary(connection!, name, signal);
      return [...new Map((results.album ?? []).filter(album => normalized(album.name) === nameKey).map(album => [album.id, album])).values()];
    },
    enabled: !!connection && !!nameKey,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const albums = connection ? lookup.data ?? [] : [];
  const exactId = releaseKey ? albums.find(album => normalized(album.musicBrainzId)?.replace(/^mbid:/, '') === releaseKey) : undefined;
  if (exactId) return exactId;
  const groupMatch = releaseGroupMbId && albums.find(album => albumIdentity(album) === releaseGroupMbId);
  if (groupMatch) return groupMatch;
  const matches = albums.filter(album => !artistName || normalized(album.artist) === artistName || album.artists?.some(credit => normalized(credit.name) === artistName));
  return matches.length === 1 ? matches[0] : undefined;
}

export function useLocalSong(trackName: string, artist?: string, releaseName?: string, artistCredits?: string[]) {
  const { connection } = useConnection();
  const titleKey = normalized(trackName);
  const local = useQuery({
    queryKey: ['navidrome', connection?.salt, 'community-track-search', titleKey],
    enabled: !!connection && !!titleKey,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const results = await searchLibrary(connection!, trackName, signal);
      return [...new Map((results.song ?? []).filter(song => normalized(song.title) === titleKey).map(song => [song.id, song])).values()];
    },
  });
  const artistKey = normalized(artist);
  const titleMatches = connection ? local.data ?? [] : [];
  let matches = titleMatches.filter(song => {
    if (!artistKey) return true;
    const credits = getArtistCredits(song).map(entry => normalized(entry.name));
    const requested = (artistCredits?.length ? artistCredits : artist?.split(/,\s+/) ?? []).map(normalized);
    return normalized(songArtist(song)) === artistKey
      || (requested.length > 1 && requested.every(name => credits.includes(name)))
      || credits.includes(artistKey);
  });
  if (artistKey && !matches.length) {
    // Missing artist tags must not discard other useful local fields, but a
    // tagged, conflicting artist is never considered a match.
    const untagged = titleMatches.filter(song => !normalized(songArtist(song)));
    const albumKey = normalized(releaseName);
    const albumMatches = albumKey ? untagged.filter(song => normalized(song.album) === albumKey) : [];
    if (albumMatches.length === 1) matches = albumMatches;
    else if (titleMatches.length === 1 && untagged.length === 1) matches = untagged;
  }
  return {
    query: local,
    ...selectSongMetadata(matches, releaseName),
  };
}

export function useLocalArtist(name: string) {
  const { connection } = useConnection();
  const nameKey = normalized(name);
  const artists = useQuery({
    queryKey: ['navidrome', connection?.salt, 'artists'],
    queryFn: ({ signal }) => getArtists(connection!, signal),
    enabled: !!connection && !!nameKey,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const matches = (connection ? artists.data ?? [] : []).filter(artist => normalized(artist.name) === nameKey);
  // Navidrome's indexed list can omit artists appearing only on compilations.
  const lookup = useQuery({
    queryKey: ['navidrome', connection?.salt, 'community-artist-search', nameKey],
    queryFn: async ({ signal }) => {
      const results = await searchLibrary(connection!, name, signal);
      return [...new Map((results.artist ?? []).filter(artist => normalized(artist.name) === nameKey).map(artist => [artist.id, artist])).values()];
    },
    enabled: !!connection && !!nameKey && !artists.isPending && matches.length === 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!connection) return undefined;
  if (matches.length === 1) return matches[0];
  return matches.length === 0 && lookup.data?.length === 1 ? lookup.data[0] : undefined;
}

export function useLocalArtistDetails(name: string, artworkOnly = false) {
  const { connection } = useConnection();
  const match = useLocalArtist(name);
  const details = useQuery({
    queryKey: ['navidrome', connection?.salt, 'artist', match?.id],
    queryFn: ({ signal }) => getArtist(connection!, match!.id, signal),
    enabled: !!connection && !!match && (!artworkOnly || !nonempty(match.coverArt)),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return {
    id: match?.id,
    name: nonempty(details.data?.name) || nonempty(match?.name),
    coverArt: nonempty(details.data?.coverArt) || nonempty(match?.coverArt),
    albums: details.data?.album ?? match?.album ?? [],
  };
}
