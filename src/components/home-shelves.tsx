import { router, type Href } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { PropsWithChildren } from 'react';
import { atoms as a, tokens, useTheme } from '@/alf';
import { AppText } from '@/components/ui';
import { SongArtwork } from '@/components/song-artwork';
import { PinnedArtwork } from '@/components/library/pinned-artwork';
import { mixNames, type MixId } from '@/music/home-recommendations';
import type { RecentCollection } from '@/music/recent-collections';

const colors: Record<Exclude<MixId, 'station'>, readonly [string, string, string]> = {
  rotation: ['#692A29', '#BD6545', '#E4A36A'],
  favorites: ['#561D55', '#AA427B', '#D57EA6'],
  discovery: ['#202B70', '#6253BF', '#9979E8'],
  chill: ['#153F55', '#287D83', '#83BDB6'],
  new: ['#364524', '#688650', '#B4BA74'],
};

export function openHomeCollection(item: RecentCollection) {
  if (item.kind === 'mix') {
    router.push({ pathname: '/(tabs)/(home)/mix', params: { id: item.id } } as Href);
  } else {
    router.push({ pathname: '/(tabs)/(home)/collection', params: { kind: item.kind, id: item.id, name: item.name, coverArt: item.coverArt || '' } } as Href);
  }
}

export function HomeSection({ title, onPress, children }: PropsWithChildren<{ title: string; onPress?: () => void }>) {
  const { palette } = useTheme();
  return <View style={[a.gap_md, a.mt_xl]}>
    <Pressable disabled={!onPress} onPress={onPress} accessibilityRole={onPress ? 'button' : undefined} style={[a.px_20, a.flex_row, a.items_center, a.gap_xs]}>
      <AppText accessibilityRole="header" variant="sectionTitle">{title}</AppText>
      {onPress && <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={15} />}
    </Pressable>
    {children}
  </View>;
}

export function HomeRail({ children, snap }: PropsWithChildren<{ snap?: number }>) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[a.px_20, a.gap_md]}
    snapToInterval={snap ? snap + tokens.space.md : undefined} decelerationRate={snap ? 'fast' : 'normal'}>
    {children}
  </ScrollView>;
}

export function CollectionTile({ item, width }: { item: RecentCollection; width: number }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={[item.name, item.artist].filter(Boolean).join(', ')} onPress={() => openHomeCollection(item)}
    style={({ pressed }) => [a.gap_2, { width, opacity: pressed ? 0.72 : 1 }]}>
    {item.kind === 'favorites' ? <PinnedArtwork item={{ kind: 'favorites', id: item.id, name: item.name }} size={width} />
      : item.kind === 'mix' && item.id in mixNames ? <MixArtwork id={item.id as MixId} width={width} square title={item.name} />
        : <SongArtwork song={item.kind === 'song' || item.kind === 'album' ? { id: item.id, title: item.kind === 'song' ? item.name : '', album: item.kind === 'album' ? item.name : undefined, artist: item.artist, coverArt: item.coverArt } : undefined} coverArt={item.coverArt} size={width} radius={tokens.space.sm} />}
    <AppText variant="caption" style={[a.font_semibold, a.mt_xs]} numberOfLines={1}>{item.name}</AppText>
    {!!item.artist && <AppText tone="secondary" variant="caption" numberOfLines={1}>{item.artist}</AppText>}
  </Pressable>;
}

export function MixArtwork({ id, title, width, square, subtitle }: { id: MixId; title: string; width: number; square?: boolean; subtitle?: string }) {
  const { palette } = useTheme();
  return <View style={[a.rounded_xl, a.overflow_hidden, a.justify_end, a.p_lg, { width, aspectRatio: square ? 1 : 0.83 }]}>
    {id === 'station' ? <>
      <Image source={require('../../assets/images/station-artwork.jpeg')} style={[StyleSheet.absoluteFill, { backgroundColor: palette.playerBackground }]} contentFit={square ? 'contain' : 'cover'} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      {!square && <LinearGradient colors={['transparent', palette.playerBackground]} locations={[0.65, 1]} style={StyleSheet.absoluteFill} />}
    </> : <>
      <LinearGradient colors={colors[id]} start={{ x: 0.1, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={[a.flex_1, a.items_center, a.justify_center]}>
        <View style={[a.items_center, a.justify_center, a.rounded_full, { width: width * .48, aspectRatio: 1, backgroundColor: palette.playerSeparator }]}>
          <SymbolView name={{ ios: 'music.note.list', android: 'music_note', web: 'music_note' }} size={width * .22} tintColor={palette.playerForeground} />
        </View>
      </View>
    </>}
    {(id !== 'station' || !square) && <View style={a.gap_2}>
      <AppText variant={square ? 'headline' : 'sectionTitle'} style={{ color: palette.playerForeground }} numberOfLines={2}>{title}</AppText>
      {!!subtitle && !square && <AppText variant="caption" style={{ color: palette.playerForeground }} numberOfLines={2}>{subtitle}</AppText>}
    </View>}
  </View>;
}

export function FeaturedCollection({ item, width, label }: { item: RecentCollection; width: number; label: string }) {
  const { palette } = useTheme();
  return <Pressable accessibilityRole="button" onPress={() => openHomeCollection(item)} style={[a.rounded_xl, a.overflow_hidden, { width, aspectRatio: 0.83, backgroundColor: palette.surface }]}>
    <SongArtwork song={item.kind === 'song' || item.kind === 'album' ? { id: item.id, title: item.kind === 'song' ? item.name : '', album: item.kind === 'album' ? item.name : undefined, artist: item.artist, coverArt: item.coverArt } : undefined} coverArt={item.coverArt} size={width} radius={0} />
    <LinearGradient colors={['transparent', palette.playerBackground]} style={[StyleSheet.absoluteFill, a.justify_end, a.p_lg]}>
      <AppText variant="caption" style={{ color: palette.playerSecondary }}>{label}</AppText>
      <AppText variant="headline" numberOfLines={2} style={{ color: palette.playerForeground }}>{item.name}</AppText>
      <AppText variant="caption" numberOfLines={1} style={{ color: palette.playerForeground }}>{item.artist}</AppText>
    </LinearGradient>
  </Pressable>;
}
