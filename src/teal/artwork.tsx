import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { useAccount } from '@/auth/account-provider';
import { SongArtwork } from '@/components/song-artwork';
import { useConnection } from '@/music/connection-provider';

import { coverUrl, getMusicStats, getTealSongMetadata } from './api';

export function useTealSongMetadata(artist?: string, track?: string, release?: string, enabled = true) {
  const { session, tealAppViewUrl } = useAccount();
  return useQuery({
    queryKey: ['teal', session?.did, tealAppViewUrl, 'track-metadata', artist, track, release],
    queryFn: ({ signal }) => getTealSongMetadata(tealAppViewUrl, artist!, track!, release, signal),
    enabled: !!session && !!artist && !!track && enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Prefer local cover art. Fetch additional AppView metadata only when needed. */
export function TealArtwork({ coverArt, releaseMbId, releaseGroupMbId, artist, track, release, size, radius, onArtworkChange }: {
  coverArt?: string;
  releaseMbId?: string;
  releaseGroupMbId?: string;
  artist?: string;
  track?: string;
  release?: string;
  size?: number;
  radius?: number;
  onArtworkChange?: (uri?: string) => void;
}) {
  const { session, tealAppViewUrl } = useAccount();
  const { connection } = useConnection();
  const [failedLocal, setFailedLocal] = useState<string>();
  const hasLocal = !!connection && !!coverArt && coverArt !== failedLocal;
  const knownCover = coverUrl(releaseMbId) || coverUrl(releaseGroupMbId, 'release-group');
  const needsMetadata = !hasLocal && !knownCover;
  const song = useTealSongMetadata(artist, track, release, needsMetadata);
  const music = useQuery({
    queryKey: ['teal', session?.did, tealAppViewUrl, 'artwork-stats', artist, track, release],
    queryFn: ({ signal }) => getMusicStats(tealAppViewUrl, artist!, track, 'all', signal, release),
    enabled: !!session && !!artist && needsMetadata && (!track || ((song.isSuccess || song.isError) && !song.data?.releaseMbId && !song.data?.coverMbId)),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const compatible = music.data && (!release || music.data.releaseName?.normalize('NFKC').trim().toLowerCase() === release.normalize('NFKC').trim().toLowerCase())
    && (!track || music.data.trackName?.normalize('NFKC').trim().toLowerCase() === track.normalize('NFKC').trim().toLowerCase())
    && music.data.artist?.normalize('NFKC').trim().toLowerCase() === artist?.normalize('NFKC').trim().toLowerCase()
    ? music.data : undefined;
  const fallbackUri = knownCover || coverUrl(song.data?.releaseMbId || song.data?.coverMbId || compatible?.releaseMbId);
  return <SongArtwork song={artist && (track || release) ? { id: [artist, track, release].join('|'), title: track ?? '', artist, album: release, releaseMbId, releaseGroupMbId } : undefined} releaseGroupMbId={releaseGroupMbId} coverArt={coverArt} fallbackUri={fallbackUri} onArtworkChange={onArtworkChange} size={size} radius={radius} onLocalArtworkError={() => setFailedLocal(coverArt)} />;
}
