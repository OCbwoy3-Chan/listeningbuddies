import type { PropsWithChildren } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, withSpring, withTiming } from 'react-native-reanimated';

import { tokens, atoms as a } from '@/alf';

import type { NavidromeSong } from '@/music/navidrome';
import { SongArtwork } from './song-artwork';

export function PlayerArtwork({ song, coverArt, size, playing }: { song?: NavidromeSong; coverArt?: string; size: number; playing: boolean }) {
  const artwork = <SongArtwork song={song} coverArt={coverArt} size={size} radius={Platform.OS === 'ios' ? tokens.borderRadius.lg : 12} animated />;
  if (Platform.OS === 'web') {
    return (
      <View nativeID="player-artwork" style={[styles.frame, { transform: [{ scale: playing ? 1 : 0.74 }] }]}>
        {artwork}
      </View>
    );
  }
  return <NativeArtworkMotion playing={playing}>{artwork}</NativeArtworkMotion>;
}

function NativeArtworkMotion({ playing, children }: PropsWithChildren<{ playing: boolean }>) {
  const ios = Platform.OS === 'ios';
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: ios
      ? withSpring(playing ? 1 : 0.82, { dampingRatio: 0.85, duration: 420, reduceMotion: ReduceMotion.System })
      : withTiming(playing ? 1 : 0.74, { duration: 320, reduceMotion: ReduceMotion.System }) }],
  }), [playing, ios]);

  return <Animated.View style={[styles.frame, Platform.OS === 'ios' && a.rounded_lg, animatedStyle]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  frame: { borderRadius: 12, shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } },
});
