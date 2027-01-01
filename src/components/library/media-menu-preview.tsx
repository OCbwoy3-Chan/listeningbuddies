import { SymbolView } from 'expo-symbols';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/alf';
import type { PinItem } from '@/music/library-pins';
import { AppText } from '../ui';
import { PinnedArtwork } from './pinned-artwork';

export function MediaMenuPreview({ item }: { item: PinItem }) {
  const { palette } = useTheme();
  return <View style={[styles.preview, { backgroundColor: palette.surface }]}>
    <PinnedArtwork item={item} size={92} radius={14} />
    <View style={styles.metadata}>
      <AppText variant="headline" numberOfLines={2}>{item.name}</AppText>
      {!!item.subtitle && <AppText variant="subheadline" tone="secondary" numberOfLines={1}>{item.subtitle}</AppText>}
      {!!item.album && <AppText variant="subheadline" tone="secondary" numberOfLines={1}>{item.album}</AppText>}
    </View>
    <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={17} />
  </View>;
}

const styles = StyleSheet.create({
  preview: { flex: 1, flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 },
  metadata: { flex: 1, minWidth: 0, gap: 3 },
});
