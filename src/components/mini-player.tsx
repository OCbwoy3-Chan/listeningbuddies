import { SongTitle } from '@/components/song-title';
import { TealArtwork } from '@/teal/artwork';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useState } from 'react';
import { ChoiceSheet } from './choice-sheet';
import { useTrackActions } from './track-actions';
import { pinHref } from './library/pin-actions';
import { songPin } from '@/music/library-pins';
import { Image } from 'expo-image';
import { Link, router, useRootNavigationState } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { atoms as a, tokens, useTheme } from '@/alf';
import { playerMessages } from '@/i18n/messages';
import { usePlayer } from '@/music/player-provider';
import { SongArtwork } from './song-artwork';
import { AppText } from './ui';
import { TrackSwipeArea } from './track-swipe-area';
import { MediaMenuPreview } from './library/media-menu-preview';

export default function MiniPlayer({ compact = false }: { compact?: boolean }) {
  useRootNavigationState();
  const t = useTheme();
  const { _ } = useLingui();
  const { song, busy, available, canSkipNext, canSkipPreviousTrack, toggle, skipNext, skipPreviousTrack, listeningAlong, listenAlongError, listenAlongRetryable, retryListeningAlong, stopListeningAlong } = usePlayer();
  const [menuOpen, setMenuOpen] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const actions = useTrackActions(song);
  const disabled = !available || !song || busy;
  const playDisabled = !available || !song;
  const friendName = listeningAlong?.displayName || listeningAlong?.handle;
  const waiting = !!listeningAlong && (!song || !!listenAlongError);
  const friendItem = listeningAlong?.status.item;
  const followLabel = friendName ? _(msg`Listening with ${friendName}`) : undefined;
  const nextDisabled = disabled || !canSkipNext;

  // Link.Trigger merges static styles through its Slot. A Pressable style callback
  // can lose the row layout when the native context menu is attached.
  const trackTrigger = (
        <Pressable accessibilityRole="button" accessibilityLabel={waiting ? followLabel : song ? `${_(msg`Open player`)}, ${song.title}${song.artist ? `, ${song.artist}` : ''}` : _(msg`Open player`)}
          accessibilityActions={disabled ? [] : [
            ...(canSkipPreviousTrack ? [{ name: 'previous', label: _(msg`Previous song`) }] : []),
            ...(canSkipNext ? [{ name: 'next', label: _(msg`Next song`) }] : []),
          ]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (disabled) return;
            if (nativeEvent.actionName === 'next' && canSkipNext) skipNext();
            if (nativeEvent.actionName === 'previous' && canSkipPreviousTrack) skipPreviousTrack();
          }}
          onPress={waiting || Platform.OS !== 'ios' || !song ? () => router.navigate('/player') : undefined}
          onLongPress={Platform.OS !== 'ios' && song ? () => setMenuOpen(true) : undefined}
          style={styles.trackTrigger}>
          <View style={a.flex_shrink_0}>
            {!song && friendItem ? <TealArtwork track={friendItem.trackName} artist={friendItem.artists[0]?.artistName} release={friendItem.releaseName} releaseMbId={friendItem.releaseMbId} size={tokens.space._4xl} radius={tokens.space.xs} /> : <SongArtwork song={song ?? undefined} coverArt={song?.coverArt} size={tokens.space._4xl} radius={tokens.space.xs} />}
            {!!listeningAlong?.avatar && <Image source={{ uri: listeningAlong.avatar }} style={[a.rounded_full, { position: 'absolute', width: 20, height: 20, right: -3, bottom: -3 }]} accessibilityElementsHidden />}
          </View>
          <TrackSwipeArea style={styles.trackArea} clip>
            <View style={[a.flex_1, a.justify_center]}>
              <SongTitle numberOfLines={1} variant="subheadline" style={a.font_semibold} song={waiting ? undefined : song} fallback={waiting ? friendItem?.trackName || followLabel : _(playerMessages.notPlaying)} />
              {waiting
                ? <AppText numberOfLines={1} variant="caption" tone="secondary">{listenAlongError || _(msg`Waiting for music`)}</AppText>
                : (followLabel || song?.artist) && <AppText numberOfLines={1} variant="caption" tone="secondary">{followLabel || song?.artist}</AppText>}
            </View>
          </TrackSwipeArea>
        </Pressable>
  );
  const { quickActions, libraryActions, destinations, informationActions, downloadActions, previewItem: item } = actions;

  return (
    <>
    <GestureHandlerRootView style={[a.w_full, a.h_full, a.flex_row, a.items_center, compact ? a.pl_md : a.pl_lg, a.pr_sm]}>
      <View style={styles.trackArea}>
        {Platform.OS === 'ios' && item && !waiting ? <Link key={item.id} href={pinHref(item)} asChild onPress={event => {
          event.preventDefault();
          router.navigate('/player');
        }}>
          <Link.Trigger>{trackTrigger}</Link.Trigger>
          <Link.Preview style={{ width: Math.min(width - 40, 340), height: Math.max(124, 92 * fontScale) }}>
            <MediaMenuPreview item={item} />
          </Link.Preview>
          <Link.Menu>
            <Link.Menu inline elementSize="medium">
              {quickActions.map(action => <Link.MenuAction key={action.label} icon={action.icon} disabled={action.disabled} onPress={action.onPress}>{action.label}</Link.MenuAction>)}
            </Link.Menu>
            <Link.Menu inline>
              {libraryActions.map(action => <Link.MenuAction key={action.label} icon={action.icon} subtitle={action.subtitle} disabled={action.disabled} onPress={action.onPress}>{action.label}</Link.MenuAction>)}
            </Link.Menu>
            <Link.Menu inline>
            {!!destinations.length && <Link.Menu title={_(msg`Go to`)} icon="arrow.up.right">
              {destinations.map(action => <Link.MenuAction key={action.label} icon={action.icon} subtitle={action.subtitle} onPress={action.onPress}>{action.label}</Link.MenuAction>)}
            </Link.Menu>}
            {informationActions.map(action => <Link.MenuAction key={action.label} icon={action.icon} disabled={action.disabled} onPress={action.onPress}>{action.label}</Link.MenuAction>)}
            </Link.Menu>
            {!!downloadActions.length && <Link.Menu inline>
              {downloadActions.map(action => <Link.MenuAction key={action.label} icon={action.icon} disabled={action.disabled} onPress={action.onPress}>{action.label}</Link.MenuAction>)}
            </Link.Menu>}
          </Link.Menu>
        </Link> : trackTrigger}
      </View>
      {listeningAlong ? <>
        {listenAlongRetryable && <Pressable accessibilityRole="button" accessibilityLabel={_(msg`Retry`)} onPress={retryListeningAlong}
          style={({ pressed }) => [styles.control, { opacity: pressed ? 0.4 : 1 }]}>
          <SymbolView name={{ ios: 'arrow.clockwise' }} size={22} tintColor={t.palette.accent} />
        </Pressable>}
        <Pressable accessibilityRole="button" accessibilityLabel={_(msg`Stop listening along`)} onPress={stopListeningAlong}
          style={({ pressed }) => [styles.control, { opacity: pressed ? 0.4 : 1 }]}>
          <SymbolView name={{ ios: 'xmark.circle.fill' }} size={22} tintColor={t.palette.textSecondary} />
        </Pressable>
      </> : <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={song?.isPlaying ? _(msg`Pause`) : _(msg`Play`)}
        accessibilityState={{ disabled: playDisabled }}
        disabled={playDisabled}
        onPress={toggle}
        style={({ pressed }) => [styles.control, { opacity: playDisabled || pressed ? 0.4 : 1 }]}
      >
        <SymbolView
          name={song?.isPlaying ? { ios: 'pause.fill', android: 'pause', web: 'pause' } : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
          size={22}
          tintColor={t.palette.text}
        />
      </Pressable>
      {!compact && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={_(msg`Next song`)}
          accessibilityState={{ disabled: nextDisabled }}
          disabled={nextDisabled}
          onPress={skipNext}
          style={({ pressed }) => [styles.control, { opacity: nextDisabled || pressed ? 0.4 : 1 }]}
        >
          <SymbolView name={{ ios: 'forward.fill', android: 'skip_next', web: 'skip_next' }} size={24} tintColor={t.palette.text} />
        </Pressable>
      )}
      </>}
    </GestureHandlerRootView>
    <ChoiceSheet visible={Platform.OS !== 'ios' && menuOpen && !!song} title={_(msg`Song options`)} onClose={() => setMenuOpen(false)} actions={actions.groups.flat()}>
      {song && <Pressable accessibilityRole="button" onPress={() => { setMenuOpen(false); router.push(pinHref(songPin(song))); }} style={[styles.song, { padding: 8, marginBottom: 8 }]}>
        <SongArtwork song={song} coverArt={song.coverArt} size={80} />
        <View style={a.flex_1}>
          <SongTitle variant="headline" song={song} />
          <AppText tone="secondary">{song.artist}</AppText>
          {!!song.album && <AppText tone="secondary">{song.album}</AppText>}
        </View>
        <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={t.palette.textSecondary} size={20} />
      </Pressable>}
    </ChoiceSheet>
    {actions.dialogs}
    </>
  );
}

const styles = StyleSheet.create({
  trackArea: { ...a.flex_1, ...a.justify_center, minWidth: 0, height: 44 },
  trackTrigger: { ...a.w_full, ...a.h_full, ...a.flex_row, ...a.items_center, ...a.gap_sm },
  song: { ...a.w_full, ...a.flex_row, ...a.items_center, ...a.gap_sm, minHeight: 44 },
  control: { ...a.items_center, ...a.justify_center, ...a.flex_shrink_0, width: 44, height: 44 },
});
