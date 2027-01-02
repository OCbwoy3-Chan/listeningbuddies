import { SongTitle } from '@/components/song-title';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { openDetail, profileHref } from '@/navigation/routes';
import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { VideoAirPlayButton } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { FadeInDown, FadeOutDown, LinearTransition, withDelay, withSequence, withSpring, useReducedMotion, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { atoms as a, tokens, typography, useTheme } from '@/alf';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { PlayerAmbientBackground } from '@/components/player-ambient-background';
import { PlayerArtwork } from '@/components/player-artwork';
import { PlayerDismissGesture } from '@/components/player-dismiss-gesture';
import { PlayerDismissHandle } from '@/components/player-dismiss-handle';
import { IOSProgressSlider } from '@/components/ios-progress-slider';
import { PlayerSlider } from '@/components/player-slider';
import { SongArtwork } from '@/components/song-artwork';
import { TrackSwipeArea } from '@/components/track-swipe-area';
import { AppText } from '@/components/ui';
import { playerMessages } from '@/i18n/messages';
import { usePlaybackTimeline, usePlaybackVolume, usePlayer } from '@/music/player-provider';
import { SystemVolumeSlider } from '@/music/system-volume';
import { useSongs } from '@/music/use-songs';
import { useConnection } from '@/music/connection-provider';
import { getSongLyrics, type LyricLine, type NavidromeSong } from '@/music/navidrome';
import { useTrackActions } from '@/components/track-actions';

const foreground = '#FFFFFF';
const muted = '#BCBAC5';
const accent = '#C3A6FF';

function formatTime(seconds: number) {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function displayTrack(player: ReturnType<typeof usePlayer>): NavidromeSong | undefined {
  if (player.song) return player.song;
  const friend = player.listeningAlong;
  if (!friend) return;
  const item = friend.status.item;
  return { id: friend.did + ':' + friend.status.time, title: item.trackName, artist: item.artists.map(artist => artist.artistName).join(', '),
    album: item.releaseName, releaseMbId: item.releaseMbId, recordingMbId: item.recordingMbId, isrc: item.isrc, duration: item.duration };
}

export default function PlayerScreen() {
  const { _ } = useLingui();
  const player = usePlayer();
  const name = player.listeningAlong?.displayName || player.listeningAlong?.handle;
  const [panel, setPanel] = useState<'artwork' | 'queue' | 'lyrics'>('artwork');
  const [reordering, setReordering] = useState(false);
  const showQueue = panel === 'queue';
  const ios = Platform.OS === 'ios';
  const { palette } = useTheme();
  const showLyrics = panel === 'lyrics';
  const { connection } = useConnection();
  const lyrics = useQuery({
    queryKey: ['navidrome', connection?.salt, 'lyrics', player.song?.id],
    queryFn: ({ signal }) => getSongLyrics(connection!, player.song!.id, signal),
    enabled: !!connection && !!player.song, staleTime: 300_000, retry: false,
  });
  const hasLyrics = !!lyrics.data?.length;
  const activeLyrics = showLyrics && hasLyrics;
  const showPanel = showQueue || activeLyrics;
  const dismissing = useRef(false);
  const focused = useIsFocused();
  const dimensions = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const [artworkHeight, setArtworkHeight] = useState<number | null>(null);
  const [bottomHeight, setBottomHeight] = useState(0);
  // Use the bounded area below the dismissal handle, including on native Yoga.
  const width = viewport?.width ?? (Platform.OS === 'web' ? 390 : dimensions.width);
  const viewportHeight = viewport?.height ?? Math.max(0, (Platform.OS === 'web' ? 844 : dimensions.height) - insets.top - insets.bottom - 44);
  const horizontalPadding = ios ? Math.min(tokens.space._5xl, Math.max(tokens.space.xl, Math.round(width * 0.081))) : Math.min(40, Math.round(width * 0.082));
  const minimumBodyHeight = bottomHeight > 0 ? bottomHeight + (ios ? 196 : 128) + 16 + 10 + 12 : 0;
  const artworkOverflows = (ios || !showPanel) && minimumBodyHeight > viewportHeight;
  const bodyHeight = artworkOverflows && !showPanel ? minimumBodyHeight : viewportHeight;
  const availableArtworkHeight = Math.max(1, (artworkHeight ?? bodyHeight - 340) - 16);
  const artworkSize = Math.min(Math.max(1, width - horizontalPadding * 2), ios ? 416 : 440, availableArtworkHeight);

  const close = useCallback(() => {
    if (!focused || dismissing.current) return;
    dismissing.current = true;
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/(home)');
  }, [focused]);

  const body = (
    <View style={[styles.body, ios && [a.gap_0, dimensions.height >= 800 ? a.pb_2xl : a.pb_sm], artworkOverflows ? { height: bodyHeight } : styles.boundedBody ]}>
      {ios ? (
        <IOSPlayerStage onReorderChange={setReordering} panel={showPanel ? panel : 'artwork'} onClose={() => setPanel('artwork')}
          lines={lyrics.data ?? []} />
      ) : showPanel ? (
        <View style={styles.queuePanel}>
          <TrackDetails key={player.song?.id} compact />
          {showQueue ? <PlayerQueue /> : <LyricsPanel lines={lyrics.data ?? []} />}
        </View>
      ) : (
        <View style={styles.artworkArea} onLayout={({ nativeEvent }) => setArtworkHeight(nativeEvent.layout.height)}>
          <PlayerArtwork song={displayTrack(player)} coverArt={player.song?.coverArt} size={artworkSize} playing={!!player.song?.isPlaying} />
        </View>
      )}
      <ControlTray hidden={showQueue && reordering} onMeasure={height => {
        if (!showPanel) setBottomHeight(height);
      }}>
        {!ios && !showPanel && <TrackDetails key={player.song?.id} />}
        <PlaybackControls />
        <View style={[styles.footer, ios && a.pt_xs]}>
          <PlayerButton footer={ios} label={_(msg`Lyrics`)} selected={activeLyrics} size={ios ? 24 : 21}
            icon={{ ios: 'quote.bubble', android: 'lyrics', web: 'lyrics' }}
            color={activeLyrics ? accent : muted} disabled={!hasLyrics} onPress={() => setPanel(activeLyrics ? 'artwork' : 'lyrics')} />
          {Platform.OS === 'ios' && (
            <View style={styles.footerItem}>
              <View style={styles.routeButton}>
                <VideoAirPlayButton tint={muted} activeTint={accent} prioritizeVideoDevices={false}
                  accessibilityLabel={_(msg`AirPlay`)} style={styles.airPlay} />
              </View>
            </View>
          )}
          <View style={styles.footerItem}>
            <PlayerButton footer={ios} label={_(msg`Up next`)} selected={showQueue} size={ios ? 25 : 22}
              icon={{ ios: 'list.bullet', android: 'queue_music', web: 'queue_music' }}
              color={showQueue ? accent : muted} onPress={() => setPanel(showQueue ? 'artwork' : 'queue')} />
          </View>
        </View>
      </ControlTray>
    </View>
  );

  return (
    <GestureHandlerRootView style={styles.root}>
      <PlayerDismissGesture focused={focused} onDismiss={close} headerOnly={showPanel || artworkOverflows} headerHeight={insets.top + 44}>
        <SafeAreaView style={[styles.screen, ios && { backgroundColor: palette.playerBackground }]}>
          <StatusBar style="light" />
          <PlayerAmbientBackground coverArt={player.song?.coverArt} />
          <View style={styles.header}>
            <PlayerDismissHandle compact={ios} onDismiss={close} />
          </View>
          {player.listeningAlong && name && (
            <View style={[a.flex_row, a.align_center, a.justify_between, a.px_lg, a.py_xs]}>
              <Pressable accessibilityRole="link" onPress={() => openDetail(profileHref(player.listeningAlong!.did))} style={[a.flex_row, a.items_center, a.gap_sm, a.flex_1, { minHeight: 44 }]}>
                {!!player.listeningAlong.avatar && <Image source={{ uri: player.listeningAlong.avatar }} style={[a.rounded_full, { width: 32, height: 32 }]} accessibilityElementsHidden />}
                <View style={a.flex_1}>
                  <AppText numberOfLines={1} style={{ color: palette.playerForeground }}>{_(msg`Listening with ${name}`)}</AppText>
                {!!player.listenAlongError && <AppText variant="caption" style={{ color: palette.playerSecondary }}>{player.listenAlongError}</AppText>}
                </View>
              </Pressable>
              {player.listenAlongRetryable && <Pressable accessibilityRole="button" onPress={player.retryListeningAlong} style={[a.px_md, a.py_md]}>
                <AppText variant="headline" style={{ color: palette.playerAccent }}>{_(msg`Retry`)}</AppText>
              </Pressable>}
            </View>
          )}
          <View style={[styles.viewport, { paddingHorizontal: horizontalPadding }]} onLayout={({ nativeEvent }) => {
            const { width, height } = nativeEvent.layout;
            if (width > 0 && height > 0) setViewport((previous) => previous?.width === width && previous.height === height ? previous : { width, height });
          }}>
            {artworkOverflows ? (
              <ScrollView scrollEnabled={!showPanel} style={styles.viewport} showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
                {body}
              </ScrollView>
            ) : body}
          </View>
        </SafeAreaView>
      </PlayerDismissGesture>
    </GestureHandlerRootView>
  );
}

function TrackDetails({ compact = false, condensed = false }: { compact?: boolean; condensed?: boolean }) {
  const { _ } = useLingui();
  const player = usePlayer();
  const favorite = !!player.song?.starred;
  const actions = useTrackActions(player.song);

  return (
    <View style={[styles.details, compact && styles.compactDetails, Platform.OS === 'ios' && [a.gap_xs, a.py_xs], condensed && [a.py_0, { marginRight: -tokens.space.xs }]]}>
      {compact && <SongArtwork song={displayTrack(player)} coverArt={player.song?.coverArt} size={Platform.OS === 'ios' ? 56 : 64} radius={Platform.OS === 'ios' ? tokens.borderRadius.sm : 12} />}
      <TrackSwipeArea style={styles.metadata} clip>
        <TrackMetadata compact={compact || condensed} artistMenu={(compact || condensed) && Platform.OS === 'ios' ? undefined : actions.artistMenu} />
      </TrackSwipeArea>
      <PlayerButton label={favorite ? _(msg`Remove from favorites`) : _(msg`Add to favorites`)}
        icon={favorite ? { ios: 'star.fill', android: 'star', web: 'star' } : { ios: 'star', android: 'star_border', web: 'star_border' }}
        size={condensed ? 25 : 23} color={favorite && !condensed ? accent : foreground} selected={favorite} plain={condensed} disabled={!player.song || player.favoriteBusy}
        busy={player.favoriteBusy} onPress={() => player.toggleFavorite()} />
      {actions.menu}
      {actions.dialogs}
    </View>
  );
}

function TrackMetadata({ compact = false, artistMenu }: { compact?: boolean; artistMenu?: ReactNode }) {
  const { _ } = useLingui();
  const player = usePlayer();
  const song = displayTrack(player);
  const { palette } = useTheme();
  return (
    <View style={styles.metadataText}>
      <SongTitle accessibilityRole="header" numberOfLines={compact && Platform.OS !== 'ios' ? 2 : 1} style={[styles.songTitle, compact && styles.compactTitle, Platform.OS === 'ios' && (compact ? [typography.headline, a.font_bold] : a.font_bold)]} song={song} fallback={_(playerMessages.notPlaying)} />
      {(player.song ? artistMenu : undefined) ?? (!!song?.artist && <AppText numberOfLines={compact && Platform.OS === 'ios' ? 1 : 2} variant={compact && Platform.OS === 'ios' ? 'subheadline' : 'body'} style={Platform.OS === 'ios' ? [!compact && styles.artist, { color: palette.playerForeground }] : styles.artist}>{song.artist}</AppText>)}
    </View>
  );
}

const panelEnter = FadeInDown.delay(100).duration(300).reduceMotion(ReduceMotion.System);
const panelExit = FadeOutDown.duration(150).reduceMotion(ReduceMotion.System);
const rowTransition = LinearTransition.duration(220).reduceMotion(ReduceMotion.System);
const queueRowHeight = 56;

// A single cover and metadata row travel between the artwork and list layouts.
function IOSPlayerStage({ panel, onClose, lines, onReorderChange }: {
  onReorderChange: (active: boolean) => void;
  panel: 'artwork' | 'lyrics' | 'queue';
  onClose: () => void;
  lines: LyricLine[];
}) {
  const { _ } = useLingui();
  const player = usePlayer();
  const song = displayTrack(player);
  const { palette } = useTheme();
  const compact = panel !== 'artwork';
  const reduced = useReducedMotion();
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [detailsHeight, setDetailsHeight] = useState(60);
  const progress = useSharedValue(0);
  const playing = !!player.song?.isPlaying;
  const scale = useSharedValue(playing ? 1 : 0.73);
  const thumb = 72;
  const header = Math.max(thumb, detailsHeight);
  const space = Math.max(0, area.height - detailsHeight);
  const size = Math.max(1, Math.min(area.width, space - tokens.space.lg));
  const top = (space - size) / 2;
  const left = (area.width - size) / 2;
  useEffect(() => {
    progress.set(withSpring(compact ? 1 : 0, { duration: 540, dampingRatio: 0.94, overshootClamping: true }));
  }, [compact, progress]);
  useEffect(() => {
    scale.set(withSpring(playing ? 1 : 0.73, { duration: 570, dampingRatio: 0.78 }));
  }, [playing, scale]);
  const coverMotion = useAnimatedStyle(() => {
    const t = progress.get();
    return {
      transform: [
        { translateX: t * (thumb - area.width) / 2 },
        { translateY: t * (header - space) / 2 },
        { scale: (1 - t) * scale.get() + t * thumb / size },
      ],
    };
  });
  const coverCorners = useAnimatedStyle(() => {
    const t = progress.get();
    const renderedScale = (1 - t) * scale.get() + t * thumb / size;
    const radius = (1 - t) * tokens.borderRadius.md + t * tokens.borderRadius.sm;
    return { borderRadius: radius / Math.max(renderedScale, 0.01), overflow: 'hidden' };
  });
  const detailsMotion = useAnimatedStyle(() => ({
    transform: [{ translateY: progress.get() * ((header - detailsHeight) / 2 - space) }],
    paddingLeft: progress.get() * (thumb + tokens.space.md),
  }));
  return (
    <View style={[a.flex_1, a.relative, iosStyles.queue]} onLayout={({ nativeEvent: { layout } }) => {
      setArea(old => old.width === layout.width && old.height === layout.height
        ? old : { width: layout.width, height: layout.height });
    }}>
      {area.width > 0 && (
        <Animated.View pointerEvents="none" style={[a.absolute, a.rounded_md, {
          top, left, shadowColor: palette.playerBackground, shadowRadius: tokens.space.lg,
          shadowOffset: { width: 0, height: tokens.space.sm }, shadowOpacity: 0.34,
        }, coverMotion]}>
          <Animated.View style={coverCorners}>
            <SongArtwork song={song ?? undefined} coverArt={song?.coverArt} size={size} radius={0} animated />
          </Animated.View>
        </Animated.View>
      )}
      <Animated.View style={[a.absolute, a.w_full, { top: space, opacity: area.width ? 1 : 0 }, detailsMotion]}
        onLayout={event => setDetailsHeight(event.nativeEvent.layout.height)}>
        <TrackDetails condensed={compact} />
      </Animated.View>
      {compact && <>
        <Pressable accessibilityRole="button" accessibilityLabel={_(msg`Now playing`)} onPress={onClose}
          style={[a.absolute, { width: thumb, height: header }]} />
        <Animated.View entering={reduced ? undefined : panelEnter} exiting={reduced ? undefined : panelExit}
          style={[StyleSheet.absoluteFill, { top: header + (panel === 'queue' ? tokens.space.md : tokens.space.xs) }]}>
          {panel === 'queue' ? <IOSPlayerQueue onReorderChange={onReorderChange} /> : <LyricsPanel lines={lines} />}
        </Animated.View>
      </>}
    </View>
  );
}

function ControlTray({ children, onMeasure, hidden }: {
  hidden: boolean;
  children: ReactNode;
  onMeasure: (height: number) => void;
}) {
  const height = useSharedValue(0);
  const collapsed = useSharedValue(0);
  useEffect(() => {
    collapsed.set(withTiming(hidden ? 1 : 0, { duration: 230, reduceMotion: ReduceMotion.System }));
  }, [collapsed, hidden]);
  const motion = useAnimatedStyle(() => ({
    marginBottom: -height.get() * collapsed.get(),
    opacity: 1 - collapsed.get(),
  }));
  return (
    <Animated.View pointerEvents={hidden ? 'none' : 'auto'} accessibilityElementsHidden={hidden}
      style={[styles.bottom, motion]} onLayout={event => {
        height.set(event.nativeEvent.layout.height);
        onMeasure(event.nativeEvent.layout.height);
      }}>
      {children}
    </Animated.View>
  );
}

function IOSPlayerQueue({ onReorderChange }: { onReorderChange: (active: boolean) => void }) {
  useEffect(() => () => onReorderChange(false), [onReorderChange]);
  const { _ } = useLingui();
  const player = usePlayer();
  const { palette } = useTheme();
  const { query } = useSongs();
  const [limit, setLimit] = useState(20);
  const [dragging, setDragging] = useState(false);
  const scrollGesture = useMemo(() => Gesture.Native(), []);
  const listHeight = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const activeIndex = useSharedValue(-1);
  const destination = useSharedValue(-1);
  const translation = useSharedValue(0);
  const upcoming = player.upcoming.slice(0, limit);
  const reorderableCount = Math.min(upcoming.length, player.reorderableUpcomingCount);
  const sourceName = player.sourcePlaylist?.name;
  const repeatLabel = player.repeat === 'one' ? _(msg`Repeat song`) : player.repeat === 'all' ? _(msg`Repeat queue`) : _(msg`Repeat off`);
  const loadMore = () => {
    setLimit(count => count + 20);
    if (limit >= player.upcoming.length && player.canLoadMore) void query.fetchNextPage();
  };
  return (
    <View style={[a.flex_1, iosStyles.queue]}>
      <View style={[a.flex_row, a.items_center, a.gap_md, a.justify_center]}>
          <PlayerButton mode label={_(msg`Shuffle`)} icon={{ ios: 'shuffle' }} size={23}
            selected={player.shuffle} disabled={!!player.listeningAlong || !player.song || player.busy} onPress={player.toggleShuffle} />
          <PlayerButton mode label={repeatLabel} icon={{ ios: player.repeat === 'one' ? 'repeat.1' : 'repeat' }} size={23}
            selected={player.repeat !== 'off'} disabled={!!player.listeningAlong || !player.song || player.busy} onPress={player.cycleRepeat} />
          <PlayerButton mode label={_(msg`Autoplay similar songs`)} icon={{ ios: 'infinity' }} size={23}
            selected={player.autoplay} disabled={!!player.listeningAlong || !player.song} onPress={player.toggleAutoplay} />
      </View>
      <View style={[a.mt_sm, a.mb_sm]}>
        <AppText accessibilityRole="header" variant="headline" style={[a.font_bold, { color: palette.playerForeground }]}>{_(msg`Continue Playing`)}</AppText>
        <AppText numberOfLines={1} variant="subheadline" style={{ color: palette.playerMetadata }}>{sourceName ? _(msg`From ${sourceName}`) : _(msg`From your library`)}</AppText>
      </View>
      <GestureDetector gesture={scrollGesture}>
      <ScrollView onLayout={event => listHeight.set(event.nativeEvent.layout.height)} style={[a.flex_1, iosStyles.queue]} alwaysBounceVertical scrollEnabled={!dragging} showsVerticalScrollIndicator={false} scrollEventThrottle={16}
        onScroll={event => {
          const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
          scrollY.set(contentOffset.y);
          if (!dragging && contentOffset.y + layoutMeasurement.height >= contentSize.height - queueRowHeight * 3 &&
              !query.isFetchingNextPage && (limit < player.upcoming.length || player.canLoadMore)) loadMore();
        }}>
        {!upcoming.length && (!player.song || !player.canLoadMore) && <AppText tone="secondary" style={{ color: muted }}>{_(msg`No upcoming songs`)}</AppText>}
        {upcoming.map((song, index) => <IOSQueueRow key={song.queueKey ?? song.id} song={song} index={index} count={reorderableCount} activeIndex={activeIndex}
          listHeight={listHeight} scrollY={scrollY} last={index === upcoming.length - 1} destination={destination} translation={translation} scrollGesture={scrollGesture} onDrag={active => { setDragging(active); onReorderChange(active); }} onReorder={player.reorderUpcoming}
          disabled={!player.available || player.busy} onPlay={() => player.playSong(song.queueKey ?? song.id)} />)}
        {!!player.song && (upcoming.length < player.upcoming.length || player.canLoadMore) && (
          <Pressable accessibilityRole="button" disabled={query.isFetchingNextPage} onPress={loadMore} style={styles.loadMore}>
            {query.isFetchingNextPage ? <ActivityIndicator color={accent} /> : <AppText style={{ color: accent }}>{_(msg`Load more songs`)}</AppText>}
          </Pressable>
        )}
      </ScrollView>
      </GestureDetector>
    </View>
  );
}

function IOSQueueRow({ listHeight, scrollY, last, song, index, count, activeIndex, destination, translation, scrollGesture, onDrag, onReorder, disabled, onPlay }: {
  song: NavidromeSong;
  index: number;
  count: number;
  listHeight: SharedValue<number>;
  scrollY: SharedValue<number>;
  last: boolean;
  activeIndex: SharedValue<number>;
  destination: SharedValue<number>;
  translation: SharedValue<number>;
  scrollGesture: ReturnType<typeof Gesture.Native>;
  onDrag: (active: boolean) => void;
  onReorder: (id: string, offset: number) => void;
  disabled: boolean;
  onPlay: () => void;
}) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const reorderable = index < count;
  const gesture = Gesture.Pan().enabled(reorderable && !disabled).maxPointers(1).minDistance(3).blocksExternalGesture(scrollGesture)
    .onStart(() => {
      activeIndex.set(index);
      destination.set(index);
      translation.set(0);
      scheduleOnRN(onDrag, true);
    })
    .onUpdate(event => {
      const shift = Math.max(-index * queueRowHeight, Math.min((count - 1 - index) * queueRowHeight, event.translationY));
      translation.set(shift);
      destination.set(index + Math.round(shift / queueRowHeight));
    })
    .onEnd((_, success) => {
      const offset = destination.get() - index;
      if (success && offset) scheduleOnRN(onReorder, song.queueKey ?? song.id, offset);
    })
    .onFinalize(() => {
      if (activeIndex.get() !== index) return;
      activeIndex.set(-1);
      destination.set(-1);
      translation.set(0);
      scheduleOnRN(onDrag, false);
    });
  const dragStyle = useAnimatedStyle(() => {
    const from = activeIndex.get();
    const to = destination.get();
    if (from === index) return { transform: [{ translateY: translation.get() }], opacity: 1, zIndex: 2 };
    const shift = from < index && index <= to ? -queueRowHeight : to <= index && index < from ? queueRowHeight : 0;
    const remaining = listHeight.get() + scrollY.get() - (index + 1) * queueRowHeight;
    const opacity = last || from >= 0 || listHeight.get() < queueRowHeight * 2
      ? 1 : Math.max(0.18, Math.min(1, 0.46 + remaining / queueRowHeight));
    return { opacity, transform: [{ translateY: withTiming(from < 0 ? 0 : shift, { duration: 130, reduceMotion: ReduceMotion.System }) }], zIndex: 0 };
  });
  return (
    <Animated.View layout={rowTransition} style={[a.flex_row, a.items_center, a.gap_xs, a.bg_transparent, iosStyles.row, dragStyle]}>
      <Pressable disabled={disabled} accessibilityRole="button" onPress={onPlay} style={[a.flex_1, a.flex_row, a.items_center, a.gap_md]}>
        <SongArtwork song={song} coverArt={song.coverArt} size={48} radius={tokens.borderRadius.xs} />
        <View style={[a.flex_1, a.gap_0]}>
          <SongTitle variant="body" numberOfLines={1} style={[a.font_medium, { color: palette.playerForeground }]} song={song} />
          {!!song.artist && <AppText variant="subheadline" numberOfLines={1} style={{ color: palette.playerMetadata }}>{song.artist}</AppText>}
        </View>
      </Pressable>
      {reorderable && <GestureDetector gesture={gesture}>
        <View accessible accessibilityRole="adjustable" accessibilityLabel={_(msg`Reorder ${song.title}`)} accessibilityState={{ disabled }}
          accessibilityActions={[{ name: 'increment', label: _(msg`Move down`) }, { name: 'decrement', label: _(msg`Move up`) }]}
          onAccessibilityAction={event => { if (!disabled) onReorder(song.queueKey ?? song.id, event.nativeEvent.actionName === 'increment' ? 1 : -1); }}
          style={[styles.button, a.pl_lg]}>
          <SymbolView name={{ ios: 'line.3.horizontal' }} size={24} tintColor={palette.playerHandle} />
        </View>
      </GestureDetector>}
    </Animated.View>
  );
}

function PlayerQueue() {
  const { _ } = useLingui();
  const player = usePlayer();
  const { query } = useSongs();
  const [limit, setLimit] = useState(20);
  const upcoming = player.upcoming.slice(0, limit);
  const repeatLabel = player.repeat === 'one' ? _(msg`Repeat song`) : player.repeat === 'all' ? _(msg`Repeat queue`) : _(msg`Repeat off`);

  function loadMore() {
    setLimit((count) => count + 20);
    if (limit >= player.upcoming.length && player.canLoadMore) void query.fetchNextPage();
  }

  return (
    <View style={styles.queue}>
      <View style={styles.queueModes}>
        <QueueModeButton label={_(msg`Shuffle`)} icon={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
          selected={player.shuffle} disabled={!player.song || player.busy} onPress={player.toggleShuffle} />
        <QueueModeButton label={repeatLabel}
          icon={player.repeat === 'one' ? { ios: 'repeat.1', android: 'repeat_one', web: 'repeat_one' } : { ios: 'repeat', android: 'repeat', web: 'repeat' }}
          selected={player.repeat !== 'off'} disabled={!player.song || player.busy} onPress={player.cycleRepeat} />
      </View>
      <AppText accessibilityRole="header" variant="title" style={styles.queueTitle}>{_(msg`Up next`)}</AppText>
      <ScrollView style={styles.queueList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {!upcoming.length && (!player.song || !player.canLoadMore) && <AppText style={styles.queueSubtitle}>{_(msg`No upcoming songs`)}</AppText>}
        {upcoming.map((song) => (
          <Pressable key={song.id} accessibilityRole="button" disabled={!player.available || player.busy}
            onPress={() => player.playSong(song.queueKey ?? song.id)} style={({ pressed }) => [styles.queueRow, pressed && styles.pressed]}>
            <SongArtwork song={song} coverArt={song.coverArt} size={48} radius={8} />
            <View style={styles.metadata}>
              <SongTitle numberOfLines={1} variant="headline" style={{ color: foreground }} song={song} />
              {!!song.artist && <AppText numberOfLines={1} variant="subheadline" style={styles.queueSubtitle}>{song.artist}</AppText>}
            </View>
            <SymbolView name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }} size={14} tintColor={muted} />
          </Pressable>
        ))}
        {!!player.song && (upcoming.length < player.upcoming.length || player.canLoadMore) && (
          <Pressable accessibilityRole="button" disabled={query.isFetchingNextPage} onPress={loadMore}
            style={styles.loadMore}>
            {query.isFetchingNextPage ? <ActivityIndicator color={accent} /> : <AppText style={{ color: accent }}>{_(msg`Load more songs`)}</AppText>}
          </Pressable>
        )}
      </ScrollView>
    </View>
  );
}

function QueueModeButton({ label, icon, selected, disabled, onPress }: {
  label: string;
  icon: SymbolViewProps['name'];
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const color = selected ? accent : muted;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, disabled }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.queueMode, selected && styles.selectedButton, (pressed || disabled) && styles.pressed]}>
      <SymbolView name={icon} size={19} tintColor={color} />
      <AppText variant="subheadline" style={{ color, fontWeight: '600' }}>{label}</AppText>
    </Pressable>
  );
}

function PlaybackProgress({ disabled }: { disabled: boolean }) {
  const { _ } = useLingui();
  const player = usePlayer();
  const { position, duration } = usePlaybackTimeline();
  const [scrubFraction, setScrubFraction] = useState<number | null>(null);
  const total = Number.isFinite(duration) && duration > 0 ? duration : Math.max(0, player.song?.duration ?? 0);
  const ProgressSlider = Platform.OS === 'ios' ? IOSProgressSlider : PlayerSlider;
  const currentPosition = Number.isFinite(position) ? Math.max(0, Math.min(position, total)) : 0;
  const elapsed = scrubFraction === null ? currentPosition : scrubFraction * total;
  const { palette } = useTheme();

  return (
    <View>
      <ProgressSlider label={_(msg`Playback position`)}
        value={total > 0 ? currentPosition / total : 0} disabled={disabled || duration <= 0}
        onPreview={setScrubFraction} onChange={(fraction) => player.seek(fraction * duration)} />
      <View style={[a.flex_row, a.justify_between, Platform.OS === 'ios' && { marginTop: -tokens.space.sm }]}>
        <AppText variant="caption" style={[styles.time, { color: scrubFraction !== null ? palette.playerForeground : palette.playerSecondary }]}>{formatTime(elapsed)}</AppText>
        <AppText variant="caption" style={[styles.time, { color: scrubFraction !== null ? palette.playerForeground : palette.playerSecondary }]}>−{formatTime(total - elapsed)}</AppText>
      </View>
    </View>
  );
}

function PlaybackVolume({ disabled }: { disabled: boolean }) {
  const { _ } = useLingui();
  const focused = useIsFocused();
  const label = _(msg`Volume`);
  const { palette } = useTheme();
  const activity = useSharedValue(0);
  const barWidth = useSharedValue(0);
  const holding = useRef(false);
  const reduced = useReducedMotion();
  const setHeld = (held: boolean) => {
    if (Platform.OS !== 'ios' || holding.current === held) return;
    holding.current = held;
    activity.set(reduced ? Number(held) : held
      ? withTiming(1, { duration: 130 })
      : withSpring(0, { damping: 17, stiffness: 230 }));
  };
  const onActivity = (event: { nativeEvent: { phase: string } }) => {
    if (reduced || holding.current) return;
    const phase = event.nativeEvent.phase;
    const settle = withSpring(0, { damping: 17, stiffness: 230 });
    if (phase === 'end') activity.set(settle);
    else if (phase === 'begin') activity.set(withTiming(1, { duration: 130 }));
    else activity.set(withSequence(withTiming(1, { duration: 100 }), withDelay(380, settle)));
  };
  // Keep the native slider's layout stable while its two ends move outward.
  const expansion = 0.025;
  const barMotion = useAnimatedStyle(() => {
    const amount = reduced ? 0 : Math.max(0, activity.get());
    return { transform: [{ scaleY: 1 + amount * 0.65 }, { scaleX: 1 + amount * expansion }] };
  });
  const speakerStyle = (direction: number) => {
    'worklet';
    const amount = reduced ? 0 : Math.max(0, activity.get());
    const edgeTravel = barWidth.get() * expansion * amount / 2;
    return {
      transform: [{ translateX: direction * edgeTravel }, { scale: 1 + amount * 0.18 }],
      opacity: 0.78 + Math.max(0, activity.get()) * 0.22,
    };
  };
  const quietMotion = useAnimatedStyle(() => speakerStyle(-1));
  const loudMotion = useAnimatedStyle(() => speakerStyle(1));
  const speakerColor = Platform.OS === 'ios' ? palette.playerForeground : muted;
  return (
    <View style={[styles.volume, Platform.OS === 'ios' && a.overflow_visible]}>
      <Animated.View style={Platform.OS === 'ios' && [a.overflow_visible, { transformOrigin: 'right center' }, quietMotion]}>
        <SymbolView name={{ ios: 'speaker.fill', android: 'volume_mute', web: 'volume_mute' }} size={14} tintColor={speakerColor} />
      </Animated.View>
      <Animated.View style={[styles.volumeSlider, Platform.OS === 'ios' && [a.overflow_visible, barMotion]]}
        onLayout={event => barWidth.set(event.nativeEvent.layout.width)}
        onTouchStart={() => setHeld(true)}
        onTouchEnd={event => { if (!event.nativeEvent.touches.length) setHeld(false); }}
        onTouchCancel={() => setHeld(false)}>
        {SystemVolumeSlider ? (
          (Platform.OS === 'ios' || focused) ? <SystemVolumeSlider onVolumeActivity={Platform.OS === 'ios' ? onActivity : undefined} label={label} accentColor={Platform.OS === 'ios' ? palette.playerMetadata : muted} style={styles.systemVolumeSlider} /> : <View style={styles.systemVolumeSlider} />
        ) : <LocalVolumeSlider label={label} disabled={disabled} />}
      </Animated.View>
      <Animated.View style={Platform.OS === 'ios' && [a.overflow_visible, { transformOrigin: 'left center' }, loudMotion]}>
        <SymbolView name={{ ios: 'speaker.wave.3.fill', android: 'volume_up', web: 'volume_up' }} size={19} tintColor={speakerColor} />
      </Animated.View>
    </View>
  );
}

function LocalVolumeSlider({ label, disabled }: { label: string; disabled: boolean }) {
  const { volume, setVolume } = usePlaybackVolume();
  return <PlayerSlider label={label} value={volume} disabled={disabled} relative onChange={setVolume} />;
}

function PlaybackControls() {
  const { _ } = useLingui();
  const player = usePlayer();
  const disabled = !player.available || !player.song || player.busy;

  return (
    <View style={[styles.controls, Platform.OS === 'ios' && a.gap_md]}>
      <PlaybackProgress key={player.song?.id} disabled={disabled} />
      <View style={[styles.transport, Platform.OS === 'ios' && a.py_lg]}>
        <PlayerButton label={_(msg`Previous song`)} icon={{ ios: 'backward.fill', android: 'skip_previous', web: 'skip_previous' }}
          size={Platform.OS === 'ios' ? 34 : 37} disabled={disabled || !player.canSkipPrevious} onPress={player.skipPrevious} />
        <PlayerButton label={player.listeningAlong ? _(msg`Stop listening along`) : player.song?.isPlaying ? _(msg`Pause`) : _(msg`Play`)}
          icon={player.listeningAlong ? { ios: 'xmark.circle.fill' } : player.song?.isPlaying ? { ios: 'pause.fill', android: 'pause', web: 'pause' } : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
          size={Platform.OS === 'ios' ? 40 : 44} disabled={!player.available || (!player.song && !player.listeningAlong)} onPress={player.toggle} />
        <PlayerButton label={_(msg`Next song`)} icon={{ ios: 'forward.fill', android: 'skip_next', web: 'skip_next' }}
          size={Platform.OS === 'ios' ? 34 : 37} disabled={disabled || !player.canSkipNext} onPress={player.skipNext} />
      </View>
      <PlaybackVolume disabled={!player.available} />
      {!!player.failed && <AppText variant="caption" style={styles.queueSubtitle}>{_(msg`Could not play this song. Check your Navidrome connection and try again.`)}</AppText>}
    </View>
  );
}

function PlayerButton({ plain, footer, mode, label, icon, color = foreground, size = 25, busy, disabled, selected, onPress }: {
  plain?: boolean;
  footer?: boolean;
  mode?: boolean;
  label: string;
  icon: SymbolViewProps['name'];
  color?: string;
  size?: number;
  busy?: boolean;
  disabled?: boolean;
  selected?: boolean;
  onPress: () => void;
}) {
  const { palette } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled || !!busy, busy, selected }}
      disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [styles.button, size > 30 && styles.transportButton,
        mode && [a.flex_1, { maxWidth: 88 }], selected && !plain && !mode && !footer && styles.selectedButton,
        (pressed || (disabled && !busy)) && styles.pressed]}>
      {mode && <View pointerEvents="none" style={[StyleSheet.absoluteFill, a.my_2xs, a.rounded_full,
        { backgroundColor: selected ? palette.playerSelected : palette.playerControl }]} />}
      {footer && selected && <View pointerEvents="none" style={[StyleSheet.absoluteFill, a.m_2xs, a.rounded_full,
        { backgroundColor: palette.playerFooterSelected }]} />}
      {busy ? <ActivityIndicator color={foreground} /> :
        <SymbolView name={icon} tintColor={mode || footer ? (selected ? palette.playerSelectedIcon : mode ? palette.playerForeground : palette.playerMetadata) : color} size={size} />}
    </Pressable>
  );
}

function LyricsPanel({ lines }: { lines: LyricLine[] }) {
  const { position } = usePlaybackTimeline();
  const player = usePlayer();
  const activeLine = lines.findLastIndex((line) => typeof line.start === 'number' && line.start <= position * 1000);
  return (
    <ScrollView style={styles.queueList} contentContainerStyle={{ paddingVertical: 20, gap: 18 }}>
      {lines.map((line, index) => (
        <Pressable key={index} disabled={line.start === undefined} onPress={() => player.seek((line.start ?? 0) / 1000)} accessibilityRole={line.start === undefined ? undefined : 'button'}>
          <AppText style={{ color: activeLine < 0 || index === activeLine ? foreground : muted, fontSize: 25, lineHeight: 33, fontWeight: '600' }}>{line.value}</AppText>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const iosStyles = StyleSheet.create({
  queue: { minHeight: 0 },
  row: { height: queueRowHeight },
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  screen: { flex: 1, backgroundColor: '#18181C' },
  header: { width: '100%', maxWidth: 496, alignSelf: 'center', alignItems: 'center' },
  viewport: { flex: 1, minHeight: 0 },
  scroll: { alignItems: 'center' },
  body: { width: '100%', maxWidth: 440, alignSelf: 'center', minHeight: 0, gap: 10, paddingBottom: 12 },
  boundedBody: { flex: 1 },
  artworkArea: { flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', paddingVertical: 8 },
  bottom: { flexShrink: 0, gap: 6 },
  details: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 6 },
  compactDetails: { paddingTop: 10, paddingBottom: 12 },
  metadata: { gap: 2, flex: 1, minWidth: 0 },
  metadataText: { gap: 0 },
  songTitle: { color: foreground, fontSize: 21, lineHeight: 25, fontWeight: '700', letterSpacing: -0.4 },
  compactTitle: { fontSize: 20, lineHeight: 26 },
  artist: { color: muted, fontSize: 19, lineHeight: 23, fontWeight: '400' },
  controls: { gap: 9, flexShrink: 0 },
  time: { flexShrink: 0, fontVariant: ['tabular-nums'], fontWeight: '500' },
  transport: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: '8%', alignItems: 'center', paddingVertical: 7 },
  button: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  transportButton: { width: 60, height: 60 },
  selectedButton: { backgroundColor: '#C3A6FF22' },
  volume: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  volumeSlider: { flex: 1 },
  systemVolumeSlider: { height: 44, width: '100%' },
  footer: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: '8%', alignItems: 'center', paddingBottom: 2, flexShrink: 0 },
  footerItem: { alignItems: 'center', gap: 1 },
  routeButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  airPlay: { width: 44, height: 44 },
  queuePanel: { flex: 1, minHeight: 0 },
  queue: { flex: 1, minHeight: 0, gap: 4 },
  queueList: { flex: 1, minHeight: 0 },
  queueModes: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  queueMode: { flex: 1, minHeight: 44, padding: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 16, backgroundColor: '#FFFFFF14' },
  queueTitle: { color: foreground, fontSize: 24, lineHeight: 30 },
  queueSubtitle: { color: muted },
  queueRow: { flexDirection: 'row', alignItems: 'center', minHeight: 62, gap: 12, paddingVertical: 6 },
  loadMore: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  pressed: { opacity: 0.48 },
});

