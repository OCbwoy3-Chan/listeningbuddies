import { TabScroll } from '@/components/tab-scroll';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useSegments } from 'expo-router';
import { ActivityIndicator, FlatList, Platform } from 'react-native';
import { atoms as a, tokens, useTheme } from '@/alf';
import { BrowseRow, type CollectionItem } from '@/components/music-browse';
import { AppButton, AppText } from '@/components/ui';
import LibrarySongs from '@/components/library-songs';
import { favoritesItem } from '@/music/library-pins';
import { useConnection } from '@/music/connection-provider';
import { getAlbums, mergeAlbums, getArtists, getPlaylists, pageSize } from '@/music/navidrome';

export default function LibraryBrowse() {
  const segments = useSegments();
  const { kind, genre } = useLocalSearchParams<{ kind: string; genre?: string }>();
  const { connection } = useConnection();
  const { palette } = useTheme();
  const albums = useInfiniteQuery({
    queryKey: ['navidrome', connection?.salt, 'browse-albums', genre],
    queryFn: ({ pageParam, signal }) => getAlbums(connection!, genre ? 'byGenre' : 'alphabeticalByName', pageParam, signal, genre),
    initialPageParam: 0,
    getNextPageParam: (last, _, offset) => last.more ? offset + pageSize : undefined,
    enabled: !!connection && kind === 'album',
    structuralSharing: false,
  });
  const artists = useQuery({ queryKey: ['navidrome', connection?.salt, 'artists'], queryFn: ({ signal }) => getArtists(connection!, signal), enabled: !!connection && kind === 'artist' });
  const playlists = useQuery({ queryKey: ['navidrome', connection?.salt, 'playlists'], queryFn: ({ signal }) => getPlaylists(connection!, signal), enabled: !!connection && kind === 'playlist' });
  if (kind === 'song') return <><Stack.Screen options={{ title: 'Songs' }} /><LibrarySongs /></>;
  const title = genre ?? (kind === 'album' ? 'Albums' : kind === 'artist' ? 'Artists' : 'Playlists');
  const status = kind === 'album' ? albums : kind === 'artist' ? artists : playlists;
  const items: CollectionItem[] = kind === 'album' ? mergeAlbums(albums.data?.pages.flat() ?? []).map(item => ({ ...item, kind: 'album', subtitle: item.artist }))
    : kind === 'artist' ? (artists.data ?? []).map(item => ({ id: item.id, name: item.name, coverArt: item.coverArt, kind: 'artist' }))
    : [favoritesItem, ...(playlists.data ?? []).map(item => ({ ...item, kind: 'playlist' as const }))];
  const search = segments.some(segment => segment === 'search');
  const renderRow = (item: CollectionItem) => <BrowseRow key={`${item.kind}:${item.id}`} title={item.name} subtitle={item.subtitle} artwork={item.kind === 'artist' ? 'circle' : 'square'} coverArt={item.coverArt}
    item={item} search={search} />;
  const empty = status.isPending && connection ? <ActivityIndicator color={palette.accent} /> : status.isError ? <AppButton label="Try again" onPress={() => void status.refetch()} /> : <AppText tone="secondary">No collections available.</AppText>;
  const listStyle = [a.flex_1, { backgroundColor: palette.background }];
  const contentStyle = [a.px_20, { paddingBottom: Platform.OS === 'web' ? 160 : tokens.space.xl }];

  return <>
    <Stack.Screen options={{ title }} />
    <TabScroll><FlatList style={listStyle} data={items} keyExtractor={item => `${item.kind}:${item.id}`} contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={contentStyle}
      renderItem={({ item }) => renderRow(item)}
      ListEmptyComponent={empty}
      ListFooterComponent={kind === 'album' && albums.isFetchingNextPage ? <ActivityIndicator color={palette.accent} /> : kind === 'album' && albums.isFetchNextPageError ? <AppButton label="Try again" onPress={() => void albums.fetchNextPage()} /> : undefined}
      onEndReached={() => { if (kind === 'album' && albums.hasNextPage && !albums.isFetching && !albums.isFetchNextPageError) void albums.fetchNextPage(); }}
    /></TabScroll>
  </>;
}

