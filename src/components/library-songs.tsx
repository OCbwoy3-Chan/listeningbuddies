import { SongArtist, SongTitle } from '@/components/song-title';
import { TabScroll } from '@/components/tab-scroll';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Plural } from '@lingui/react/macro';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, FlatList, Platform, StyleSheet, View } from 'react-native';

import { accountHref } from '@/navigation/routes';
import { atoms as a, tokens, useTheme } from '@/alf';
import { useConnection } from '@/music/connection-provider';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { DownloadProgress } from './download-progress';
import { useDownloadAction } from './download-action';
import { useTealShare } from './teal-share';
import { useSourceActions } from './track-actions';
import TrackMenu from './track-menu';
import PinContextMenu from './library/pin-context-menu';
import { songPin, useLibraryPins } from '@/music/library-pins';
import { pinHref, pinToggleAction } from './library/pin-actions';
import { usePlayer } from '@/music/player-provider';
import { useSongs } from '@/music/use-songs';
import { SongArtwork } from './song-artwork';
import { AppButton, AppText } from './ui';

export default function LibrarySongs() {
  const t = useTheme();
  const { _ } = useLingui();
  const { connection, loading } = useConnection();
  const player = usePlayer();
  const sourceActions = useSourceActions();
  const pinStore = useLibraryPins();
  const downloads = useDownloadAction();
  const share = useTealShare();
  const scheme = useColorScheme();
  const { query: songs, items } = useSongs();

  function renderStatus() {
    if (loading || (connection && songs.isPending)) return <ActivityIndicator color={t.palette.accent} />;
    if (!connection) {
      return (
        <>
          <AppText tone="secondary">{_(msg`Connect a music source to browse and play songs from your library.`)}</AppText>
          <AppButton
            label={_(msg`Connect Music Source`)}
            onPress={() => router.push(accountHref)}
          />
        </>
      );
    }

    return (
      <>
        {songs.data && <AppText variant="subheadline" tone="secondary" accessibilityLiveRegion="polite">
          {songs.hasNextPage ? <Plural value={items.length} one="# song loaded" other="# songs loaded" /> : <Plural value={items.length} one="# song" other="# songs" />}
        </AppText>}
        {player.failed && <AppText tone="secondary">{_(msg`Could not play this song. Check your Navidrome connection and try again.`)}</AppText>}
        {player.audioUnavailable && <AppText tone="secondary">{_(msg`Update your development build to enable music playback.`)}</AppText>}
        {songs.isError && !songs.isFetchNextPageError && (
          <>
            <AppText tone="secondary">{_(msg`Could not load your music library.`)}</AppText>
            <AppButton label={_(msg`Try again`)} onPress={() => void songs.refetch()} />
          </>
        )}
        {songs.isSuccess && items.length === 0 && <AppText tone="secondary">{_(msg`Your music library is empty.`)}</AppText>}
      </>
    );
  }

  return <>
    <TabScroll><FlatList
      style={[a.flex_1, t.atoms.bg]}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.list}
      data={connection ? items : []}
      keyExtractor={(item) => item.id}
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      windowSize={5}
      refreshing={!!connection && songs.isRefetching}
      onRefresh={connection ? () => void songs.refetch() : undefined}
      onEndReached={() => {
        if (songs.hasNextPage && !songs.isFetching && !songs.isFetchNextPageError) void songs.fetchNextPage();
      }}
      onEndReachedThreshold={0.5}
      ListHeaderComponent={(
        <>
          <View style={[a.px_20, styles.status]}>{renderStatus()}</View>
        </>
      )}
      ListFooterComponent={songs.isFetchingNextPage ? <ActivityIndicator color={t.palette.accent} /> : songs.isFetchNextPageError ? (
        <View style={[a.px_20, styles.status]}>
          <AppText tone="secondary">{_(msg`Could not load more songs.`)}</AppText>
          <AppButton label={_(msg`Try again`)} onPress={() => void songs.fetchNextPage()} />
        </View>
      ) : undefined}
      renderItem={({ item }) => {
        const selected = player.song?.id === item.id;
        const playing = selected && player.song?.isPlaying;
        const pending = player.pendingSongId === item.id;
        return (
          <View style={[a.pr_xl, a.flex_row, a.items_center, a.gap_sm]}>
          <View style={[a.items_center, styles.favoriteIndicator]}>{!!item.starred && <SymbolView name={{ ios: 'star.fill', android: 'star', web: 'star' }} size={11} tintColor={t.palette.textSecondary} />}</View>
          <PinContextMenu item={songPin(item)} disabled={!player.available || (player.busy && !selected)} onPress={() => selected ? router.push(pinHref(songPin(item))) : player.playSong(item.id)} style={[a.flex_1, a.flex_row, a.items_center, a.gap_md, styles.song]}>{zoom => <>
            {zoom(<SongArtwork song={item} coverArt={item.coverArt} size={48} radius={tokens.borderRadius.xs} />)}
            <View style={[a.flex_1, a.flex_row, a.items_center, a.gap_sm, styles.details]}>
              <View style={a.flex_1}>
                <SongTitle numberOfLines={1} variant="headline" tone={selected ? 'accent' : 'primary'} song={item} />
                <SongArtist numberOfLines={1} variant="subheadline" tone="secondary" song={item} />
              </View>
              {pending && !selected ? <ActivityIndicator color={t.palette.accent} /> : playing && (
                <SymbolView name={{ ios: 'waveform', android: 'equalizer', web: 'equalizer' }} size={18} tintColor={t.palette.accent} />
              )}
            </View>
          </>}</PinContextMenu>
          {downloads.status([item]) === 'downloading' && <DownloadProgress progress={downloads.progress([item])} color={t.palette.accent} trackColor={t.palette.separator} size={15} />}
          {downloads.status([item]) === 'downloaded' && <SymbolView name={{ ios: 'arrow.down.circle.fill', android: 'download_done', web: 'download_done' }} size={15} tintColor={t.palette.textSecondary} />}
          <TrackMenu tintColor={t.palette.textSecondary} menuColorScheme={scheme === 'dark' ? 'dark' : 'light'} groups={[[pinToggleAction(pinStore, songPin(item)), ...sourceActions(item), { label: item.starred ? 'Unfavorite' : 'Favorite', icon: item.starred ? 'star.fill' : 'star', onPress: () => player.toggleFavorite(item) }, ...(downloads.available ? [downloads.action([item])] : []), { label: _(msg`Share Song`), icon: 'square.and.arrow.up', onPress: () => share.open('track', item.artist || '', item.title) }]]} />
          <View pointerEvents="none" style={[styles.separator, { backgroundColor: t.palette.separator }]} />
          </View>
        );
      }}
    /></TabScroll>
    {share.dialog}
  </>;
}

const styles = StyleSheet.create({
  list: { paddingBottom: Platform.OS === 'web' ? 156 : 12 },
  status: { gap: 12, paddingBottom: 16 },
  song: { minHeight: 58, paddingVertical: tokens.space.xs },
  details: { minWidth: 0 },
  favoriteIndicator: { width: tokens.space.md },
  separator: { position: 'absolute', left: 80, right: tokens.space.xl, bottom: 0, height: StyleSheet.hairlineWidth },
});
