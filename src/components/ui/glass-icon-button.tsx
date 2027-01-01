import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { PropsWithChildren } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/alf';

type GlassIconButtonProps = PropsWithChildren<{
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
  size?: number;
  expand?: boolean;
  colorScheme?: 'auto' | 'light' | 'dark';
  fallbackBackgroundColor?: string;
}>;

export function GlassIconButton({ accessibilityLabel, onPress, children, disabled = false, size = 44, expand = false, colorScheme = 'auto', fallbackBackgroundColor }: GlassIconButtonProps) {
  const { palette } = useTheme();
  const glassAvailable = isGlassEffectAPIAvailable() && isLiquidGlassAvailable();
  const circle = [{ height: size, borderRadius: size / 2, opacity: disabled ? 0.5 : 1 }, expand ? { flex: 1 } : { width: size }];
  const content = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      disabled={disabled}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.content, !glassAvailable && pressed && { opacity: 0.6 }]}
    >
      {children}
    </Pressable>
  );

  return glassAvailable ? (
    <GlassView isInteractive={!disabled} glassEffectStyle="regular" colorScheme={colorScheme} style={circle}>
      {content}
    </GlassView>
  ) : (
    <View style={[circle, { backgroundColor: fallbackBackgroundColor ?? palette.surface, borderColor: palette.separator, borderWidth: StyleSheet.hairlineWidth }]}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
