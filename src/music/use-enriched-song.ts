import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useConnection } from './connection-provider';
import type { NavidromeSong } from './navidrome';
import { enrichSongMetadata } from './recordings';

export function useEnrichedSong(song?: NavidromeSong) {
  const { connection, enrichment } = useConnection();
  const result = useQuery({
    queryKey: ['song-metadata', connection?.salt, enrichment, song?.id, song?.title, song?.artist, song?.album, song?.catalogId, song?.releaseMbId, song?.releaseGroupMbId, song?.recordingMbId, song?.musicBrainzId, song?.isrc, song?.duration, song?.explicit, song?.coverArt],
    queryFn: ({ signal }) => enrichSongMetadata(connection, song!, enrichment, signal),
    enabled: !!song && (!!song.catalogId || !!song.recordingMbId || !!song.musicBrainzId || !!song.releaseMbId || !!song.releaseGroupMbId || !!song.isrc?.length || (!!song.artist && !!(song.title || song.album))),
    staleTime: 3600_000,
    retry: false,
  });
  return useMemo(() => result.data ? { ...song, ...result.data, starred: song?.starred, queueKey: song?.queueKey } : song, [song, result.data]);
}
