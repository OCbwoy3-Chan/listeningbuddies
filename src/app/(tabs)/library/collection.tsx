import { TabScroll } from '@/components/tab-scroll';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, router, Stack, useLocalSearchParams, usePreventZoomTransitionDismissal, useSegments, type Href } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { atoms as a, tokens, useTheme } from '@/alf';
import { useAccount } from '@/auth/account-provider';
import { DownloadProgress } from '@/components/download-progress';
import { useDownloadAction } from '@/components/download-action';
import { useTealShare } from '@/components/teal-share';
import { ChoiceSheet } from '@/components/choice-sheet';
import { ArtworkAmbientBackground } from '@/components/player-ambient-background';
import TrackMenu, { type TrackAction } from '@/components/track-menu';
import { GlassIconButton } from '@/components/ui/glass-icon-button';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { SongArtwork } from '@/components/song-artwork';
import { collectionHref } from '@/components/track-actions';
import { AppButton, AppText } from '@/components/ui';
import { useConnection } from '@/music/connection-provider';
import { getArtistCredits } from '@/music/artist-credits';
import { addSongsToPlaylist, getAlbum, getArtist, getFavoriteSongs, getSong, getPlaylist, getPlaylists, getTopSongs, setAlbumFavorite, type NavidromeAlbum, type NavidromeSong } from '@/music/navidrome';
import { favoritesItem, songPin, useLibraryPins, type PinItem } from '@/music/library-pins';
import { favoriteSongsKey, orderedAlbumSongs } from '@/music/collection-playback';
import PinContextMenu from '@/components/library/pin-context-menu';
import { pinHref, pinToggleAction } from '@/components/library/pin-actions';
import { PinnedArtwork } from '@/components/library/pinned-artwork';
import { usePlayer } from '@/music/player-provider';
import { type ChartPeriod } from '@/teal/api';
import { TealArtwork } from '@/teal/artwork';
import { useLocalAlbum, useLocalArtist } from '@/teal/local-metadata';
import { ArtistCommunityRankings, ArtistCatalogRows, ArtistOverviewStats, useArtistRankings } from '@/teal/screens';

// The zoom hook reads the navigation descriptor. Keep that subscription isolated
// so descriptor updates do not re-render the screen's navigation options.
function CollectionZoomDismissal() {
  usePreventZoomTransitionDismissal({ unstable_dismissalBoundsRect: { maxX: tokens.space._2xl } });
  return null;
}

export default function CollectionScreen() {
  const { _ } = useLingui();
  const theme = useTheme();
  const { connection } = useConnection();
  const { session } = useAccount();
  const { id: routeId, kind: routeKind, name, coverArt: routeArt, artist: remoteArtist, highlightSong, releaseMbId } = useLocalSearchParams<{ id?: string; kind?: string; name?: string; coverArt?: string; artist?: string; highlightSong?: string; releaseMbId?: string }>();
  const kind = routeKind || (remoteArtist ? 'artist' : undefined);
  const artistName = kind === 'artist' ? remoteArtist || name || '' : '';
  const localAlbum = useLocalAlbum(kind === 'album' && !routeId ? name || '' : '', remoteArtist, releaseMbId);
  const localArtist = useLocalArtist(kind === 'artist' && !routeId ? artistName : '');
  const id = routeId || (kind === 'artist' ? localArtist?.id : localAlbum?.id) || '';
  const segments = useSegments();
  function openCollection(kind: 'album' | 'artist', id: string, name: string) {
    router.push(segments.some(segment => segment === 'search') ? { pathname: '/(tabs)/search/collection', params: { kind, id, name } } as Href : collectionHref(kind, id, name));
  }
  const isAlbum = kind === 'album';
  const isPlaylist = kind === 'playlist';
  const isArtist = kind === 'artist';
  const isDownloads = kind === 'downloads';
  const isFavorites = kind === 'favorites';
  const isSong = kind === 'song';
  const pinStore = useLibraryPins();
  const downloads = useDownloadAction();
  const share = useTealShare();
  const player = usePlayer();
  const dimensions = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [artworkUri, setArtworkUri] = useState<string>();
  const dark = useColorScheme() === 'dark';
  const queryClient = useQueryClient();
  const [playlistSongs, setPlaylistSongs] = useState<NavidromeSong[] | null>(null);
  const [period, setPeriod] = useState<ChartPeriod>('all');
  const [trackSort, setTrackSort] = useState<'default' | 'number' | 'top' | 'title' | 'artist'>('default');
  const album = useQuery({ queryKey: ['navidrome', connection?.salt, 'album', id], queryFn: ({ signal }) => getAlbum(connection!, id, signal), enabled: !!connection && !!id && isAlbum, retry: false });
  const artist = useQuery({ queryKey: ['navidrome', connection?.salt, 'artist', id], queryFn: ({ signal }) => getArtist(connection!, id, signal), enabled: !!connection && !!id && kind === 'artist', retry: false });
  const rankingArtist = (artist.data?.name || localArtist?.name || artistName).trim();
  const rankings = useArtistRankings(rankingArtist, period, isArtist);
  const catalog = useArtistRankings(rankingArtist, 'all', isArtist);
  const listenerRank = isArtist && session ? (catalog.data?.listeners.findIndex(listener => listener.did === session.did) ?? -1) + 1 : 0;
  const topSongsSelected = trackSort === 'top' || (trackSort === 'default' && (isArtist || (isAlbum && !id)));
  const albumArtist = getArtistCredits(album.data || localAlbum || { artist: remoteArtist })[0]?.name || '';
  const albumName = album.data?.name || localAlbum?.name || name;
  const albumRankings = useArtistRankings(albumArtist, period, isAlbum && !!albumName, albumName);
  const remoteAlbumCatalog = useArtistRankings(albumArtist, 'all', isAlbum && !!albumName && !id, albumName);
  const playlist = useQuery({ queryKey: ['navidrome', connection?.salt, 'playlist', id], queryFn: ({ signal }) => getPlaylist(connection!, id, signal), enabled: !!connection && !!id && isPlaylist, retry: false });
  const top = useQuery({ queryKey: ['navidrome', connection?.salt, 'topSongs', id], queryFn: ({ signal }) => getTopSongs(connection!, artist.data!.name, signal), enabled: !!connection && !isAlbum && !!artist.data, retry: false });
  const favorites = useQuery({ queryKey: favoriteSongsKey(connection), queryFn: ({ signal }) => getFavoriteSongs(connection!, signal), enabled: !!connection && isFavorites });
  const song = useQuery({ queryKey: ['navidrome', connection?.salt, 'song', id], queryFn: ({ signal }) => getSong(connection!, id, signal), enabled: !!connection && isSong && !!id });
  const artistTracks = useQuery({
    queryKey: ['navidrome', connection?.salt, 'artist-download-tracks', id],
    queryFn: async ({ signal }) => {
      const albums = await Promise.all((artist.data?.album ?? []).map((item) => getAlbum(connection!, item.id, signal)));
      return [...new Map(albums.flatMap((item) => item.song ?? []).map((song) => [song.id, song])).values()];
    },
    enabled: (downloads.available || trackSort === 'number') && isArtist && !!artist.data && !!connection,
    retry: false,
  });
  const originalSongs = useMemo(() => isDownloads ? downloads.songs : isFavorites ? favorites.data ?? [] : isSong ? song.data ? [song.data] : [] : isAlbum
    ? orderedAlbumSongs(album.data?.song ?? [])
    : isPlaylist ? playlist.data?.entry ?? [] : isArtist && trackSort === 'number' ? artistTracks.data ?? [] : top.data ?? [], [isArtist, trackSort, artistTracks.data, isDownloads, downloads.songs, isFavorites, favorites.data, isSong, song.data, isAlbum, isPlaylist, album.data, playlist.data, top.data]);
  const songs = useMemo(() => {
    if (trackSort === 'title') return [...originalSongs].sort((a, b) => a.title.localeCompare(b.title));
    if (trackSort === 'artist') return [...originalSongs].sort((a, b) => (a.artist ?? '').localeCompare(b.artist ?? '') || a.title.localeCompare(b.title));
    if (trackSort === 'number') return orderedAlbumSongs(originalSongs);
    if (isAlbum && topSongsSelected) return [...originalSongs].sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0));
    return originalSongs;
  }, [originalSongs, trackSort, isAlbum, topSongsSelected]);
  const listRef = useRef<FlatList<NavidromeSong>>(null);
  const targetIndex = songs.findIndex(item => item.id === highlightSong);
  const [laidOut, setLaidOut] = useState(false);
  useEffect(() => {
    if (!laidOut || targetIndex < 0) return;
    const timer = setTimeout(() => listRef.current?.scrollToIndex({ index: targetIndex, viewPosition: 0.4, animated: true }), 250);
    return () => clearTimeout(timer);
  }, [laidOut, targetIndex, highlightSong, id]);
  const data = isAlbum ? album.data : isPlaylist ? playlist.data : artist.data;
  const title = isFavorites ? favoritesItem.name : isSong ? song.data?.title || name || 'Song' : isDownloads ? _(msg`Downloaded Music`) : data?.name ?? (isArtist ? localArtist?.name || rankings.data?.artist || artistName || _(msg`Artist`) : name ?? (isAlbum ? _(msg`Album`) : isPlaylist ? _(msg`Playlist`) : _(msg`Artist`)));
  const iosScreenOptions = useMemo(() => ({ presentation: 'card' as const, title, headerTitle: '' }), [title]);
  const coverArt = data?.coverArt || song.data?.coverArt || (isArtist ? localArtist?.coverArt : undefined) || routeArt || (isPlaylist ? songs[0]?.coverArt : undefined);
  const localControls = isArtist ? !!artist.data : isAlbum ? !!album.data : true;
  const catalogArtwork = catalog.data?.releaseMbId || catalog.data?.releases.find(release => release.releaseMbId)?.releaseMbId || catalog.data?.tracks.find(track => track.releaseMbId)?.releaseMbId;
  const albumCredits = isAlbum ? getArtistCredits(album.data || { artist: remoteArtist }) : [];
  const result = isFavorites ? favorites : isSong ? song : isAlbum ? album : isPlaylist ? playlist : artist;
  const disabled = !player.available || player.busy;
  const coverSize = Math.min(320, Math.max(100, dimensions.width * 0.73));
  const favoritesArtSize = Math.min(dimensions.width, 520);
  const collectionSurface = isFavorites ? theme.palette.surface : theme.palette.background;
  const canSort = isAlbum || isArtist || isPlaylist || isFavorites || isDownloads;
  const play = (songId?: string, shuffle = false) => player.playCollection(songs, songId, shuffle, isPlaylist && id ? { id, name: title } : undefined);

  const playlists = useQuery({ queryKey: ['navidrome', connection?.salt, 'playlists'], queryFn: ({ signal }) => getPlaylists(connection!, signal), enabled: !!connection && !!playlistSongs, retry: false });
  const editablePlaylists = playlists.data?.filter((item) => !item.owner || item.owner === connection?.username) ?? [];
  const add = useMutation({
    mutationFn: (playlistId: string) => addSongsToPlaylist(connection!, playlistId, playlistSongs!.map((song) => song.id)),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ['navidrome', connection?.salt, 'playlist'] }); void queryClient.invalidateQueries({ queryKey: ['navidrome', connection?.salt, 'playlists'] }); },
    onSuccess: () => { setPlaylistSongs(null); Alert.alert(_(msg`Added to playlist`)); },
    onError: () => Alert.alert(_(msg`Could not add all songs to playlist`)),
  });
  const favorite = useMutation({
    mutationFn: () => setAlbumFavorite(connection!, id, !album.data?.starred),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['navidrome', connection?.salt, 'album', id] }); },
    onError: () => Alert.alert(_(msg`Could not update favorite`)),
  });
  function queueActions(items: NavidromeSong[]): TrackAction[] {
    return [
      { label: _(msg`Play Next`), icon: 'text.line.first.and.arrowtriangle.forward', disabled: disabled || !player.song || !items.length, onPress: () => player.enqueueCollection(items, 'next') },
      { label: _(msg`Play After`), subtitle: player.sourcePlaylist?.name, icon: 'text.line.last.and.arrowtriangle.forward', disabled: disabled || !player.song || !items.length, onPress: () => player.enqueueCollection(items, 'after') },
    ];
  }
  const downloadSongs = isArtist ? artistTracks.data ?? [] : songs;
  const downloadAction = downloads.action(downloadSongs);
  const shareAction: TrackAction = { label: _(msg`Share`), icon: 'square.and.arrow.up', disabled: isAlbum ? !(album.data?.artist || remoteArtist) : isArtist ? !title : isSong ? !song.data?.artist : true, onPress: () => { if (isAlbum) share.open('album', album.data?.artist || remoteArtist || '', title); else if (isArtist) share.open('artist', title); else if (isSong) share.open('track', song.data?.artist || '', title); } };
  const shortcuts: TrackAction[] = [
    ...(downloads.available && downloadSongs.length ? [downloadAction] : []),
    ...(isAlbum && album.data ? [{ label: album.data.starred ? _(msg`Unfavorite`) : _(msg`Favorite`), icon: (album.data.starred ? 'star.fill' : 'star') as TrackAction['icon'], disabled: favorite.isPending, onPress: () => favorite.mutate() }] : []),
    ...(!isDownloads && !isFavorites ? [shareAction] : []),
  ];
  const pinItem: PinItem | undefined = isFavorites ? favoritesItem : isSong && song.data ? songPin(song.data) : (isAlbum || isArtist || isPlaylist) && id ? { kind: isAlbum ? "album" : isArtist ? "artist" : "playlist", id, name: title, coverArt } : undefined;
  const sortActions: TrackAction[] = isArtist || isAlbum ? [
    { label: _(msg`Top Songs`), icon: topSongsSelected ? 'checkmark' : 'chart.bar', onPress: () => setTrackSort('top') },
    { label: _(msg`Track number`), icon: !topSongsSelected ? 'checkmark' : 'number', onPress: () => setTrackSort('number'), disabled: !id },
  ] : [
    { label: _(msg`Default order`), icon: trackSort === 'default' ? 'checkmark' : 'list.bullet', onPress: () => setTrackSort('default') },
    { label: _(msg`Title`), icon: trackSort === 'title' ? 'checkmark' : 'textformat.abc', onPress: () => setTrackSort('title') },
    { label: _(msg`Artist`), icon: trackSort === 'artist' ? 'checkmark' : 'person', onPress: () => setTrackSort('artist') },
  ];
  const groups: TrackAction[][] = [
    ...(pinItem && localControls ? [[pinToggleAction(pinStore, pinItem)]] : []),
    ...(localControls ? [[{ label: _(msg`Add to Playlist`), icon: 'text.badge.plus' as const, disabled: !songs.length || !connection, onPress: () => setPlaylistSongs(songs) }], queueActions(songs)] : []),
  ];
  const menuProps = { tintColor: theme.palette.text, menuColorScheme: dark ? 'dark' as const : 'light' as const };

  const albumRow = (item: NavidromeAlbum) => (
    <PinContextMenu key={item.id} item={{ ...item, kind: "album" }} search={segments.some(segment => segment === "search")} style={[styles.row, { borderBottomColor: theme.palette.separator }]}>{zoom => <>
      {zoom(<SongArtwork coverArt={item.coverArt} size={64} />)}
      <View style={styles.flex}><AppText variant="headline" numberOfLines={2}>{item.name}</AppText>
        {!!item.year && <AppText tone="secondary" variant="subheadline">{item.year}</AppText>}</View>
      <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={theme.palette.textSecondary} size={16} />
    </>}</PinContextMenu>
  );

  function renderSong({ item, index }: { item: NavidromeSong; index: number }) {
    const current = player.song?.id === item.id;
    return (
      <View style={[a.flex_row, a.items_center, a.gap_sm, !isAlbum && { marginLeft: -tokens.space.xl }, item.id === highlightSong && theme.atoms.bg_selected]}>
        {!isAlbum && <View style={[a.items_center, styles.favoriteIndicator]}>{(isFavorites || item.starred) && <SymbolView name={{ ios: 'star.fill', android: 'star', web: 'star' }} size={11} tintColor={theme.palette.textSecondary} />}</View>}
        <PinContextMenu item={songPin(item)} search={segments.some(segment => segment === "search")} disabled={!player.available || (player.busy && !current)} onPress={() => current && !isAlbum ? router.push(pinHref(songPin(item), segments.some(segment => segment === "search"))) : current ? player.toggle() : play(item.id)} style={[a.flex_1, a.flex_row, a.items_center, a.gap_md, styles.songContent]}>{zoom => <>
          {isAlbum ? <AppText tone={current ? 'accent' : 'secondary'} style={styles.trackNumber}>{item.track ?? (topSongsSelected ? undefined : index + 1)}</AppText> : zoom(<SongArtwork coverArt={item.coverArt} size={48} radius={tokens.borderRadius.xs} />)}
          <View style={styles.flex}>
            <AppText variant="headline" tone={current ? 'accent' : 'primary'} numberOfLines={1}>{item.title}</AppText>
            {!!item.artist && <AppText tone="secondary" variant="subheadline" numberOfLines={1}>{item.artist}</AppText>}
          </View>
          {current && player.song?.isPlaying && <SymbolView name={{ ios: 'waveform', android: 'equalizer', web: 'equalizer' }} size={18} tintColor={theme.palette.accent} />}
        </>}</PinContextMenu>
        {downloads.status([item]) === 'downloading' && <DownloadProgress progress={downloads.progress([item])} color={theme.palette.accent} trackColor={theme.palette.separator} size={15} />}
        {downloads.status([item]) === 'downloaded' && <SymbolView name={{ ios: 'arrow.down.circle.fill', android: 'download_done', web: 'download_done' }} size={15} tintColor={theme.palette.textSecondary} />}
        <TrackMenu {...menuProps} tintColor={theme.palette.textSecondary} groups={[[pinToggleAction(pinStore, songPin(item)), ...(downloads.available ? [downloads.action([item])] : []), { label: _(msg`Share Song`), icon: 'square.and.arrow.up', disabled: !connection, onPress: () => share.open('track', item.artist || '', item.title) }], [{ label: _(msg`Add to Playlist`), icon: 'text.badge.plus', disabled: !connection, onPress: () => setPlaylistSongs([item]) }], queueActions([item])]} />
        <View pointerEvents="none" style={[styles.songSeparator, { left: isAlbum ? 37 : 80, backgroundColor: theme.palette.separator }]} />
      </View>
    );
  }
  return (
    <View collapsable={false} style={[a.flex_1, { backgroundColor: collectionSurface }]}>
      <Stack.Screen options={Platform.OS === 'ios' ? iosScreenOptions : { presentation: 'card', title, headerTitle: title, headerRight: () => <View style={styles.toolbar}>
        {!isDownloads && !isFavorites && <GlassIconButton accessibilityLabel={_(msg`Share`)} disabled={shareAction.disabled} onPress={shareAction.onPress}><SymbolView name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }} size={22} tintColor={theme.palette.text} /></GlassIconButton>}
        {canSort && <TrackMenu {...menuProps} title={_(msg`Sort songs`)} triggerIcon="arrow.up.arrow.down" groups={[sortActions]} />}
        <TrackMenu {...menuProps} groups={[shortcuts, ...groups]} title={_(msg`Collection options`)} />
      </View> }} />
      {Platform.OS === 'ios' && <CollectionZoomDismissal />}
      {Platform.OS === 'ios' && <Stack.Toolbar placement="right">
        {!isDownloads && !isFavorites && <Stack.Toolbar.Button icon="square.and.arrow.up" accessibilityLabel={_(msg`Share`)} disabled={shareAction.disabled} onPress={shareAction.onPress} />}
        {canSort && <Stack.Toolbar.Menu icon="arrow.up.arrow.down" accessibilityLabel={_(msg`Sort songs`)}>
          {sortActions.map(action => <Stack.Toolbar.MenuAction key={action.label} icon={action.icon} disabled={action.disabled} onPress={action.onPress}>{action.label}</Stack.Toolbar.MenuAction>)}
        </Stack.Toolbar.Menu>}
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel={_(msg`Collection options`)}>
          {!!shortcuts.length && <Stack.Toolbar.Menu inline palette>
            {shortcuts.map((action) => <Stack.Toolbar.MenuAction key={action.label} icon={action.icon} subtitle={action.subtitle} disabled={action.disabled} onPress={action.onPress}>{action.label}</Stack.Toolbar.MenuAction>)}
          </Stack.Toolbar.Menu>}
          {groups.filter((group) => group.length).map((group, index) => <Stack.Toolbar.Menu key={index} inline>
            {group.map((action) => <Stack.Toolbar.MenuAction key={action.label} icon={action.icon} subtitle={action.subtitle} disabled={action.disabled} onPress={action.onPress}>{action.label}</Stack.Toolbar.MenuAction>)}
          </Stack.Toolbar.Menu>)}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>}
      {!isDownloads && !isFavorites && <ArtworkAmbientBackground uri={artworkUri} dark={dark} />}
      <TabScroll><FlatList style={a.flex_1} ref={listRef} onLayout={() => setLaidOut(true)} onScrollToIndexFailed={({ index, averageItemLength }) => { listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false }); setTimeout(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.4, animated: true }), 350); }} data={songs} keyExtractor={(item, index) => isPlaylist ? `${item.id}:${index}` : item.id} renderItem={renderSong} contentInsetAdjustmentBehavior={isFavorites && Platform.OS === 'ios' ? 'never' : 'automatic'} contentContainerStyle={[a.px_20, a.pb_2xl, isFavorites && Platform.OS === 'ios' && { paddingBottom: insets.bottom + tokens.space._5xl * 2 }, Platform.OS === 'web' && { paddingBottom: 170 }]}
        ListHeaderComponent={<View style={[a.items_center, a.gap_sm, a.pb_lg, !isFavorites && a.pt_2xl]}>
          {isFavorites ? <View style={[a.items_center, a.justify_center, { marginHorizontal: -tokens.space.xl, width: dimensions.width, height: favoritesArtSize * 0.8, overflow: 'hidden', backgroundColor: theme.palette.accent }]}>
            <Link.AppleZoomTarget><PinnedArtwork item={favoritesItem} size={favoritesArtSize} radius={0} /></Link.AppleZoomTarget>
            <LinearGradient pointerEvents="none" colors={[theme.palette.accent + '00', collectionSurface]} locations={[0.4, 1]} style={StyleSheet.absoluteFill} />
          </View> : !isDownloads && <Link.AppleZoomTarget><TealArtwork onArtworkChange={setArtworkUri} coverArt={coverArt} releaseMbId={isArtist ? catalogArtwork : releaseMbId} artist={isArtist ? rankingArtist : isAlbum ? album.data?.artist || remoteArtist : isSong ? song.data?.artist : undefined} track={isSong ? song.data?.title : undefined} release={isAlbum ? name : undefined} size={coverSize} radius={isArtist ? coverSize / 2 : tokens.borderRadius.lg} /></Link.AppleZoomTarget>}
          <AppText variant="title" accessibilityRole="header" accessibilityLabel={listenerRank === 1 ? _(msg`${title}, number one listener`) : title} style={styles.center}>
            {title}{listenerRank === 1 && <AppText variant="title" tone="accent"> ★</AppText>}
          </AppText>
          {isPlaylist && !!playlist.data?.owner && <AppText variant="headline" style={styles.center}>{playlist.data.owner}</AppText>}
          {isFavorites && !!connection?.username && <AppText variant="headline" style={styles.center}>{connection.username}</AppText>}
          {isSong && !!song.data?.artist && <AppText variant="headline" tone="secondary" style={styles.center}>{song.data.artist}</AppText>}
          {!!albumCredits.length && <View style={[a.flex_row, a.flex_wrap, a.justify_center, a.gap_md]}>
            {albumCredits.map(credit => <Pressable key={credit.id || credit.name} accessibilityRole="button" onPress={() => openCollection('artist', credit.id || '', credit.name)} style={styles.credit}>
              <AppText variant="headline" style={styles.center}>{credit.name}</AppText>
            </Pressable>)}
          </View>}
          {isAlbum && !!album.data && !!(album.data.genre || album.data.year) && <AppText tone="secondary" variant="subheadline">{[album.data.genre, album.data.year].filter(Boolean).join(' · ')}</AppText>}
          {isDownloads ? (songs.length ? null : <AppText tone="secondary">{_(msg`No downloaded songs`)}</AppText>) : isArtist && artistName ? null : isAlbum && remoteArtist && name && !id ? null : !connection || (!id && !isFavorites) || (!isAlbum && !isArtist && !isPlaylist && !isFavorites && !isSong) ? <AppText tone="secondary">{_(msg`Collection unavailable`)}</AppText>
            : result.isPending ? <ActivityIndicator color={theme.palette.accent} />
            : result.isError ? <><AppText tone="secondary">{_(msg`Could not load collection`)}</AppText><AppButton label={_(msg`Try again`)} onPress={() => void result.refetch()} /></> : null}
          {(songs.length > 0 || downloadSongs.length > 0) && <View style={[a.flex_row, a.items_center, a.justify_center, a.gap_md, a.w_full, a.mt_md, a.mb_md, styles.actions]}>
            <GlassIconButton size={48} accessibilityLabel={_(msg`Shuffle`)} disabled={disabled || !songs.length} onPress={() => play(undefined, true)}>
              <SymbolView name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }} size={25} tintColor={theme.palette.text} />
            </GlassIconButton>
            <Pressable accessibilityRole="button" accessibilityLabel={_(msg`Play`)} accessibilityState={{ disabled: disabled || !songs.length }} disabled={disabled || !songs.length} onPress={() => play()} style={({ pressed }) => [a.flex_1, a.flex_row, a.items_center, a.justify_center, a.gap_sm, a.rounded_full, styles.play, { backgroundColor: theme.palette.text, opacity: disabled || !songs.length ? 0.5 : pressed ? 0.75 : 1 }]}>
              <SymbolView name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }} size={20} tintColor={theme.palette.background} />
              <AppText variant="headline" style={{ color: theme.palette.background }}>{_(msg`Play`)}</AppText>
            </Pressable>
            {downloads.available && !isDownloads && <GlassIconButton size={48} accessibilityLabel={downloadAction.label} disabled={downloadAction.disabled} onPress={downloadAction.onPress}>
              {downloads.status(downloadSongs) === 'downloading' ? <DownloadProgress progress={downloads.progress(downloadSongs)} color={theme.palette.accent} trackColor={theme.palette.separator} /> : <SymbolView name={downloads.status(downloadSongs) === 'downloaded' ? { ios: 'checkmark', android: 'download_done', web: 'download_done' } : { ios: 'arrow.down', android: 'download', web: 'download' }} size={25} tintColor={theme.palette.text} />}
            </GlassIconButton>}
          </View>}
          {isArtist && !!rankingArtist && <ArtistOverviewStats stats={catalog} listenerRank={listenerRank} />}
          {isArtist && <View style={a.w_full}><AppText variant="title" accessibilityRole="header">{topSongsSelected ? _(msg`Top Songs`) : _(msg`Songs`)}</AppText></View>}
          {!!songs.length && <View style={[a.w_full, { height: StyleSheet.hairlineWidth, backgroundColor: theme.palette.separator }]} />}
          {isArtist && trackSort === 'number' && artistTracks.isFetching && <ActivityIndicator color={theme.palette.accent} />}
          {isArtist && trackSort === 'number' && artistTracks.isError && <AppButton label={_(msg`Could not load songs. Try again`)} onPress={() => void artistTracks.refetch()} />}

        </View>}
        ListFooterComponent={isArtist ? <>
          {topSongsSelected && <ArtistCatalogRows artist={rankingArtist} tracks={catalog.data?.tracks ?? []} releases={[]} localSongs={songs} localAlbums={[]} loading={catalog.isLoading || (!!id && artist.isLoading) || top.isLoading} />}
          <View style={styles.discography}>
            <AppText variant="title">{_(msg`Albums`)}</AppText>
            {artist.data?.album?.map(albumRow)}
            <ArtistCatalogRows artist={rankingArtist} tracks={[]} releases={catalog.data?.releases ?? []} localSongs={[]} localAlbums={artist.data?.album ?? []} loading={catalog.isLoading || (!!id && artist.isLoading)} albums />
          </View>
          {!!rankingArtist && <ArtistCommunityRankings period={period} setPeriod={setPeriod} stats={rankings} showStats={false} />}
        </> : isAlbum ? <>
          {!id && !!albumArtist && <ArtistCatalogRows artist={albumArtist} tracks={remoteAlbumCatalog.data?.tracks ?? []} releases={[]} localSongs={[]} localAlbums={[]} loading={remoteAlbumCatalog.isLoading} />}
          {!!albumArtist && !!albumName && <ArtistCommunityRankings period={period} setPeriod={setPeriod} stats={albumRankings} />}
        </> : !isDownloads && result.isSuccess && !songs.length ? <AppText tone="secondary">{_(msg`No songs available`)}</AppText> : undefined}
      /></TabScroll>
      {share.dialog}
      <ChoiceSheet visible={!!playlistSongs} title={_(msg`Add to Playlist`)} onClose={() => { if (!add.isPending) setPlaylistSongs(null); }}>
        {playlists.isPending ? <ActivityIndicator /> : playlists.isError ? <AppButton label={_(msg`Try again`)} onPress={() => void playlists.refetch()} /> : editablePlaylists.map((item) => <AppButton key={item.id} fullWidth label={item.name} disabled={add.isPending} onPress={() => add.mutate(item.id)} />)}
        {playlists.isSuccess && !editablePlaylists.length && <AppText tone="secondary">{_(msg`No editable playlists`)}</AppText>}
      </ChoiceSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: 'center' },
  credit: { justifyContent: 'center', minHeight: 44 },
  actions: { maxWidth: 320 },
  play: { minHeight: 48 },
  toolbar: { flexDirection: 'row', alignItems: 'center' },
  songContent: { minHeight: 58, paddingVertical: tokens.space.xs },
  favoriteIndicator: { width: tokens.space.md },
  songSeparator: { position: 'absolute', right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  trackNumber: { width: 25, textAlign: 'center', fontVariant: ['tabular-nums'] },
  discography: { gap: 8, marginTop: 24 },
});
