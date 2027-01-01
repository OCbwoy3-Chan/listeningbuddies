import { Image } from 'expo-image';
import { useQuery } from '@tanstack/react-query';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import { StyleSheet, View } from 'react-native';

import { atoms as a, useTheme } from '@/alf';
import { useConnection } from '@/music/connection-provider';
import { appleArtworkRef, isAppleArtworkRef, resolveAppleArtwork } from '@/music/apple-artwork';
import { resolveRecording } from '@/music/recordings';
import type { NavidromeSong } from '@/music/navidrome';
import { getArtworkUrl } from '@/music/navidrome';
import { musicBrainzJson } from '@/music/musicbrainz';
import { coverUrl } from '@/teal/api';

export function SongArtwork({ song, coverArt, fallbackUri, size = 48, radius = 8, animated = false, onLocalArtworkError, onArtworkChange }: { song?: NavidromeSong; coverArt?: string; fallbackUri?: string; size?: number; radius?: number; animated?: boolean; onLocalArtworkError?: () => void; onArtworkChange?: (uri?: string) => void }) {
  const t = useTheme();
  const reduceMotion = useReducedMotion();
  const [failedArtwork, setFailedArtwork] = useState<string>();
  const [failedFallback, setFailedFallback] = useState<string>();
  const [failedGroup, setFailedGroup] = useState<string>();
  const { connection } = useConnection();
  const requestedSize = size > 200 ? 800 : size > 100 ? 400 : 200;
  const source = coverArt ?? song?.coverArt;
  const directArtwork = connection && source ? getArtworkUrl(connection, source, requestedSize) : undefined;
  const artworkRef = isAppleArtworkRef(source) ? source : (!directArtwork || directArtwork === failedArtwork) && song
    ? appleArtworkRef(song.artist, song.album) : undefined;
  const appleArtwork = useQuery({
    queryKey: ['apple-artwork', artworkRef, requestedSize],
    queryFn: ({ signal }) => resolveAppleArtwork(artworkRef!, requestedSize, signal),
    enabled: !!artworkRef, staleTime: 3600000, retry: false,
  });
  const localArtwork = appleArtwork.data ?? directArtwork;
  const enriched = useQuery({
    queryKey: ['navidrome', connection?.salt, 'artwork-enrichment', song?.id],
    queryFn: () => resolveRecording(connection!, { ...song!, coverArt: undefined }, true),
    enabled: !!connection?.library && !!song && !appleArtwork.isFetching && (!localArtwork || localArtwork === failedArtwork),
    staleTime: 3600000, retry: false,
  });
  const enrichedRef = enriched.data?.coverArt;
  const enrichedAppleArtwork = useQuery({
    queryKey: ['apple-artwork', enrichedRef, requestedSize],
    queryFn: ({ signal }) => resolveAppleArtwork(enrichedRef!, requestedSize, signal),
    enabled: isAppleArtworkRef(enrichedRef), staleTime: 3600000, retry: false,
  });
  const enrichedArtwork = enrichedAppleArtwork.data ?? (connection && enrichedRef ? getArtworkUrl(connection, enrichedRef, requestedSize) : undefined);
  fallbackUri ??= enrichedArtwork;
  const releaseId = fallbackUri?.match(/^https:\/\/coverartarchive\.org\/release\/([\da-f-]{36})\/front-\d+$/i)?.[1];
  const group = useQuery({
    queryKey: ['musicbrainz', 'release-group-for-cover', releaseId],
    queryFn: async ({ signal }) => {
      const release = await musicBrainzJson<{ 'release-group'?: { id?: string } }>(`/ws/2/release/${releaseId}?inc=release-groups&fmt=json`, signal);
      return release['release-group']?.id ?? null;
    },
    enabled: !!releaseId && fallbackUri === failedFallback,
    staleTime: Infinity,
    gcTime: 24 * 60 * 60_000,
    retry: false,
  });
  const groupArtwork = coverUrl(group.data ?? undefined, 'release-group');
  const artwork = localArtwork && localArtwork !== failedArtwork
    ? localArtwork
    : fallbackUri !== failedFallback
      ? fallbackUri
      : groupArtwork !== failedGroup ? groupArtwork : undefined;

  useEffect(() => { onArtworkChange?.(artwork); }, [artwork, onArtworkChange]);

  return (
    <View style={[a.items_center, a.justify_center, animated ? styles.playerPlaceholder : t.atoms.bg_selected, styles.artwork, { width: size, height: size, borderRadius: radius }]}>
      <SymbolView name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }} size={size * (animated ? 0.30 : 0.43)} tintColor={animated ? '#C3A6FF' : t.palette.accent} />
      {artwork && (
        <Image
          source={{ uri: artwork }}
          cachePolicy={artwork.includes('.mzstatic.com/') ? 'memory' : 'memory-disk'}
          transition={animated && !reduceMotion ? 220 : 0}
          onError={() => {
            if (artwork === localArtwork) {
              setFailedArtwork(artwork);
              onLocalArtworkError?.();
            } else if (artwork === fallbackUri) setFailedFallback(artwork);
            else setFailedGroup(artwork);
          }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          recyclingKey={animated ? undefined : artwork}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  playerPlaceholder: { backgroundColor: '#302B39' },
  artwork: { borderRadius: 8, overflow: 'hidden' },
});
