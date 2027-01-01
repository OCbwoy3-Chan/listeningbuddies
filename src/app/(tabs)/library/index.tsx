import { TabScroll } from '@/components/tab-scroll';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { ActivityIndicator, Platform, ScrollView, View, useWindowDimensions } from 'react-native';
import { accountHref } from '@/navigation/routes';
import { atoms as a, tokens, useTheme } from '@/alf';
import { AccountButton } from '@/components/account-button';
import { BrowseRow, CollectionTile, type CollectionItem } from '@/components/music-browse';
import { PinnedGrid } from '@/components/library/pinned-grid';
import { collectionHref } from '@/components/track-actions';
import { AppButton, AppText } from '@/components/ui';
import { useConnection } from '@/music/connection-provider';
import { useDownloads } from '@/music/downloads-provider';
import { getAlbums } from '@/music/navidrome';
const sections = [
  { title: 'Playlists', kind: 'playlist', icon: { ios: 'music.note.list', android: 'playlist_play', web: 'playlist_play' } },
  { title: 'Artists', kind: 'artist', icon: { ios: 'music.mic', android: 'mic', web: 'mic' } },
  { title: 'Albums', kind: 'album', icon: { ios: 'square.stack', android: 'album', web: 'album' } },
  { title: 'Songs', kind: 'song', icon: { ios: 'music.note', android: 'music_note', web: 'music_note' } },
] as const;
export default function LibraryScreen() {
  const { palette } = useTheme();
  const { connection, loading } = useConnection();
  const downloads = useDownloads();
  const { width } = useWindowDimensions();
  const recent = useQuery({ queryKey: ['navidrome', connection?.salt, 'newest-albums'], queryFn: ({ signal }) => getAlbums(connection!, 'newest', 0, signal), enabled: !!connection });
  const newest: CollectionItem[] = (recent.data ?? []).map(item => ({ ...item, kind: 'album', subtitle: item.artist }));
  const [gridWidth, setGridWidth] = useState(0);
  const recentSize = Math.max(1, Math.floor(((gridWidth || Math.min(width, 720) - 2 * tokens.space.xl) - tokens.space.md) / 2));
  return <TabScroll><ScrollView style={{ flex: 1, backgroundColor: palette.background }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: Platform.OS === 'web' ? 170 : 24, gap: 20, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><AppText variant="largeTitle" accessibilityRole="header" style={{ flex: 1 }}>Library</AppText><AccountButton /></View>
    {loading ? <ActivityIndicator color={palette.accent} /> : !connection ? <><AppText tone="secondary">Connect a music source to browse your music.</AppText><AppButton label="Connect Music Source" onPress={() => router.push(accountHref)} /></> : <>
      <PinnedGrid />
      <View>{sections.map(section => <BrowseRow key={section.kind} title={section.title} icon={section.icon} onPress={() => router.push({ pathname: '/(tabs)/library/browse', params: { kind: section.kind } } as Href)} />)}
        {downloads.available && <BrowseRow title="Downloaded" icon={{ ios: 'arrow.down.circle', android: 'download', web: 'download' }} onPress={() => router.push(collectionHref('downloads', 'offline', 'Downloaded Music'))} />}</View>
      <AppText variant="title" accessibilityRole="header">Recently Added</AppText>
      {recent.isPending ? <ActivityIndicator color={palette.accent} /> : recent.isError ? <AppButton label="Try again" onPress={() => void recent.refetch()} /> : !newest.length ? <AppText tone="secondary">No recently added albums.</AppText> : <View onLayout={event => setGridWidth(event.nativeEvent.layout.width)} style={[a.w_full, a.flex_row, a.flex_wrap, a.gap_md, { rowGap: tokens.space.xl }]}>{newest.slice(0, 12).map(item => <View key={item.id} style={{ width: recentSize, flexShrink: 0 }}><CollectionTile item={item} size={recentSize} /></View>)}</View>}
    </>}
  </ScrollView></TabScroll>;
}
