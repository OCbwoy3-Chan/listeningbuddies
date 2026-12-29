import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useQuery } from '@tanstack/react-query';
import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { VideoAirPlayButton } from 'expo-video';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { PlayerAmbientBackground } from '@/components/player-ambient-background';
import { PlayerArtwork } from '@/components/player-artwork';
import { PlayerDismissGesture } from '@/components/player-dismiss-gesture';
import { PlayerDismissHandle } from '@/components/player-dismiss-handle';
import { PlayerSlider } from '@/components/player-slider';
import { SongArtwork } from '@/components/song-artwork';
import { TrackSwipeArea } from '@/components/track-swipe-area';
import { AppText } from '@/components/ui';
import { playerMessages } from '@/i18n/messages';
import { usePlaybackTimeline, usePlaybackVolume, usePlayer } from '@/music/player-provider';
import { SystemVolumeSlider } from '@/music/system-volume';
import { useSongs } from '@/music/use-songs';
import { useConnection } from '@/music/connection-provider';
import { getSongLyrics, type LyricLine } from '@/music/navidrome';
import { useTrackActions } from '@/components/track-actions';

const foreground = '#FFFFFF';
const muted = '#BCBAC5';
const accent = '#C3A6FF';

function formatTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export default function PlayerScreen() {
  const { _ } = useLingui();
  const player = usePlayer();
  const [panel, setPanel] = useState<'artwork' | 'queue' | 'lyrics'>('artwork');
  const showQueue = panel === 'queue';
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
  const dimensions = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const [artworkHeight, setArtworkHeight] = useState<number | null>(null);
  const [bottomHeight, setBottomHeight] = useState(0);
  // Use the bounded area below the dismissal handle, including on native Yoga.
  const width = viewport?.width ?? (Platform.OS === 'web' ? 390 : dimensions.width);
  const viewportHeight = viewport?.height ?? Math.max(0, (Platform.OS === 'web' ? 844 : dimensions.height) - insets.top - insets.bottom - 44);
  const horizontalPadding = Math.min(40, Math.round(width * 0.082));
  const minimumBodyHeight = bottomHeight > 0 ? bottomHeight + 128 + 16 + 10 + 12 : 0;
  const artworkOverflows = !showPanel && minimumBodyHeight > viewportHeight;
  const bodyHeight = artworkOverflows ? minimumBodyHeight : viewportHeight;
  const availableArtworkHeight = Math.max(1, (artworkHeight ?? bodyHeight - 340) - 16);
  const artworkSize = Math.min(Math.max(1, width - horizontalPadding * 2), 440, availableArtworkHeight);

  const close = useCallback(() => {
    if (dismissing.current) return;
    dismissing.current = true;
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }, []);

  const body = (
    <View style={[styles.body, artworkOverflows ? { height: bodyHeight } : styles.boundedBody ]}>
      {showPanel ? (
        <View style={styles.queuePanel}>
          <TrackDetails key={player.song?.id} compact />
          {showQueue ? <PlayerQueue /> : <LyricsPanel lines={lyrics.data ?? []} /> }
        </View>
      ) : (
        <View style={styles.artworkArea} onLayout={({ nativeEvent }) => setArtworkHeight(nativeEvent.layout.height)}>
          <TrackSwipeArea style={{ width: artworkSize, height: artworkSize }}>
            <PlayerArtwork coverArt={player.song?.coverArt} size={artworkSize} playing={!!player.song?.isPlaying} />
          </TrackSwipeArea>
        </View>
      )}
      <View style={styles.bottom} onLayout={({ nativeEvent }) => {
        if (!showPanel) setBottomHeight(nativeEvent.layout.height);
      }}>
        {!showPanel && <TrackDetails key={player.song?.id} />}
        <PlaybackControls />
        <View style={styles.footer}>
          <PlayerButton label={_(msg`Lyrics`)} selected={activeLyrics} size={21}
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
            <PlayerButton label={_(msg`Up next`)} selected={showQueue} size={22}
              icon={{ ios: 'list.bullet', android: 'queue_music', web: 'queue_music' }}
              color={showQueue ? accent : muted} onPress={() => setPanel(showQueue ? 'artwork' : 'queue')} />
          </View>
        </View>
      </View>
    </View>
  );

  return (
    <GestureHandlerRootView style={styles.root}>
      <PlayerDismissGesture onDismiss={close} headerOnly={showPanel || artworkOverflows} headerHeight={insets.top + 44}>
        <SafeAreaView style={styles.screen}>
          <StatusBar style="light" />
          <PlayerAmbientBackground coverArt={player.song?.coverArt} />
          <View style={styles.header}>
            <PlayerDismissHandle onDismiss={close} />
          </View>
          <View style={[styles.viewport, { paddingHorizontal: horizontalPadding }]} onLayout={({ nativeEvent }) => {
            const { width, height } = nativeEvent.layout;
            if (width > 0 && height > 0) setViewport((previous) => previous?.width === width && previous.height === height ? previous : { width, height });
          }}>
            {artworkOverflows ? (
              <ScrollView style={styles.viewport} showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
                {body}
              </ScrollView>
            ) : body}
          </View>
        </SafeAreaView>
      </PlayerDismissGesture>
    </GestureHandlerRootView>
  );
}

function TrackDetails({ compact = false }: { compact?: boolean }) {
  const { _ } = useLingui();
  const player = usePlayer();
  const favorite = !!player.song?.starred;
  const actions = useTrackActions(player.song);

  return (
    <View style={[styles.details, compact && styles.compactDetails]}>
      {compact && <SongArtwork coverArt={player.song?.coverArt} size={64} radius={12} />}
      {compact ? (
        <TrackSwipeArea style={styles.metadata} clip>
          <TrackMetadata compact artistMenu={actions.artistMenu} />
        </TrackSwipeArea>
      ) : <View style={styles.metadata}><TrackMetadata artistMenu={actions.artistMenu} /></View>}
      <PlayerButton label={favorite ? _(msg`Remove from favorites`) : _(msg`Add to favorites`)}
        icon={favorite ? { ios: 'star.fill', android: 'star', web: 'star' } : { ios: 'star', android: 'star_border', web: 'star_border' }}
        size={23} color={favorite ? accent : foreground} selected={favorite} disabled={!player.song || player.favoriteBusy}
        busy={player.favoriteBusy} onPress={player.toggleFavorite} />
      {actions.menu}
      {actions.dialogs}
    </View>
  );
}

function TrackMetadata({ compact = false, artistMenu }: { compact?: boolean; artistMenu?: ReactNode }) {
  const { _ } = useLingui();
  const { song } = usePlayer();
  return (
    <View style={styles.metadataText}>
      {compact ? <AppText accessibilityRole="header" numberOfLines={2} style={[styles.songTitle, styles.compactTitle]}>{song?.title || _(playerMessages.notPlaying)}</AppText> :
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxWidth: '100%' }} key={song?.id}>
          <AppText accessibilityRole="header" numberOfLines={1} style={styles.songTitle}>{song?.title || _(playerMessages.notPlaying)}</AppText>
        </ScrollView>}
      {artistMenu ?? (!!song?.artist && <AppText numberOfLines={2} style={styles.artist}>{song.artist}</AppText>)}
    </View>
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
            onPress={() => player.playSong(song.id)} style={({ pressed }) => [styles.queueRow, pressed && styles.pressed]}>
            <SongArtwork coverArt={song.coverArt} size={48} radius={8} />
            <View style={styles.metadata}>
              <AppText numberOfLines={1} variant="headline" style={{ color: foreground }}>{song.title}</AppText>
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
  const total = duration > 0 ? duration : Math.max(0, player.song?.duration ?? 0);
  const elapsed = scrubFraction === null ? Math.min(position, total) : scrubFraction * total;

  return (
    <View>
      <PlayerSlider label={_(msg`Playback position`)}
        value={total > 0 ? Math.min(position, total) / total : 0} disabled={disabled || duration <= 0}
        onPreview={setScrubFraction} onChange={(fraction) => player.seek(fraction * duration)} />
      <View style={styles.times}>
        <AppText variant="caption" style={styles.time}>{formatTime(elapsed)}</AppText>
        <AppText variant="caption" style={styles.time}>−{formatTime(total - elapsed)}</AppText>
      </View>
    </View>
  );
}

function PlaybackVolume({ disabled }: { disabled: boolean }) {
  const { _ } = useLingui();
  const focused = useIsFocused();
  const label = _(msg`Volume`);
  return (
    <View style={styles.volume}>
      <SymbolView name={{ ios: 'speaker.fill', android: 'volume_mute', web: 'volume_mute' }} size={14} tintColor={muted} />
      <View style={styles.volumeSlider}>
        {SystemVolumeSlider ? (
          focused ? <SystemVolumeSlider label={label} accentColor="#C5BED4" style={styles.systemVolumeSlider} /> : <View style={styles.systemVolumeSlider} />
        ) : <LocalVolumeSlider label={label} disabled={disabled} />}
      </View>
      <SymbolView name={{ ios: 'speaker.wave.3.fill', android: 'volume_up', web: 'volume_up' }} size={19} tintColor={muted} />
    </View>
  );
}

function LocalVolumeSlider({ label, disabled }: { label: string; disabled: boolean }) {
  const { volume, setVolume } = usePlaybackVolume();
  return <PlayerSlider label={label} value={volume} disabled={disabled} onChange={setVolume} />;
}

function PlaybackControls() {
  const { _ } = useLingui();
  const player = usePlayer();
  const disabled = !player.available || !player.song || player.busy;

  return (
    <View style={styles.controls}>
      <PlaybackProgress key={player.song?.id} disabled={disabled} />
      <View style={styles.transport}>
        <PlayerButton label={_(msg`Previous song`)} icon={{ ios: 'backward.fill', android: 'skip_previous', web: 'skip_previous' }}
          size={37} disabled={disabled || !player.canSkipPrevious} onPress={player.skipPrevious} />
        <PlayerButton primary busy={player.busy || (!!player.song && player.pendingSongId === player.song.id)}
          label={player.song?.isPlaying ? _(msg`Pause`) : _(msg`Play`)}
          icon={player.song?.isPlaying ? { ios: 'pause.fill', android: 'pause', web: 'pause' } : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
          size={40} disabled={disabled} onPress={player.toggle} />
        <PlayerButton label={_(msg`Next song`)} icon={{ ios: 'forward.fill', android: 'skip_next', web: 'skip_next' }}
          size={37} disabled={disabled || !player.canSkipNext} onPress={player.skipNext} />
      </View>
      <PlaybackVolume disabled={!player.available} />
      {!!player.failed && <AppText variant="caption" style={styles.queueSubtitle}>{_(msg`Could not play this song. Check your Navidrome connection and try again.`)}</AppText>}
    </View>
  );
}

function PlayerButton({ label, icon, color = foreground, size = 25, primary, busy, disabled, selected, onPress }: {
  label: string;
  icon: SymbolViewProps['name'];
  color?: string;
  size?: number;
  primary?: boolean;
  busy?: boolean;
  disabled?: boolean;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled || !!busy, busy, selected }}
      disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [styles.button, size > 30 && styles.transportButton, primary && styles.primaryButton,
        selected && styles.selectedButton, (pressed || (disabled && !busy)) && styles.pressed]}>
      {busy ? <ActivityIndicator color={foreground} /> :
        <SymbolView name={icon} tintColor={color} size={size} />}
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
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -10 },
  time: { fontSize: 11, color: '#ABA8B3', fontVariant: ['tabular-nums'], fontWeight: '500' },
  transport: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: '8%', alignItems: 'center', paddingVertical: 7 },
  button: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  transportButton: { width: 60, height: 60 },
  primaryButton: { width: 68, height: 68, borderRadius: 34 },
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
