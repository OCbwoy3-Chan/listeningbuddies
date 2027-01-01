import { requireOptionalNativeModule } from 'expo';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion, Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { getAmbientColors, neutralAmbient, neutralLightAmbient, type AmbientColors } from '@/music/artwork-colors';
import { useConnection } from '@/music/connection-provider';
import { getArtworkUrl } from '@/music/navidrome';

const fadeIn = FadeIn.duration(320).reduceMotion(ReduceMotion.System);
const fadeOut = FadeOut.duration(320).reduceMotion(ReduceMotion.System);
const gradientStart = { x: 0.05, y: 0 };
const gradientEnd = { x: 0.85, y: 1 };
const gradientLocations = [0, 0.65, 1] as const;
const gradientAvailable = Platform.OS === 'web' || !!requireOptionalNativeModule('ExpoLinearGradient');

function AmbientGradient({ colors }: { colors: AmbientColors }) {
  if (gradientAvailable) {
    return <LinearGradient colors={colors} locations={gradientLocations} start={gradientStart} end={gradientEnd} style={StyleSheet.absoluteFill} />;
  }
  // Older development clients may lack the Expo view manager. RN's view can draw the gradient itself.
  return <View style={[StyleSheet.absoluteFill, { backgroundColor: colors[1], backgroundImage: `linear-gradient(155deg, ${colors[0]} 0%, ${colors[1]} 65%, ${colors[2]} 100%)` }]} />;
}

export function PlayerAmbientBackground({ coverArt, fallbackUri }: { coverArt?: string; fallbackUri?: string }) {
  const { connection } = useConnection();
  const uri = connection && coverArt ? getArtworkUrl(connection, coverArt, 100) : fallbackUri;
  return <ArtworkAmbientBackground uri={uri} dark motion={Platform.OS === 'ios'} />;
}

export function ArtworkAmbientBackground({ uri, dark, motion = false }: { uri?: string; dark: boolean; motion?: boolean }) {
  return <AmbientLayer key={dark ? 'dark' : 'light'} uri={uri} dark={dark} motion={motion} />;
}

function AmbientLayer({ uri, dark, motion = false }: { uri?: string; dark: boolean; motion?: boolean }) {
  const neutral = dark ? neutralAmbient : neutralLightAmbient;
  const [failedUri, setFailedUri] = useState<string>();
  const [palette, setPalette] = useState<{ current: AmbientColors; previous: AmbientColors }>({
    current: neutral, previous: neutral,
  });

  useEffect(() => {
    let active = true;
    void (uri ? getAmbientColors(uri, dark) : Promise.resolve(neutral)).then((next) => {
      if (!active) return;
      setFailedUri(uri && next === neutral ? uri : undefined);
      setPalette((old) => old.current.join('|') === next.join('|') ? old : { current: next, previous: old.current });
    });
    return () => { active = false; };
  }, [uri, dark, neutral]);

  const key = palette.current.join('|');
  const phase = useSharedValue(0);
  const reducedMotion = useReducedMotion();
  const animate = motion && !reducedMotion;
  useEffect(() => {
    if (animate) {
      phase.set(withRepeat(withTiming(1, { duration: 14000, easing: Easing.inOut(Easing.sin) }), -1, true));
    }
    return () => { cancelAnimation(phase); phase.set(0); };
  }, [animate, phase]);
  const movingStyle = useAnimatedStyle(() => ({
    transform: [{ scale: animate ? 1.18 : 1 }, { translateX: animate ? phase.get() * 32 - 16 : 0 }, { translateY: animate ? 12 - phase.get() * 24 : 0 }],
  }));
  const gradient = <AmbientGradient colors={palette.current} />;

  return (
    <View pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}>
      <AmbientGradient colors={palette.previous} />
      {Platform.OS === 'web' ? (
        <View key={key} nativeID="player-ambient-layer" style={StyleSheet.absoluteFill}>{gradient}</View>
      ) : (
        <Animated.View key={key} style={StyleSheet.absoluteFill} entering={fadeIn} exiting={fadeOut}>
          <Animated.View style={[StyleSheet.absoluteFill, movingStyle]}>{gradient}</Animated.View>
        </Animated.View>
      )}
      {uri && failedUri === uri && (
        <Image accessibilityElementsHidden importantForAccessibility="no-hide-descendants" source={{ uri }} blurRadius={70} contentFit="cover" style={[StyleSheet.absoluteFill, { opacity: dark ? 0.36 : 0.28 }]} />
      )}
    </View>
  );
}
