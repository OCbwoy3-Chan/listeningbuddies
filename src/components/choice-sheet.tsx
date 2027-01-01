import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { PropsWithChildren } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/alf';
import { AppText } from './ui';

type Choice = { label: string; subtitle?: string; onPress: () => void; disabled?: boolean };
export function ChoiceSheet({ visible, title, onClose, actions = [], children }: PropsWithChildren<{ visible: boolean; title: string; onClose: () => void; actions?: Choice[] }>) {
  const theme = useTheme();
  const { _ } = useLingui();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={_(msg`Cancel`)} />
        <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: theme.palette.surface }]}>
          <AppText accessibilityRole="header" variant="headline" style={styles.title}>{title}</AppText>
          <ScrollView bounces={false} style={styles.scroll}>
            {children}
            {actions.map((action) => (
              <Pressable key={action.label} accessibilityRole="button" accessibilityState={{ disabled: !!action.disabled }}
                disabled={action.disabled} onPress={() => { onClose(); action.onPress(); }}
                style={({ pressed }) => [styles.row, { borderBottomColor: theme.palette.separator, opacity: action.disabled ? 0.4 : pressed ? 0.6 : 1 }]}>
                <AppText tone="accent">{action.label}</AppText>
                {!!action.subtitle && <AppText variant="caption" tone="secondary">{action.subtitle}</AppText>}
              </Pressable>
            ))}
          </ScrollView>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.cancel}>
            <AppText variant="headline" tone="accent">{_(msg`Cancel`)}</AppText>
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0008', padding: 12 },
  sheet: { alignSelf: 'center', width: '100%', maxWidth: 480, maxHeight: '80%', borderRadius: 24, padding: 16 },
  title: { padding: 8, textAlign: 'center' },
  scroll: { flexGrow: 0 },
  row: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  cancel: { minHeight: 48, justifyContent: 'center', alignItems: 'center', marginTop: 8 },
});
