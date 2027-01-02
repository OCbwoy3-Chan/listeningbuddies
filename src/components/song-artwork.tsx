import { Image } from 'expo-image';
import { useQueries } from '@tanstack/react-query';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import { StyleSheet, View } from 'react-native';

import { atoms as a, useTheme } from '@/alf';
import { useConnection } from '@/music/connection-provider';
import { isAppleArtworkRef, resolveAppleArtwork } from '@/music/apple-artwork';
import { useEnrichedSong } from '@/music/use-enriched-song';
import type { NavidromeSong } from '@/music/navidrome';
import { getArtworkUrl } from '@/music/navidrome';
import { coverUrl } from '@/teal/api';

export function SongArtwork({ song, coverArt, fallbackUri, releaseGroupMbId, size = 48, radius = 8, animated = false, onLocalArtworkError, onArtworkChange }: { song?: NavidromeSong; coverArt?: string; fallbackUri?: string; releaseGroupMbId?: string; size?: number; radius?: number; animated?: boolean; onLocalArtworkError?: () => void; onArtworkChange?: (uri?: string) => void }) {
  const t = useTheme();
  const reduceMotion = useReducedMotion();
  const [failed, setFailed] = useState<string[]>([]);
  const { connection } = useConnection();
  const enriched = useEnrichedSong(song);
  const requestedSize = size > 200 ? 800 : size > 100 ? 400 : 200;
  const source = coverArt ?? song?.coverArt;
  const group = coverUrl(releaseGroupMbId ?? enriched?.releaseGroupMbId ?? song?.releaseGroupMbId, 'release-group');
  const candidates = [...new Set([source, enriched?.coverArt, ...(enriched?.artworkAlternatives ?? []), fallbackUri, group].filter((uri): uri is string => !!uri))];
  const references = candidates.filter(isAppleArtworkRef);
  const nativeOnly = !!song?.artist && !!(song.title || song.album);
  const appleArtworks = useQueries({ queries: references.map(ref => ({
    queryKey: ['apple-artwork', ref, requestedSize, nativeOnly],
    queryFn: ({ signal }: { signal: AbortSignal }) => resolveAppleArtwork(ref, requestedSize, signal, nativeOnly),
    staleTime: 3600000, retry: false,
  })) });
  const available = candidates.flatMap<{ candidate: string; uri?: string }>(candidate => {
    if (failed.includes(candidate)) return [];
    const reference = references.indexOf(candidate);
    const query = reference === -1 ? undefined : appleArtworks[reference];
    if (query && !query.isError && !query.isSuccess) return [{ candidate, uri: undefined }];
    const uri = query ? query.data : getArtworkUrl(connection, candidate, requestedSize);
    return uri ? [{ candidate, uri }] : [];
  });
  const candidate = available[0]?.candidate;
  const artwork = available[0]?.uri;

  useEffect(() => { onArtworkChange?.(artwork); }, [artwork, onArtworkChange]);

  return (
    <View style={[a.items_center, a.justify_center, animated ? styles.playerPlaceholder : t.atoms.bg_selected, styles.artwork, { width: size, height: size, borderRadius: radius }]}>
      <SymbolView name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }} size={size * (animated ? 0.30 : 0.43)} tintColor={animated ? '#C3A6FF' : t.palette.accent} />
      {artwork && (
        <Image
          source={{ uri: artwork }}
          cachePolicy="memory-disk"
          transition={animated && !reduceMotion ? 220 : 0}
          onError={() => {
            if (candidate) setFailed(previous => [...previous, candidate]);
            if (candidate === source) onLocalArtworkError?.();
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
