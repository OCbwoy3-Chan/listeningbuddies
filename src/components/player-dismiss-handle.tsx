import { atoms as a, tokens, useTheme } from '@/alf';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

export function PlayerDismissHandle({ onDismiss, compact }: { compact?: boolean; onDismiss: () => void }) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={_(msg`Minimize player`)} onPress={onDismiss}
      hitSlop={compact ? tokens.space.md : undefined}
      style={({ pressed }) => [styles.target, compact && { minHeight: tokens.space.xl }, Platform.OS === 'web' && styles.webTarget, pressed && styles.pressed]}>
      <View style={[styles.handle, compact && [a.rounded_full, { width: 60, backgroundColor: palette.playerMetadata, opacity: 0.6 }]]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { width: '100%', minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  webTarget: { touchAction: 'none' },
  handle: { width: 54, height: 4, borderRadius: 3, backgroundColor: '#FFFFFF59' },
  pressed: { opacity: 0.6 },
});
