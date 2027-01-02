import { TabScroll } from '@/components/tab-scroll';
import { memo, useEffect, useRef, useState, type ComponentRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { router, useNavigation, type Href } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, FlatList, Keyboard, Platform, Pressable, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { accountHref } from '@/navigation/routes';
import { useTheme } from '@/alf';
import TrackMenu from '@/components/track-menu';
import { useSourceActions } from '@/components/track-actions';
import { isApple, rawId } from '@/music/sources';
import { BrowseRow } from '@/components/music-browse';
import { SongArtwork } from '@/components/song-artwork';
import { AppButton, AppText, GlassIconButton } from '@/components/ui';
import { useConnection } from '@/music/connection-provider';
import { useDownloads } from '@/music/downloads-provider';
import { useLibraryPreference } from '@/music/library-preferences';
import { getAlbums, getGenres, searchLibrary, type NavidromeSong, type SearchResults } from '@/music/navidrome';
import { songPin } from '@/music/library-pins';
import { usePlayer } from '@/music/player-provider';

type Result = { kind: 'song'; id: string; name: string; coverArt?: string; subtitle: string; song: NavidromeSong }
  | { kind: 'album' | 'artist'; id: string; name: string; coverArt?: string; subtitle: string };
type Scope = 'Library' | 'Downloaded';
const colors = ['#6844A8', '#245E72', '#985740', '#416F53', '#8A4160', '#344C83', '#7F632D', '#765184'];

function results(data: SearchResults): Result[] {
  return [
    ...(data.song ?? []).map(song => ({ kind: 'song' as const, id: song.id, name: song.title, subtitle: [rawId(song.id).startsWith('store:') ? 'iTunes' : isApple(song.id) && !song.libraryId ? 'Apple Music' : 'Song', song.artist].filter(Boolean).join(' · '), coverArt: song.coverArt, song })),
    ...(data.artist ?? []).map(item => ({ ...item, kind: 'artist' as const, subtitle: 'Artist' })),
    ...(data.album ?? []).map(item => ({ ...item, kind: 'album' as const, subtitle: ['Album', item.artist].filter(Boolean).join(' · ') })),
  ];
}

const GenreTile = memo(function GenreTile({ genre, index, width }: { genre: string; index: number; width: number }) {
  const { connection } = useConnection();
  const album = useQuery({ queryKey: ['navidrome', connection?.salt, 'genre-cover', genre], queryFn: ({ signal }) => getAlbums(connection!, 'byGenre', 0, signal, genre, 1), enabled: !!connection, staleTime: 300_000 });
  const cover = album.data?.[0];
  return <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/(tabs)/search/browse', params: { kind: 'album', genre } } as Href)}
    style={({ pressed }) => [styles.genre, { width, backgroundColor: colors[index % colors.length], opacity: pressed ? 0.75 : 1 }]}>
    <View style={styles.genreArtwork}><SongArtwork song={cover ? { id: cover.id, title: '', album: cover.name, artist: cover.artist, coverArt: cover.coverArt, releaseGroupMbId: cover.releaseGroupMbId } : undefined} coverArt={cover?.coverArt} size={width * 0.59} radius={8} /></View>
    <AppText variant="headline" numberOfLines={2} style={styles.genreLabel}>{genre}</AppText>
  </Pressable>;
});

export default function SearchScreen() {
  const { palette } = useTheme();
  const { connection, loading } = useConnection();
  const downloads = useDownloads();
  const player = usePlayer();
  const sourceActions = useSourceActions();
  const { width } = useWindowDimensions();
  const history = useLibraryPreference<Result[]>('search-history', []);
  const [active, setActive] = useState(false);
  const [scope, setScope] = useState<Scope>('Library');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const navigation = useNavigation();
  const searchInput = useRef<ComponentRef<typeof TextInput>>(null);
  const listRef = useRef<FlatList<Result | Awaited<ReturnType<typeof getGenres>>>>(null);

  useEffect(() => {
    const tabs = navigation.getParent<{ addListener: (event: 'tabPress', listener: () => void) => () => void }>();
    return tabs?.addListener('tabPress', () => {
      if (!navigation.isFocused()) return;
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
      searchInput.current?.focus();
    });
  }, [navigation]);

  const effectiveScope = downloads.available ? scope : 'Library';
  const term = query.trim();
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 280);
    return () => clearTimeout(timer);
  }, [term]);
  const remote = useQuery({
    queryKey: ['navidrome', connection?.salt, 'search', debounced],
    queryFn: ({ signal }) => searchLibrary(connection!, debounced, signal),
    enabled: !!connection && !!debounced && effectiveScope === 'Library' && active,
  });
  const genres = useQuery({ queryKey: ['navidrome', connection?.salt, 'genres'], queryFn: ({ signal }) => getGenres(connection!, signal), enabled: !!connection });
  const genreData = (genres.data ?? []).filter(item => item.albumCount > 0);
  const matches = term && effectiveScope === 'Downloaded' ? results({ song: downloads.songs.filter(song => [song.title, song.artist, song.album].some(value => value?.toLocaleLowerCase().includes(term.toLocaleLowerCase()))) })
    : term && debounced === term ? results(remote.data ?? {}) : [];
  const visible = term ? matches : effectiveScope === 'Downloaded' ? history.value.filter(item => item.kind === 'song' && downloads.songs.some(song => song.id === item.id)) : history.value;
  const waiting = !!term && effectiveScope === 'Library' && (debounced !== term || remote.isFetching);
  const tileSize = Math.floor((Math.min(width, 720) - 52) / 2);
  function open(item: Result) {
    history.update([item, ...history.value.filter(previous => previous.id !== item.id || previous.kind !== item.kind)].slice(0, 30));
    Keyboard.dismiss();
    if (item.kind === 'song') {
      if (player.song?.id === item.id) player.toggle();
      else player.playCollection(visible.flatMap(result => result.kind === 'song' ? [result.song] : []), item.id);
    } else {
      router.push({ pathname: '/(tabs)/search/collection', params: { kind: item.kind, id: item.id, name: item.name, coverArt: item.coverArt || "" } } as Href);
    }
  }
  function cancel() {
    Keyboard.dismiss();
    setActive(false);
    setQuery('');
  }
  const header = <View style={{ gap: 12, paddingBottom: 14 }}>
    {!active && <AppText variant="largeTitle" accessibilityRole="header">Search</AppText>}
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
      <View style={[styles.field, { backgroundColor: palette.surface, borderColor: palette.separator }]}>
        <SymbolView name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={22} tintColor={palette.textSecondary} />
        <TextInput ref={searchInput} accessibilityLabel="Search music" placeholder={effectiveScope === 'Downloaded' ? 'Downloaded Music' : 'Your Library'}
          placeholderTextColor={palette.textSecondary} selectionColor={palette.accent} returnKeyType="search" autoCorrect={false}
          value={query} onChangeText={setQuery} onFocus={() => setActive(true)} style={{ flex: 1, color: palette.text, fontSize: 17, minHeight: 44 }} />
        {!!query && <Pressable accessibilityRole="button" accessibilityLabel="Clear search text" onPress={() => { setQuery(''); }} hitSlop={10}>
          <SymbolView name={{ ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' }} size={20} tintColor={palette.textSecondary} />
        </Pressable>}
      </View>
      {active && <GlassIconButton accessibilityLabel="Cancel search" onPress={cancel}><SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={21} tintColor={palette.text} /></GlassIconButton>}
    </View>
    {active && downloads.available && <View accessibilityRole="tablist" style={[styles.segment, { backgroundColor: palette.surface }]}>
      {(['Library', 'Downloaded'] as const).map(item => <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: effectiveScope === item }} onPress={() => setScope(item)}
        style={[styles.segmentButton, effectiveScope === item && { backgroundColor: palette.selected }]}>
        <AppText variant="headline" tone={effectiveScope === item ? 'accent' : 'primary'}>{item}</AppText>
      </Pressable>)}
    </View>}
    {active && !term && <View style={styles.recentHeading}>
      <AppText variant="title" accessibilityRole="header">Recently Searched</AppText>
      {!!history.value.length && <Pressable accessibilityRole="button" onPress={() => history.update([])} hitSlop={8}><AppText variant="headline" tone="accent">Clear</AppText></Pressable>}
    </View>}
  </View>;
  const genreRows = genreData.filter((_, index) => index % 2 === 0).map((_, index) => genreData.slice(index * 2, index * 2 + 2));
  const rows: (Result | typeof genreData)[] = active ? visible : genreRows;
  return <View style={{ flex: 1, backgroundColor: palette.background }}>
    <TabScroll><FlatList ref={listRef} data={rows}
      keyExtractor={item => Array.isArray(item) ? item[0].value : item.kind + ':' + item.id}
      contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: Platform.OS === 'web' ? 170 : 24, width: '100%', maxWidth: 720, alignSelf: 'center' }}
      ListHeaderComponent={header}
      renderItem={({ item, index }) => !Array.isArray(item) ? <BrowseRow title={item.name} subtitle={item.subtitle} artwork={item.kind === 'artist' ? 'circle' : 'square'} coverArt={item.coverArt} item={item.kind === "song" ? songPin(item.song) : { kind: item.kind, id: item.id, name: item.name, coverArt: item.coverArt, subtitle: item.subtitle }} search onPress={() => open(item)}
        trailing={item.kind === 'song' ? <TrackMenu groups={[sourceActions(item.song), [{ label: 'Play', icon: 'play.fill', onPress: () => open(item) }]]} /> : undefined} /> : <View style={{ flexDirection: 'row', gap: 12, marginBottom: 12 }}>{item.map((genre, column) => <GenreTile key={genre.value} genre={genre.value} index={index * 2 + column} width={tileSize} />)}</View>}
      ListEmptyComponent={loading || waiting || (!active && genres.isPending && connection) ? <ActivityIndicator color={palette.accent} /> : !connection ? <><AppText tone="secondary">Connect a music source to search your library.</AppText><AppButton label="Connect Music Source" onPress={() => router.push(accountHref)} /></> : active && term && remote.isError && effectiveScope === 'Library' ? <AppButton label="Retry search" onPress={() => void remote.refetch()} /> : !active && genres.isError ? <AppButton label="Load genres again" onPress={() => void genres.refetch()} /> : <AppText tone="secondary">{active ? term ? 'No matching music.' : 'Your recent searches will appear here.' : 'No genres available.'}</AppText>}
    /></TabScroll>
  </View>;
}
const styles = StyleSheet.create({
  field: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14 },
  segment: { flexDirection: 'row', borderRadius: 22, padding: 3, minHeight: 44 },
  segmentButton: { flex: 1, borderRadius: 20, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  recentHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, minHeight: 44 },
  genre: { aspectRatio: 1.65, borderRadius: 16, overflow: 'hidden', justifyContent: 'flex-end', padding: 12 },
  genreArtwork: { position: 'absolute', right: -8, top: -5, transform: [{ rotate: '14deg' }], opacity: 0.7 },
  genreLabel: { color: '#fff', fontSize: 20, fontWeight: '700', maxWidth: '80%', textShadowColor: '#0009', textShadowRadius: 5, textShadowOffset: { width: 0, height: 1 } },
});

