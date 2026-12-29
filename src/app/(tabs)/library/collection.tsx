import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useTheme } from '@/alf';
import { useDownloadAction } from '@/components/download-action';
import { useNavidromeShare } from '@/components/navidrome-share';
import { ChoiceSheet } from '@/components/choice-sheet';
import { PlayerAmbientBackground } from '@/components/player-ambient-background';
import TrackMenu, { type TrackAction } from '@/components/track-menu';
import { GlassIconButton } from '@/components/ui/glass-icon-button';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { SongArtwork } from '@/components/song-artwork';
import { collectionHref } from '@/components/track-actions';
import { AppButton, AppText } from '@/components/ui';
import { useConnection } from '@/music/connection-provider';
import { addSongsToPlaylist, getAlbum, getArtist, getPlaylist, getPlaylists, getTopSongs, setAlbumFavorite, type NavidromeAlbum, type NavidromeSong } from '@/music/navidrome';
import { usePlayer } from '@/music/player-provider';

export default function CollectionScreen() {
  const { _ } = useLingui();
  const theme = useTheme();
  const { connection } = useConnection();
  const { id, kind, name } = useLocalSearchParams<{ id: string; kind: string; name: string }>();
  const isAlbum = kind === 'album';
  const isPlaylist = kind === 'playlist';
  const isArtist = kind === 'artist';
  const isDownloads = kind === 'downloads';
  const downloads = useDownloadAction();
  const share = useNavidromeShare();
  const player = usePlayer();
  const dimensions = useWindowDimensions();
  const dark = useColorScheme() === 'dark';
  const queryClient = useQueryClient();
  const [playlistSongs, setPlaylistSongs] = useState<NavidromeSong[] | null>(null);
  const album = useQuery({ queryKey: ['navidrome', connection?.salt, 'album', id], queryFn: ({ signal }) => getAlbum(connection!, id, signal), enabled: !!connection && !!id && isAlbum, retry: false });
  const artist = useQuery({ queryKey: ['navidrome', connection?.salt, 'artist', id], queryFn: ({ signal }) => getArtist(connection!, id, signal), enabled: !!connection && !!id && kind === 'artist', retry: false });
  const playlist = useQuery({ queryKey: ['navidrome', connection?.salt, 'playlist', id], queryFn: ({ signal }) => getPlaylist(connection!, id, signal), enabled: !!connection && !!id && isPlaylist, retry: false });
  const top = useQuery({ queryKey: ['navidrome', connection?.salt, 'topSongs', id], queryFn: ({ signal }) => getTopSongs(connection!, artist.data!.name, signal), enabled: !!connection && !isAlbum && !!artist.data, retry: false });
  const songs = useMemo(() => isDownloads ? downloads.songs : isAlbum
    ? [...(album.data?.song ?? [])].sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.track ?? 0) - (b.track ?? 0))
    : isPlaylist ? playlist.data?.entry ?? [] : top.data ?? [], [isDownloads, downloads.songs, isAlbum, isPlaylist, album.data, playlist.data, top.data]);
  const data = isAlbum ? album.data : isPlaylist ? playlist.data : artist.data;
  const title = isDownloads ? _(msg`Downloaded Music`) : data?.name ?? name ?? (isAlbum ? _(msg`Album`) : isPlaylist ? _(msg`Playlist`) : _(msg`Artist`));
  const result = isAlbum ? album : isPlaylist ? playlist : artist;
  const disabled = !player.available || player.busy;
  const coverSize = Math.min(320, Math.max(100, dimensions.width * 0.73));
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
  const downloadAction = downloads.action(songs);
  const shareAction: TrackAction = { label: _(msg`Share`), icon: 'square.and.arrow.up', disabled: !connection || !data, onPress: () => share.open(id, title) };
  const shortcuts: TrackAction[] = [
    ...(downloads.available && !isArtist ? [downloadAction] : []),
    ...(isAlbum && album.data ? [{ label: album.data.starred ? _(msg`Unfavorite`) : _(msg`Favorite`), icon: (album.data.starred ? 'star.fill' : 'star') as TrackAction['icon'], disabled: favorite.isPending, onPress: () => favorite.mutate() }] : []),
    ...(!isDownloads ? [shareAction] : []),
  ];
  const groups: TrackAction[][] = [
    [{ label: _(msg`Add to Playlist`), icon: 'text.badge.plus', disabled: !songs.length || !connection, onPress: () => setPlaylistSongs(songs) }],
    queueActions(songs),
  ];
  const menuProps = { tintColor: theme.palette.text, menuColorScheme: dark ? 'dark' as const : 'light' as const };

  const albumRow = (item: NavidromeAlbum) => (
    <Pressable key={item.id} accessibilityRole="button" onPress={() => router.push(collectionHref('album', item.id, item.name))}
      style={({ pressed }) => [styles.row, { borderBottomColor: theme.palette.separator }, pressed && theme.atoms.bg_selected]}>
      <SongArtwork coverArt={item.coverArt} size={64} />
      <View style={styles.flex}><AppText variant="headline" numberOfLines={2}>{item.name}</AppText>
        {!!item.year && <AppText tone="secondary" variant="subheadline">{item.year}</AppText>}</View>
      <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={theme.palette.textSecondary} size={16} />
    </Pressable>
  );

  function renderSong({ item, index }: { item: NavidromeSong; index: number }) {
    const current = player.song?.id === item.id;
    return (
      <View style={[styles.row, { borderBottomColor: theme.palette.separator }]}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: current, disabled }} disabled={disabled}
          onPress={() => current ? player.toggle() : play(item.id)} style={({ pressed }) => [styles.songContent, pressed && theme.atoms.bg_selected]}>
          {isAlbum ? <AppText tone={current ? 'accent' : 'secondary'} style={styles.trackNumber}>{item.track ?? index + 1}</AppText> : <SongArtwork coverArt={item.coverArt} />}
          <View style={styles.flex}>
            <AppText variant="headline" tone={current ? 'accent' : 'primary'} numberOfLines={2}>{item.title}</AppText>
            {!!item.artist && <AppText tone="secondary" variant="subheadline" numberOfLines={1}>{item.artist}</AppText>}
          </View>
          {current && player.song?.isPlaying && <SymbolView name={{ ios: 'waveform', android: 'equalizer', web: 'equalizer' }} size={18} tintColor={theme.palette.accent} />}
        </Pressable>
        {downloads.status([item]) === 'downloaded' && <SymbolView name={{ ios: 'arrow.down.circle.fill', android: 'download_done', web: 'download_done' }} size={15} tintColor={theme.palette.textSecondary} />}
        <TrackMenu {...menuProps} groups={[[...(downloads.available ? [downloads.action([item])] : []), { label: _(msg`Share Song`), icon: 'square.and.arrow.up', disabled: !connection, onPress: () => share.open(item.id, item.title) }], [{ label: _(msg`Add to Playlist`), icon: 'text.badge.plus', disabled: !connection, onPress: () => setPlaylistSongs([item]) }], queueActions([item])]} />
      </View>
    );
  }
  return (
    <View style={[styles.flex, theme.atoms.bg]}>
      {dark && <PlayerAmbientBackground coverArt={data?.coverArt} />}
      <Stack.Screen options={{ title, headerTitle: Platform.OS === 'ios' ? '' : title, headerRight: Platform.OS === 'ios' ? undefined : () => <View style={styles.toolbar}>
        {!isDownloads && <GlassIconButton accessibilityLabel={_(msg`Share`)} disabled={shareAction.disabled} onPress={shareAction.onPress}><SymbolView name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }} size={22} tintColor={theme.palette.text} /></GlassIconButton>}
        <TrackMenu {...menuProps} groups={[shortcuts, ...groups]} title={_(msg`Collection options`)} />
      </View> }} />
      {Platform.OS === 'ios' && <Stack.Toolbar placement="right">
        {!isDownloads && <Stack.Toolbar.Button icon="square.and.arrow.up" accessibilityLabel={_(msg`Share`)} disabled={shareAction.disabled} onPress={shareAction.onPress} />}
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel={_(msg`Collection options`)}>
          {!!shortcuts.length && <Stack.Toolbar.Menu inline palette>
            {shortcuts.map((action) => <Stack.Toolbar.MenuAction key={action.label} icon={action.icon} subtitle={action.subtitle} disabled={action.disabled} onPress={action.onPress}>{action.label}</Stack.Toolbar.MenuAction>)}
          </Stack.Toolbar.Menu>}
          {groups.filter((group) => group.length).map((group, index) => <Stack.Toolbar.Menu key={index} inline>
            {group.map((action) => <Stack.Toolbar.MenuAction key={action.label} icon={action.icon} subtitle={action.subtitle} disabled={action.disabled} onPress={action.onPress}>{action.label}</Stack.Toolbar.MenuAction>)}
          </Stack.Toolbar.Menu>)}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>}
      <FlatList data={songs} keyExtractor={(item, index) => isPlaylist ? `${item.id}:${index}` : item.id} renderItem={renderSong} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[styles.list, Platform.OS === 'web' && { paddingBottom: 170 }]}
        ListHeaderComponent={<View style={styles.header}>
          {!isDownloads && <SongArtwork coverArt={data?.coverArt} size={coverSize} radius={isArtist ? coverSize / 2 : 16} />}
          <AppText variant="title" accessibilityRole="header" style={styles.center}>{title}</AppText>
          {isAlbum && !!album.data?.artist && <Pressable accessibilityRole="button" disabled={!album.data.artistId} onPress={() => router.push(collectionHref('artist', album.data!.artistId!, album.data!.artist!))}>
            <AppText tone={album.data.artistId ? 'accent' : 'secondary'} variant="headline">{album.data.artist}</AppText>
          </Pressable>}
          {isAlbum && !!album.data && !!(album.data.genre || album.data.year) && <AppText tone="secondary" variant="subheadline">{[album.data.genre, album.data.year].filter(Boolean).join(' · ')}</AppText>}
          {isDownloads ? (songs.length ? null : <AppText tone="secondary">{_(msg`No downloaded songs`)}</AppText>) : !connection || !id || (!isAlbum && !isArtist && !isPlaylist) ? <AppText tone="secondary">{_(msg`Collection unavailable`)}</AppText>
            : result.isPending ? <ActivityIndicator color={theme.palette.accent} />
            : result.isError ? <><AppText tone="secondary">{_(msg`Could not load collection`)}</AppText><AppButton label={_(msg`Try again`)} onPress={() => void result.refetch()} /></> : null}
          {songs.length > 0 && <View style={styles.actions}>
            <GlassIconButton size={54} accessibilityLabel={_(msg`Shuffle`)} disabled={disabled} onPress={() => play(undefined, true)}>
              <SymbolView name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }} size={25} tintColor={theme.palette.accent} />
            </GlassIconButton>
            <Pressable accessibilityRole="button" disabled={disabled} onPress={() => play()} style={({ pressed }) => [styles.play, { backgroundColor: theme.palette.accent, opacity: disabled || pressed ? 0.5 : 1 }]}>
              <SymbolView name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }} size={23} tintColor={dark ? '#211535' : '#FFFFFF'} />
              <AppText variant="headline" style={{ color: dark ? '#211535' : '#FFFFFF' }}>{_(msg`Play`)}</AppText>
            </Pressable>
            {downloads.available && !isArtist && !isDownloads && <GlassIconButton size={54} accessibilityLabel={downloadAction.label} disabled={downloadAction.disabled} onPress={downloadAction.onPress}>
              {downloads.status(songs) === 'downloading' ? <ActivityIndicator color={theme.palette.accent} /> : <SymbolView name={downloads.status(songs) === 'downloaded' ? { ios: 'checkmark.circle.fill', android: 'download_done', web: 'download_done' } : { ios: 'arrow.down', android: 'download', web: 'download' }} size={25} tintColor={theme.palette.accent} />}
            </GlassIconButton>}
          </View>}
          {isArtist && !!songs.length && <AppText variant="headline" style={styles.heading}>{_(msg`Popular songs`)}</AppText>}
          {isArtist && artist.isSuccess && top.isLoading && <ActivityIndicator color={theme.palette.accent} />}
          {isArtist && artist.isSuccess && (top.isError || (top.isSuccess && !songs.length)) &&
            <AppText tone="secondary" variant="caption">{_(msg`Popular songs aren’t available for this artist.`)}</AppText>}
        </View>}
        ListFooterComponent={isArtist && artist.data ? <View style={styles.discography}>
          <AppText variant="title">{_(msg`Albums`)}</AppText>
          {artist.data.album?.length ? artist.data.album.map(albumRow) : <AppText tone="secondary">{_(msg`No albums available`)}</AppText>}
        </View> : !isDownloads && !isArtist && result.isSuccess && !songs.length ? <AppText tone="secondary">{_(msg`No songs available`)}</AppText> : undefined}
      />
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
  list: { paddingHorizontal: 20, paddingBottom: 20 },
  header: { alignItems: 'center', gap: 10, paddingVertical: 24 },
  center: { textAlign: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, width: '100%', maxWidth: 320, marginTop: 10, marginBottom: 6 },
  play: { flex: 1, minHeight: 54, borderRadius: 27, flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center' },
  toolbar: { flexDirection: 'row', alignItems: 'center' },
  songContent: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  heading: { alignSelf: 'flex-start', marginTop: 16 },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  trackNumber: { width: 25, textAlign: 'center', fontVariant: ['tabular-nums'] },
  discography: { gap: 8, marginTop: 24 },
});
