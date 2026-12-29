import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { PropsWithChildren } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/alf';

type GlassIconButtonProps = PropsWithChildren<{
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
  size?: number;
}>;

export function GlassIconButton({ accessibilityLabel, onPress, children, disabled = false, size = 44 }: GlassIconButtonProps) {
  const { palette } = useTheme();
  const glassAvailable = isGlassEffectAPIAvailable() && isLiquidGlassAvailable();
  const circle = [styles.circle, { width: size, height: size, borderRadius: size / 2, opacity: disabled ? 0.5 : 1 }];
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
    <GlassView isInteractive={!disabled} glassEffectStyle="regular" style={circle}>
      {content}
    </GlassView>
  ) : (
    <View style={[circle, { backgroundColor: palette.surface, borderColor: palette.separator, borderWidth: StyleSheet.hairlineWidth }]}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { width: 44, height: 44, borderRadius: 22 },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
