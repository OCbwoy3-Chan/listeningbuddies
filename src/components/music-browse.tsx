import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Pressable, StyleSheet, View } from 'react-native';
import { atoms as a, tokens, useTheme } from '@/alf';
import type { PinItem } from '@/music/library-pins';
import { SongArtwork } from './song-artwork';
import { AppText } from './ui';
import PinContextMenu from './library/pin-context-menu';
import { SongTitle } from './song-title';
import { PinnedArtwork, pinSong } from './library/pinned-artwork';

export type CollectionItem = PinItem;
export function CollectionTile({ item, size }: { item: CollectionItem; size: number }) {
  return <PinContextMenu item={item} style={{ width: size, gap: 6 }}>{artwork => <>
    {artwork(<PinnedArtwork item={item} size={size} radius={item.kind === 'artist' ? size / 2 : 10} />)}
    {item.kind === 'song' ? <SongTitle variant="headline" numberOfLines={1} song={pinSong(item)} /> : <AppText variant="headline" numberOfLines={1}>{item.name}</AppText>}
    {!!item.subtitle && <AppText variant="subheadline" tone="secondary" numberOfLines={1}>{item.subtitle}</AppText>}
  </>}</PinContextMenu>;
}
export function BrowseRow({ title, subtitle, icon, coverArt, artwork, onPress, trailing, item, search }: {
  title: string; subtitle?: string; icon?: SymbolViewProps['name']; coverArt?: string; artwork?: 'square' | 'circle'; onPress?: () => void; trailing?: React.ReactNode; item?: PinItem; search?: boolean;
}) {
  const { palette } = useTheme();
  const artworkSize = artwork === 'circle' ? 44 : 48;
  const artworkRadius = artwork === 'circle' ? artworkSize / 2 : tokens.borderRadius.xs;
  const content = (zoom: (node: React.ReactNode) => React.ReactNode) => <>
    {artwork ? zoom(item ? <PinnedArtwork item={item} size={artworkSize} radius={artworkRadius} /> : <SongArtwork coverArt={coverArt} size={artworkSize} radius={artworkRadius} />) : icon && <SymbolView name={icon} tintColor={palette.accent} size={25} />}
    <View style={[a.flex_1, a.flex_row, a.items_center, a.gap_sm, styles.details, { borderBottomColor: palette.separator }]}>
      <View style={[a.flex_1, styles.text]}>{item?.kind === 'song' ? <SongTitle variant="headline" numberOfLines={artwork ? 1 : 2} song={pinSong(item)} /> : <AppText variant="headline" numberOfLines={artwork ? 1 : 2}>{title}</AppText>}{!!subtitle && <AppText variant="subheadline" tone="secondary" numberOfLines={artwork ? 1 : 2}>{subtitle}</AppText>}</View>
      {trailing ?? <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={16} />}
    </View>
  </>;
  return item ? <PinContextMenu item={item} search={search} style={[a.flex_row, a.items_center, a.gap_md, styles.row]} onPress={onPress}>{content}</PinContextMenu> : <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [a.flex_row, a.items_center, a.gap_md, styles.row, pressed && { opacity: 0.65 }]}>{content(node => node)}</Pressable>;
}
const styles = StyleSheet.create({
  row: { minHeight: 58 },
  details: { minHeight: 58, paddingVertical: tokens.space.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  text: { minWidth: 0 },
});
