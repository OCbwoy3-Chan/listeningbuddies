import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

export function PlayerDismissHandle({ onDismiss }: { onDismiss: () => void }) {
  const { _ } = useLingui();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={_(msg`Minimize player`)} onPress={onDismiss}
      style={({ pressed }) => [styles.target, Platform.OS === 'web' && styles.webTarget, pressed && styles.pressed]}>
      <View style={styles.handle} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { width: '100%', minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  webTarget: { touchAction: 'none' },
  handle: { width: 54, height: 4, borderRadius: 3, backgroundColor: '#FFFFFF59' },
  pressed: { opacity: 0.6 },
});
