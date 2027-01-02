import { SongTitle } from '@/components/song-title';
import { TabScroll } from '@/components/tab-scroll';
import { Host, Picker } from '@expo/ui';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useIsFocused, useLocalSearchParams, type Href } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { ActivityIndicator, AppState, FlatList, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View, useWindowDimensions, type ScrollViewProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { atoms as a, tokens, useTheme } from '@/alf';
import { useAccount } from '@/auth/account-provider';
import { useActorProfile } from '@/auth/profile';
import { ArtworkAmbientBackground } from '@/components/player-ambient-background';
import { CollectionPlayControls } from '@/components/collection-play-controls';
import { useDownloadAction } from '@/components/download-action';
import { DownloadProgress } from '@/components/download-progress';
import { MusicScreenHeader } from '@/components/music-screen';
import { AppButton, AppText } from '@/components/ui';
import { GlassIconButton } from '@/components/ui/glass-icon-button';
import { pageMessages } from '@/i18n/messages';
import { useConnection } from '@/music/connection-provider';
import { usePlaybackTimeline, usePlayer } from '@/music/player-provider';
import { accountHref, artistHref, detailHref, profileHref } from '@/navigation/routes';
import type { NavidromeAlbum, NavidromeSong } from '@/music/navidrome';
import { getArtistCredits } from '@/music/artist-credits';
import { useColorScheme } from '@/hooks/use-color-scheme';

import { consolidateReleases, coverUrl, getActorStats, getLeaderboard, getMusicStats, getSongMusicStats, getPlays, getTopListenerArtists, type ChartPeriod, type TealArtist, type TealListener, type TealPlay, type TealRelease, type TealTrack } from './api';
import { selectSongMetadata, useLocalAlbum, useLocalArtistDetails, useLocalSong } from './local-metadata';
import { TealArtwork, useTealSongMetadata } from './artwork';
import { friendStatus, getMutuals, subscribeListeningStatus, useCurrentListeningStatus, type ListeningStatus, type FriendStatusRecords, type ListeningFriend } from './friends';
import { needsStatsRefresh, useCachedTealStats, type TealStatsStatus } from './stats-cache';

const periods = [
  { value: 'day', label: msg`Today` },
  { value: 'week', label: msg`Week` },
  { value: 'month', label: msg`Month` },
  { value: 'year', label: msg`Year` },
  { value: 'all', label: msg`All time` },
] as const;

const leaderboardPeriods = periods.filter(item => item.value !== 'year');
const detailPeriods = periods.filter(item => item.value !== 'day');

function songHref(trackName: string, artist?: string, releaseMbId?: string, releaseName?: string, credits?: string[], duration?: number) {
  return detailHref('song', { trackName, artist: artist ?? '', releaseMbId: releaseMbId ?? '', releaseName: releaseName ?? '', ...(credits?.length ? { credits: JSON.stringify(credits) } : {}), ...(duration ? { duration: String(duration) } : {}) });
}

export function releaseHref(release: TealRelease, id?: string): Href {
  return detailHref('collection', { kind: 'album', name: release.releaseName, artist: release.artist ?? '', releaseMbId: release.releaseMbId ?? '', ...(id ? { id } : {}) });
}

function Artwork({ id, size = 48, person = false, avatar }: { id?: string; size?: number; person?: boolean; avatar?: string }) {
  const { palette } = useTheme();
  const uri = person ? (avatar?.startsWith('https://') ? avatar : undefined) : coverUrl(id);
  const [failed, setFailed] = useState<string>();
  const radius = person ? size / 2 : Math.max(6, Math.round(size / 18));
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: radius, backgroundColor: palette.selected, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      <SymbolView name={person ? { ios: 'person.fill', android: 'person', web: 'person' } : { ios: 'music.note', android: 'music_note', web: 'music_note' }} size={size * 0.43} tintColor={palette.accent} />
      {uri && uri !== failed && <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" onError={() => setFailed(uri)} />}
    </View>
  );
}

function StatsWarning({ stats }: { stats: TealStatsStatus }) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  if (!needsStatsRefresh(stats)) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={_(msg`Cached statistics need a refresh`)} accessibilityHint={_(msg`Refresh statistics`)} accessibilityState={{ disabled: stats.isFetching, busy: stats.isFetching }} disabled={stats.isFetching} onPress={() => void stats.refetch()} style={[a.align_center, a.justify_center, { minWidth: 44, minHeight: 44 }]}>
      <SymbolView name={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }} size={20} tintColor={palette.textSecondary} />
    </Pressable>
  );
}

function Heading({ children, stats }: PropsWithChildren<{ stats?: TealStatsStatus }>) {
  return <View style={[a.flex_row, a.items_center, styles.heading]}>
    <AppText accessibilityRole="header" variant="title" style={a.flex_shrink}>{children}</AppText>
    {stats && <StatsWarning stats={stats} />}
  </View>;
}

function Filter({ period, setPeriod, options = detailPeriods }: { period: ChartPeriod; setPeriod: (period: ChartPeriod) => void; options?: readonly (typeof periods)[number][] }) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filter}>
      {options.map(item => (
        <Pressable key={item.value} accessibilityRole="button" accessibilityState={{ selected: item.value === period }} onPress={() => setPeriod(item.value)} style={({ pressed }) => [styles.filterButton, { backgroundColor: item.value === period ? palette.selected : 'transparent', opacity: pressed ? 0.6 : 1 }]}>
          <AppText variant="headline" tone={item.value === period ? 'accent' : 'secondary'}>{_(item.label)}</AppText>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function State({ loading, error, empty, retry }: { loading?: boolean; error?: boolean; empty?: boolean; retry?: () => void }) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  if (loading) return <ActivityIndicator style={styles.state} color={palette.accent} />;
  if (error) return (
    <View style={styles.state}>
      <AppText tone="secondary">{_(msg`Could not load teal.fm data.`)}</AppText>
      {retry && <AppButton label={_(msg`Try Again`)} onPress={retry} />}
    </View>
  );
  if (empty) return <AppText tone="secondary" style={styles.state}>{_(msg`No listens yet.`)}</AppText>;
  return null;
}

function SignedIn({ children }: PropsWithChildren) {
  const { session, status } = useAccount();
  if (session && status !== 'signingOut') return children;
  return <CommunitySignIn />;
}

function CommunitySignIn({ friends = false }: { friends?: boolean } = {}) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { did, status, error, signIn, restore } = useAccount();
  const [handle, setHandle] = useState('');
  const busy = status !== 'idle';
  const features = friends ? [
    { icon: { ios: 'person.2.fill', android: 'groups', web: 'groups' } as const, label: msg`Friends listening now` },
    { icon: { ios: 'headphones', android: 'headphones', web: 'headphones' } as const, label: msg`Listen Along` },
  ] : [
    { icon: { ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' } as const, label: msg`Top songs and artists` },
    { icon: { ios: 'person.2.fill', android: 'groups', web: 'groups' } as const, label: msg`Listener profiles` },
    { icon: { ios: 'music.note.list', android: 'queue_music', web: 'queue_music' } as const, label: msg`Recent listening activity` },
  ];

  return (
    <View style={styles.signInPanel}>
      <View style={[styles.communitySymbol, { backgroundColor: palette.selected }]}>
        <SymbolView name={{ ios: 'person.2.wave.2.fill', android: 'groups', web: 'groups' }} size={42} tintColor={palette.accent} />
      </View>
      <AppText accessibilityRole="header" variant="title" style={styles.centered}>{_(msg`Discover music together`)}</AppText>
      <AppText tone="secondary" style={styles.centered}>{_(friends ? msg`Connect your ATProto account to see what your friends are listening to.` : msg`Connect your ATProto account to see what the community is listening to.`)}</AppText>
      <View style={styles.featureList}>
        {features.map(feature => (
          <View key={feature.icon.ios} style={styles.featureRow}>
            <SymbolView name={feature.icon} size={22} tintColor={palette.accent} />
            <AppText>{_(feature.label)}</AppText>
          </View>
        ))}
      </View>
      {did ? (
        <AppButton fullWidth label={_(msg`Reconnect account`)} disabled={busy} onPress={() => void restore()} />
      ) : (
        <View style={styles.signInForm}>
          <AppText variant="subheadline">{_(msg`ATProto handle`)}</AppText>
          <TextInput
            accessibilityLabel={_(msg`ATProto handle`)}
            value={handle}
            onChangeText={setHandle}
            placeholder="you.example.com"
            placeholderTextColor={palette.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            keyboardType="url"
            returnKeyType="go"
            editable={!busy}
            onSubmitEditing={() => { if (!busy && handle.trim()) void signIn(handle); }}
            style={[styles.signInInput, { backgroundColor: palette.surface, borderColor: palette.separator, color: palette.text }]}
          />
          <AppButton fullWidth label={_(msg`Sign In`)} disabled={busy || !handle.trim()} onPress={() => void signIn(handle)} />
        </View>
      )}
      {busy && <ActivityIndicator color={palette.accent} />}
      {!!error && <AppText tone="secondary" variant="subheadline" style={styles.centered}>{_(msg`Could not connect your account. Please try again.`)}</AppText>}
      <AppText tone="secondary" variant="caption" style={styles.centered}>{_(msg`Sharing your own listens is optional.`)}</AppText>
    </View>
  );
}

function artistKey(name: string) {
  return name.normalize('NFKC').trim().toLowerCase();
}

function ArtistCreditText({ names, topArtistNames }: { names: string[]; topArtistNames?: ReadonlySet<string> }) {
  const { _ } = useLingui();
  const dark = useColorScheme() === 'dark';
  const gold = dark ? '#F4CB67' : '#8A5E00';
  const label = names.map(name => topArtistNames?.has(artistKey(name)) ? _(msg`${name}, number one listener`) : name).join(', ');
  return (
    <AppText tone="secondary" variant="subheadline" numberOfLines={1} accessibilityLabel={label}>
      {names.map((name, index) => {
        const top = topArtistNames?.has(artistKey(name));
        return (
          <AppText key={name + index} tone="secondary" variant="subheadline" style={top ? { color: gold, fontWeight: '600' } : undefined}>
            {index ? ', ' : ''}{name}{top ? ' ★' : ''}
          </AppText>
        );
      })}
    </AppText>
  );
}

function TrackCard({ track, index, topArtistNames }: { track: TealTrack; index: number; topArtistNames?: ReadonlySet<string> }) {
  const { _ } = useLingui();
  const local = useLocalSong(track.trackName, track.artist);
  const count = track.plays.toLocaleString();
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(songHref(track.trackName, track.artist, track.releaseMbId))} style={({ pressed }) => [styles.trackCard, { opacity: pressed ? 0.65 : 1 }]}>
      <TealArtwork coverArt={local.coverArt} releaseMbId={local.releaseMbId || track.releaseMbId} artist={track.artist} track={track.trackName} size={146} />
      <SongTitle variant="headline" numberOfLines={1} prefix={`${index + 1}. `} song={local.selected ?? { id: [track.artist, track.trackName, undefined].join('|'), title: track.trackName, artist: track.artist, releaseMbId: local.releaseMbId || track.releaseMbId }} />
      <ArtistCreditText names={local.artistCredits.length ? local.artistCredits.map(artist => artist.name) : [local.artist || track.artist || _(msg`Unknown artist`)]} topArtistNames={topArtistNames} />
      <AppText tone="secondary" variant="caption">{_(msg`${count} plays`)}</AppText>
    </Pressable>
  );
}

function TrackRankRow({ track, index }: { track: TealTrack; index: number }) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const local = useLocalSong(track.trackName, track.artist);
  const count = track.plays.toLocaleString();
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(songHref(track.trackName, track.artist, track.releaseMbId))} style={({ pressed }) => [styles.rankRow, { borderBottomColor: palette.separator, opacity: pressed ? 0.6 : 1 }]}>
      <AppText variant="subheadline" tone="secondary" style={styles.rank}>{index + 1}</AppText>
      <TealArtwork coverArt={local.coverArt} releaseMbId={local.releaseMbId || track.releaseMbId} artist={track.artist} track={track.trackName} size={38} />
      <View style={a.flex_1}>
        <SongTitle variant="headline" numberOfLines={1} song={local.selected ?? { id: [track.artist, track.trackName, undefined].join('|'), title: track.trackName, artist: track.artist, releaseMbId: local.releaseMbId || track.releaseMbId }} />
        <ArtistCreditText names={local.artistCredits.length ? local.artistCredits.map(artist => artist.name) : [local.artist || track.artist || _(msg`Unknown artist`)]} />
      </View>
      <AppText tone="secondary" variant="subheadline">{_(msg`${count} plays`)}</AppText>
      <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={13} />
    </Pressable>
  );
}

function RankToggle({ expanded, onPress }: { expanded: boolean; onPress: () => void }) {
  const { _ } = useLingui();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onPress} style={[a.px_20, a.justify_center, { minHeight: 44 }]}>
      <AppText tone="accent" variant="headline">{_(expanded ? msg`Show less` : msg`Show more`)}</AppText>
    </Pressable>
  );
}

function ArtistRow({ artist, index }: { artist: TealArtist; index: number }) {
  const { _ } = useLingui();
  const count = artist.plays.toLocaleString();
  const { palette } = useTheme();
  const local = useLocalArtistDetails(artist.name, true);
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(artistHref(artist.name, local.id))} style={({ pressed }) => [styles.rankRow, { borderBottomColor: palette.separator, opacity: pressed ? 0.6 : 1 }]}>
      <AppText variant="subheadline" tone="secondary" style={styles.rank}>{index + 1}</AppText>
      <TealArtwork coverArt={local.coverArt} artist={artist.name} size={38} radius={19} />
      <AppText variant="headline" style={styles.flex}>{local.name || artist.name}</AppText>
      <AppText tone="secondary" variant="subheadline">{_(msg`${count} plays`)}</AppText>
      <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={13} />
    </Pressable>
  );
}

function ListenerRow({ listener, index }: { listener: TealListener; index: number }) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { data: profile } = useActorProfile(listener.did);
  const count = listener.plays.toLocaleString();
  const handle = profile?.handle ? '@' + profile.handle : listener.did;
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(profileHref(listener.did))} style={({ pressed }) => [styles.rankRow, { borderBottomColor: palette.separator, opacity: pressed ? 0.6 : 1 }]}>
      <AppText variant="subheadline" tone="secondary" style={styles.rank}>{index + 1}</AppText>
      <Artwork person avatar={profile?.avatar} size={38} />
      <View style={styles.flex}>
        <AppText variant="headline" numberOfLines={1}>{profile?.displayName || handle}</AppText>
        {!!profile?.displayName && <AppText tone="secondary" variant="caption" numberOfLines={1}>{handle}</AppText>}
      </View>
      <AppText tone="secondary" variant="subheadline">{_(msg`${count} plays`)}</AppText>
      <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={13} />
    </Pressable>
  );
}

function PlayRow({ play, topArtistNames, hideListener = false }: { play: TealPlay; topArtistNames?: ReadonlySet<string>; hideListener?: boolean }) {
  const { palette } = useTheme();
  const { data: profile } = useActorProfile(hideListener ? undefined : play.did);
  const artist = play.artists.join(', ');
  const local = useLocalSong(play.trackName, artist, play.releaseName, play.artists);
  const playedAt = play.playedTime ? new Date(play.playedTime) : undefined;
  const time = playedAt && Number.isFinite(playedAt.getTime()) ? playedAt.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <View style={[styles.playRow, { borderBottomColor: palette.separator }]}>
      <Pressable accessibilityRole="button" onPress={() => router.push(songHref(play.trackName, artist, play.releaseMbId || play.coverMbId, play.releaseName, play.artists, play.duration))} style={({ pressed }) => [styles.songLink, { opacity: pressed ? 0.6 : 1 }]}>
        <TealArtwork coverArt={local.coverArt} releaseMbId={local.releaseMbId || play.releaseMbId || play.coverMbId} artist={play.artists[0]} track={play.trackName} release={play.releaseName} />
        <View style={styles.flex}>
          <SongTitle variant="headline" numberOfLines={1} song={local.selected ?? { id: [play.artists[0], play.trackName, play.releaseName].join('|'), title: play.trackName, artist: play.artists[0], album: play.releaseName, releaseMbId: local.releaseMbId || play.releaseMbId || play.coverMbId }} />
          <ArtistCreditText names={local.artistCredits.length ? local.artistCredits.map(credit => credit.name) : play.artists} topArtistNames={topArtistNames} />
          {hideListener && !!time && <AppText variant="caption" tone="secondary">{time}</AppText>}
        </View>
      </Pressable>
      {!hideListener && <Pressable accessibilityRole="button" onPress={() => router.push(profileHref(play.did))} style={({ pressed }) => [styles.listenerLink, { opacity: pressed ? 0.6 : 1 }]}>
        <Artwork person avatar={profile?.avatar} size={30} />
        <View style={styles.flex}>
          <AppText tone="accent" variant="subheadline" numberOfLines={1}>{profile?.displayName || (profile?.handle ? '@' + profile.handle : play.did)}</AppText>
          {!!time && <AppText variant="caption" tone="secondary">{time}</AppText>}
        </View>
      </Pressable>}
    </View>
  );
}

function TrackChart({ tracks, topArtistNames }: { tracks: TealTrack[]; topArtistNames?: ReadonlySet<string> }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chart}>
      {tracks.map((track, i) => <TrackCard key={track.trackName + ':' + track.artist + ':' + i} track={track} index={i} topArtistNames={topArtistNames} />)}
    </ScrollView>
  );
}

function ReleaseCard({ release, topArtistNames }: { release: TealRelease; topArtistNames?: ReadonlySet<string> }) {
  const { _ } = useLingui();
  const local = useLocalAlbum(release.releaseName, release.artist, release.releaseMbId, release.releaseGroupMbId);
  const count = release.plays.toLocaleString();
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(releaseHref(release, local?.id))} style={({ pressed }) => [styles.trackCard, { opacity: pressed ? 0.65 : 1 }]}>
      <TealArtwork coverArt={local?.coverArt} releaseMbId={local?.musicBrainzId || release.releaseMbId} releaseGroupMbId={release.releaseGroupMbId} artist={release.artist || local?.artist} release={release.releaseName} size={146} />
      <AppText variant="headline" numberOfLines={1}>{local?.name || release.releaseName}</AppText>
      <ArtistCreditText names={getArtistCredits(local || { artist: release.artist }).map(credit => credit.name)} topArtistNames={topArtistNames} />
      <AppText tone="secondary" variant="caption">{_(msg`${count} plays`)}</AppText>
    </Pressable>
  );
}

function useCanonicalReleases(releases: TealRelease[]) {
  const canonical = useQuery({
    queryKey: ['teal', 'canonical-releases', releases],
    queryFn: ({ signal }) => consolidateReleases(releases, signal),
    enabled: releases.length > 0,
    staleTime: 60 * 60_000,
  });
  return canonical.data ?? releases;
}

export function ReleaseChart({ releases, topArtistNames }: { releases: TealRelease[]; topArtistNames?: ReadonlySet<string> }) {
  const canonical = useCanonicalReleases(releases);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chart}>
      {canonical.map((release, i) => <ReleaseCard key={release.releaseName + ':' + release.artist + ':' + i} release={release} topArtistNames={topArtistNames} />)}
    </ScrollView>
  );
}

export function CommunityScreen() {
  const { session, status, tealAppViewUrl } = useAccount();
  const { palette } = useTheme();
  return (
    <SafeAreaView edges={Platform.OS === 'ios' ? ['top'] : []} style={[styles.flex, { backgroundColor: palette.background }]}>
      {session && status !== 'signingOut' ? <CommunityContent key={session.did + tealAppViewUrl} /> : (
        <TabScroll><ScrollView
          style={styles.flex}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.screenContent}
        >
          <MusicScreenHeader title={pageMessages.community} />
          <CommunitySignIn />
        </ScrollView></TabScroll>
      )}
    </SafeAreaView>
  );
}

function CommunityContent() {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { session, tealAppViewUrl, profileAuthorized } = useAccount();
  const [expanded, setExpanded] = useState({ tracks: false, artists: false, listeners: false });
  const toggle = (kind: keyof typeof expanded) => setExpanded(current => ({ ...current, [kind]: !current[kind] }));
  const [period, setPeriod] = useState<ChartPeriod>('week');
  const [refreshing, setRefreshing] = useState(false);
  const board = useCachedTealStats({ queryKey: ['teal', session?.did, tealAppViewUrl, 'leaderboard', period], queryFn: ({ signal }) => getLeaderboard(tealAppViewUrl, period, signal), enabled: !!session });
  const feed = useInfiniteQuery({ queryKey: ['teal', session?.did, tealAppViewUrl, 'plays'], queryFn: ({ signal, pageParam }) => getPlays(tealAppViewUrl, { cursor: pageParam }, signal), initialPageParam: undefined as string | undefined, getNextPageParam: page => page.cursor, enabled: !!session, staleTime: 30_000 });
  const plays = [...new Map(feed.data?.pages.flatMap(page => page.plays).map(play => [play.uri, play]) ?? []).values()];
  async function refresh() {
    setRefreshing(true);
    try { await Promise.all([board.refetch(), feed.refetch()]); }
    finally { setRefreshing(false); }
  }
  return (
    <TabScroll><FlatList
      style={{ backgroundColor: palette.background }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={styles.screenContent}
      data={plays}
      keyExtractor={item => item.uri}
      renderItem={({ item }) => <PlayRow play={item} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.accent} />}
      onEndReachedThreshold={0.5}
      onEndReached={() => { if (feed.hasNextPage && !feed.isFetching) void feed.fetchNextPage(); }}
      ListHeaderComponent={
        <>
          <MusicScreenHeader title={pageMessages.community} />
          {!profileAuthorized && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/account/at-protocol')} style={({ pressed }) => [styles.profileAccess, { backgroundColor: palette.selected, opacity: pressed ? 0.65 : 1 }]}>
              <SymbolView name={{ ios: 'person.crop.circle.badge.checkmark', android: 'person', web: 'person' }} size={26} tintColor={palette.accent} />
              <View style={styles.flex}>
                <AppText variant="headline">{_(msg`Enable profile details`)}</AppText>
                <AppText tone="secondary" variant="subheadline">{_(msg`Authorize Bluesky profile access in AT Protocol settings.`)}</AppText>
              </View>
              <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={15} tintColor={palette.textSecondary} />
            </Pressable>
          )}
          <Filter period={period} setPeriod={setPeriod} options={leaderboardPeriods} />
          <Heading stats={board}>{_(msg`Top Songs`)}</Heading>
          <State loading={board.isPending} error={board.isError && !board.data} empty={board.data?.tracks.length === 0} retry={() => void board.refetch()} />
          {board.data?.tracks.slice(0, expanded.tracks ? undefined : 5).map((track, index) => <TrackRankRow key={track.trackName + ':' + track.artist + ':' + index} track={track} index={index} />)}
          {(board.data?.tracks.length ?? 0) > 5 && <RankToggle expanded={expanded.tracks} onPress={() => toggle('tracks')} />}
          <Heading stats={board}>{_(msg`Top Artists`)}</Heading>
          {board.data && <State empty={board.data.artists.length === 0} />}
          {board.data?.artists.slice(0, expanded.artists ? undefined : 5).map((artist, index) => <ArtistRow key={artist.name} artist={artist} index={index} />)}
          {(board.data?.artists.length ?? 0) > 5 && <RankToggle expanded={expanded.artists} onPress={() => toggle('artists')} />}
          <Heading stats={board}>{_(msg`Top Listeners`)}</Heading>
          <State loading={board.isPending} error={board.isError && !board.data} empty={board.data?.listeners.length === 0} retry={() => void board.refetch()} />
          {board.data?.listeners.slice(0, expanded.listeners ? undefined : 5).map((listener, index) => <ListenerRow key={listener.did} listener={listener} index={index} />)}
          {(board.data?.listeners.length ?? 0) > 5 && <RankToggle expanded={expanded.listeners} onPress={() => toggle('listeners')} />}
          <Heading>{_(msg`Recent Listens`)}</Heading>
          <State loading={feed.isPending} error={feed.isError && !feed.data} empty={!!feed.data && plays.length === 0} retry={() => void feed.refetch()} />
        </>
      }
      ListFooterComponent={<State loading={feed.isFetchingNextPage} error={feed.isFetchNextPageError} retry={() => void feed.fetchNextPage()} />}
    /></TabScroll>
  );
}

export function FriendsScreen() {
  const account = useAccount();
  const t = useTheme();
  return (
    <SafeAreaView edges={Platform.OS === 'ios' ? ['top'] : []} style={[a.flex_1, t.atoms.bg]}>
      {account.session && account.status !== 'signingOut' ? (
        <FriendsContent key={account.session.did} />
      ) : (
        <TabScroll><ScrollView style={a.flex_1} contentInsetAdjustmentBehavior="never" contentContainerStyle={styles.screenContent}>
          <MusicScreenHeader title={pageMessages.friends} />
          <CommunitySignIn friends />
        </ScrollView></TabScroll>
      )}
    </SafeAreaView>
  );
}

function FriendsContent() {
  const { _ } = useLingui();
  const t = useTheme();
  const { session } = useAccount();
  const { listeningAlong, listenAlongError, listenAlongRetryable, stopListeningAlong, retryListeningAlong, audioUnavailable } = usePlayer();
  const { connection } = useConnection();
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [now, setNow] = useState(Date.now);
  const [refreshing, setRefreshing] = useState(false);
  const records = useRef<FriendStatusRecords>(new Map());
  const subscription = useRef<ReturnType<typeof subscribeListeningStatus> | null>(null);
  const [activity, setActivity] = useState({ records: new Map() as FriendStatusRecords, pending: true, failed: false });
  const mutuals = useQuery({
    queryKey: ['friends', session?.did, 'mutuals'],
    queryFn: ({ signal }) => getMutuals(session!.did, signal),
    staleTime: 5 * 60_000,
    refetchInterval: focused && active ? 5 * 60_000 : false,
  });
  const profiles = mutuals.data;
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => listener.remove();
  }, []);
  useEffect(() => {
    if (!active || !focused || !profiles) return;
    const current = subscribeListeningStatus(profiles.map(profile => profile.did), records.current, (pending, failed) => {
      setActivity({ records: new Map(records.current), pending, failed });
      setNow(Date.now());
    });
    subscription.current = current;
    return () => {
      current.stop();
      subscription.current = null;
    };
  }, [active, focused, profiles]);
  useEffect(() => {
    if (!active || !focused) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, focused]);

  const friends = (profiles ?? []).flatMap(profile => {
    const status = friendStatus(activity.records, profile.did, now);
    return status ? [{ ...profile, status }] : [];
  }).sort((a, b) => Date.parse(b.status.time) - Date.parse(a.status.time));

  async function refresh() {
    setRefreshing(true);
    try {
      await mutuals.refetch();
      await subscription.current?.refresh();
    } finally { setRefreshing(false); }
  }
  const loading = mutuals.isPending || (!!profiles && activity.pending && !friends.length);
  const failed = mutuals.isError || activity.failed;
  const name = listeningAlong?.displayName || listeningAlong?.handle;
  return (
    <TabScroll><FlatList
      style={t.atoms.bg}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={styles.screenContent}
      data={friends}
      keyExtractor={friend => friend.did}
      renderItem={({ item }) => <FriendRow friend={item} now={now} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={t.palette.accent} />}
      ListHeaderComponent={<>
        <MusicScreenHeader title={pageMessages.friends} />
        {listeningAlong && name && <View style={[a.mx_lg, a.py_md, a.px_md, a.rounded_lg, a.gap_sm, t.atoms.bg_selected]}>
          <View style={[a.flex_row, a.items_center, a.gap_md]}>
            <TealArtwork size={64} track={listeningAlong.status.item.trackName} artist={listeningAlong.status.item.artists[0]?.artistName} release={listeningAlong.status.item.releaseName} releaseMbId={listeningAlong.status.item.releaseMbId} />
            <View style={[a.flex_1, a.gap_xs]}>
              <SongTitle variant="headline" numberOfLines={1} song={{ id: [listeningAlong.status.item.artists[0]?.artistName, listeningAlong.status.item.trackName, listeningAlong.status.item.releaseName].join('|'), title: listeningAlong.status.item.trackName, artist: listeningAlong.status.item.artists[0]?.artistName, album: listeningAlong.status.item.releaseName, releaseMbId: listeningAlong.status.item.releaseMbId }} />
              <Pressable accessibilityRole="link" onPress={() => router.push(profileHref(listeningAlong.did))} style={[a.flex_row, a.items_center, a.gap_xs, { minHeight: 44 }]}>
                <Artwork person size={24} avatar={listeningAlong.avatar} />
                <AppText numberOfLines={1} style={a.flex_1}>{_(msg`Listening with ${name}`)}</AppText>
              </Pressable>
            </View>
          </View>
          <ListenAlongProgress />
          {!!listenAlongError && <AppText tone="secondary">{listenAlongError}</AppText>}
          <View style={[a.flex_row, a.flex_wrap, a.gap_sm]}>
            {listenAlongRetryable && <AppButton label={_(msg`Retry`)} onPress={retryListeningAlong} />}
            <AppButton label={_(msg`Stop listening along`)} onPress={stopListeningAlong} />
          </View>
        </View>}
        {!connection && <View style={[a.px_20, a.gap_sm, a.py_md]}>
          <AppText tone="secondary">{_(msg`Connect a music source to listen along with your friends.`)}</AppText>
          <AppButton label={_(msg`Connect Music Source`)} onPress={() => router.push(accountHref)} />
        </View>}
        {audioUnavailable && <AppText tone="secondary" style={[a.px_20, a.py_md]}>{_(msg`Update your development build to enable music playback.`)}</AppText>}
        <Heading>{_(msg`Listening now`)}</Heading>
        {failed && <View style={[a.px_20, a.py_md, a.gap_sm]}>
          <AppText tone="secondary">{_(msg`Could not load all listening activity.`)}</AppText>
          <AppButton label={_(msg`Try Again`)} onPress={() => void refresh()} />
        </View>}
      </>}
      ListEmptyComponent={loading ? <ActivityIndicator color={t.palette.accent} style={a.py_lg} /> : !failed ? <AppText tone="secondary" style={[a.px_20, a.py_md]}>{_(msg`None of your friends are listening right now.`)}</AppText> : undefined}
    /></TabScroll>
  );
}

function ListenAlongProgress() {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { duration, position } = usePlaybackTimeline();
  if (!duration) return null;
  const progress = Math.max(0, Math.min(1, position / duration));
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={_(msg`Playback position`)}
    accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
    style={[a.rounded_full, a.overflow_hidden, { height: tokens.space.xs, backgroundColor: palette.separator }]}>
    <View style={[a.rounded_full, a.h_full, { width: `${progress * 100}%`, backgroundColor: palette.accent }]} />
  </View>;
}

function FriendRow({ friend, now }: { friend: ListeningFriend; now: number }) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { listenAlong, listeningAlong, available } = usePlayer();
  const reference = friend.status.listeningAlongWith !== friend.did ? friend.status.listeningAlongWith : undefined;
  const linked = useCurrentListeningStatus(reference);
  const linkedProfile = useActorProfile(reference);
  const status = linked.data && linked.data.listeningAlongWith !== friend.did && Date.parse(linked.data.expiry) > now ? linked.data : friend.status;
  const { item, time } = status;
  const artists = item.artists.map(artist => artist.artistName);
  const selected = listeningAlong?.did === friend.did;
  const duration = item.duration;
  const progress = duration ? Math.min(1, Math.max(0, (now - Date.parse(time)) / 1000 / duration)) : undefined;
  return (
    <View style={[a.px_20, a.py_md, a.gap_sm, { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.separator }]}>
      <Pressable accessibilityRole="button" onPress={() => router.push(profileHref(friend.did))} style={({ pressed }) => [a.flex_row, a.items_center, a.gap_sm, { minHeight: 44, opacity: pressed ? 0.6 : 1 }]}>
        <Artwork person avatar={friend.avatar} size={38} />
        <View style={a.flex_1}>
          <AppText variant="headline" numberOfLines={1}>{friend.displayName || '@' + friend.handle}</AppText>
          {!!friend.displayName && <AppText variant="caption" tone="secondary" numberOfLines={1}>@{friend.handle}</AppText>}
        </View>
        <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={13} />
      </Pressable>
      <View style={[a.flex_row, a.items_center, a.gap_md]}>
        <TealArtwork size={64} track={item.trackName} artist={artists[0]} release={item.releaseName} releaseMbId={item.releaseMbId} />
        <View style={[a.flex_1, a.gap_2]}>
          <SongTitle variant="headline" numberOfLines={1} song={{ id: [item.artists[0]?.artistName, item.trackName, item.releaseName].join('|'), title: item.trackName, artist: item.artists[0]?.artistName, album: item.releaseName, releaseMbId: item.releaseMbId }} />
          <ArtistCreditText names={artists.length ? artists : [_(msg`Unknown artist`)]} />
          {linkedProfile.data && <Pressable accessibilityRole="link" onPress={() => router.push(profileHref(linkedProfile.data!.did))} style={[a.flex_row, a.items_center, a.gap_xs, { minHeight: 44 }]}>
            <Artwork person size={24} avatar={linkedProfile.data.avatar} />
            <AppText variant="caption" tone="secondary" numberOfLines={1} style={a.flex_1}>{_(msg`Listening with ${linkedProfile.data.displayName || '@' + linkedProfile.data.handle}`)}</AppText>
          </Pressable>}
          {progress !== undefined && <View accessible accessibilityRole="progressbar" accessibilityLabel={_(msg`Playback position`)} accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }} style={[a.rounded_full, a.overflow_hidden, { height: tokens.space.xs, backgroundColor: palette.separator }]}>
            <View style={[a.rounded_full, a.h_full, { width: `${progress * 100}%`, backgroundColor: palette.accent }]} />
          </View>}
        </View>
      </View>
      <AppButton label={_(selected ? msg`Listening Along` : msg`Listen Along`)} disabled={selected || !available} onPress={() => listenAlong(friend)} />
    </View>
  );
}

function DetailScroll({ children, artworkUri, contentContainerStyle }: PropsWithChildren<{ artworkUri?: string; contentContainerStyle?: ScrollViewProps['contentContainerStyle'] }>) {
  const theme = useTheme();
  const dark = useColorScheme() === 'dark';
  return (
    <View style={[a.flex_1, theme.atoms.bg]}>
      <ArtworkAmbientBackground uri={artworkUri} dark={dark} />
      <TabScroll><ScrollView style={a.flex_1} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[styles.screenContent, contentContainerStyle]}>{children}</ScrollView></TabScroll>
    </View>
  );
}

export function ProfileScreen() {
  const { did } = useLocalSearchParams<{ did: string }>();
  return <SignedIn>{did && <ProfileContent key={did} did={did} />}</SignedIn>;
}

function ProfileContent({ did }: { did: string }) {
  const { _ } = useLingui();
  const { session, tealAppViewUrl } = useAccount();
  const [period, setPeriod] = useState<ChartPeriod>('week');
  const profile = useActorProfile(did);
  const currentStatus = useCurrentListeningStatus(did);
  const stats = useCachedTealStats({ queryKey: ['teal', session?.did, tealAppViewUrl, 'actor', did, period], queryFn: ({ signal }) => getActorStats(tealAppViewUrl, did, period, signal), enabled: !!session });
  const recent = useQuery({ queryKey: ['teal', session?.did, tealAppViewUrl, 'profile-plays', did], queryFn: ({ signal }) => getPlays(tealAppViewUrl, { did }, signal), enabled: !!session });
  const topListener = useCachedTealStats({ queryKey: ['teal', session?.did, tealAppViewUrl, 'top-listener-artists', did], queryFn: ({ signal }) => getTopListenerArtists(tealAppViewUrl, did, 1000, signal), enabled: !!session });
  const topArtistNames = useMemo(() => new Set(topListener.data?.artists.map(artist => artistKey(artist.name)) ?? []), [topListener.data]);
  const handle = profile.data?.handle ? '@' + profile.data.handle : did;
  return (
    <DetailScroll artworkUri={profile.data?.avatar?.startsWith('https://') ? profile.data.avatar : undefined}>
      <View style={styles.profileHeader}>
        <Artwork person size={100} avatar={profile.data?.avatar} />
        <AppText accessibilityRole="header" variant="largeTitle">{profile.data?.displayName || handle}</AppText>
        {!!profile.data?.displayName && <AppText tone="secondary">{handle}</AppText>}
        {!!profile.data?.description && <AppText style={styles.description}>{profile.data.description}</AppText>}
      </View>
      {currentStatus.data && Date.parse(currentStatus.data.expiry) > currentStatus.dataUpdatedAt && <ProfileListeningStatus did={did} status={currentStatus.data} />}
      <Filter period={period} setPeriod={setPeriod} />
      {stats.data && <Stats plays={stats.data.plays} totalPlays={stats.data.totalPlays} />}
      <Heading stats={stats}>{_(msg`Top Songs`)}</Heading>
      <State loading={stats.isPending} error={stats.isError && !stats.data} empty={stats.data?.tracks.length === 0} retry={() => void stats.refetch()} />
      {!!stats.data?.tracks.length && <TrackChart tracks={stats.data.tracks} topArtistNames={topArtistNames} />}
      {!!stats.data?.releases.length && <>
        <Heading stats={stats}>{_(msg`Top Albums`)}</Heading>
        <ReleaseChart releases={stats.data.releases} topArtistNames={topArtistNames} />
      </>}
      <Heading stats={topListener}>{_(msg`Recent Listens`)}</Heading>
      <State loading={recent.isPending} error={recent.isError} empty={recent.data?.plays.length === 0} retry={() => void recent.refetch()} />
      {recent.data?.plays.map(play => <PlayRow key={play.uri} play={play} topArtistNames={topArtistNames} hideListener />)}
    </DetailScroll>
  );
}

function ProfileListeningStatus({ did, status }: { did: string; status: ListeningStatus }) {
  const { _ } = useLingui();
  const reference = status.listeningAlongWith !== did ? status.listeningAlongWith : undefined;
  const linked = useCurrentListeningStatus(reference);
  const friend = useActorProfile(reference);
  const item = linked.data && linked.data.listeningAlongWith !== did && Date.parse(linked.data.expiry) > linked.dataUpdatedAt ? linked.data.item : status.item;
  return <View style={[a.px_lg, a.py_md, a.gap_sm]}>
    <AppText variant="headline">{_(msg`Listening now`)}</AppText>
    <View style={[a.flex_row, a.items_center, a.gap_md]}>
      <TealArtwork size={64} track={item.trackName} artist={item.artists[0]?.artistName} release={item.releaseName} releaseMbId={item.releaseMbId} />
      <View style={[a.flex_1, a.gap_xs]}>
        <SongTitle variant="headline" song={{ id: [item.artists[0]?.artistName, item.trackName, item.releaseName].join('|'), title: item.trackName, artist: item.artists[0]?.artistName, album: item.releaseName, releaseMbId: item.releaseMbId }} />
        <ArtistCreditText names={item.artists.map(artist => artist.artistName)} />
        {friend.data && <Pressable accessibilityRole="link" onPress={() => router.push(profileHref(friend.data!.did))} style={[a.flex_row, a.items_center, a.gap_xs, { minHeight: 44 }]}>
          <Artwork person size={24} avatar={friend.data.avatar} />
          <AppText variant="caption" tone="secondary" numberOfLines={1} style={a.flex_1}>{_(msg`Listening with ${friend.data.displayName || '@' + friend.data.handle}`)}</AppText>
        </Pressable>}
      </View>
    </View>
  </View>;
}

function Stats({ plays, totalPlays, listeners, centered = false }: { plays: number; totalPlays: number; listeners?: number; centered?: boolean }) {
  const { _ } = useLingui();
  const { width, fontScale } = useWindowDimensions();
  const stacked = centered && width / fontScale < 280;
  const column = centered ? [stacked ? a.w_full : styles.flex, a.items_center, a.gap_2xs] : styles.flex;
  const textStyle = centered ? [a.w_full, a.text_center] : undefined;
  return (
    <View style={centered ? [stacked ? a.flex_col : a.flex_row, stacked ? a.gap_lg : a.gap_sm, a.px_xl, a.py_md] : styles.stats}>
      <View style={column}>
        <AppText variant="title" style={textStyle}>{plays.toLocaleString()}</AppText>
        <AppText tone="secondary" variant="caption" style={textStyle}>{_(msg`Plays`)}</AppText>
      </View>
      <View style={column}>
        <AppText variant="title" style={textStyle}>{totalPlays.toLocaleString()}</AppText>
        <AppText tone="secondary" variant="caption" style={textStyle}>{_(msg`All-time plays`)}</AppText>
      </View>
      {listeners !== undefined && <View style={column}>
        <AppText variant="title" style={textStyle}>{listeners.toLocaleString()}</AppText>
        <AppText tone="secondary" variant="caption" style={textStyle}>{_(msg`Listeners`)}</AppText>
      </View>}
    </View>
  );
}

export function SongScreen() {
  const { trackName, artist, releaseMbId, releaseName, credits, duration } = useLocalSearchParams<{ trackName: string; artist: string; releaseMbId?: string; releaseName?: string; credits?: string; duration?: string }>();
  let artistCredits: string[] | undefined;
  try {
    const parsed: unknown = credits ? JSON.parse(credits) : undefined;
    if (Array.isArray(parsed)) artistCredits = parsed.filter((item): item is string => typeof item === 'string' && !!item.trim());
  } catch { /* Older links may not include structured artist credits. */ }
  return <SignedIn>{trackName && <SongContent trackName={trackName} artist={artist || ''} releaseMbId={releaseMbId} releaseName={releaseName} artistCredits={artistCredits} playedDuration={Number(duration) || undefined} />}</SignedIn>;
}

function SongContent({ trackName, artist, releaseMbId, releaseName, artistCredits, playedDuration }: { trackName: string; artist: string; releaseMbId?: string; releaseName?: string; artistCredits?: string[]; playedDuration?: number }) {
  const { _ } = useLingui();
  const theme = useTheme();
  const { session, tealAppViewUrl } = useAccount();
  const { connection } = useConnection();
  const player = usePlayer();
  const downloads = useDownloadAction();
  const dimensions = useWindowDimensions();
  const [period, setPeriod] = useState<ChartPeriod>('all');
  const local = useLocalSong(trackName, artist, releaseName, artistCredits);
  const queryArtist = artist || local.artist;
  const stats = useCachedTealStats({
    queryKey: ['teal', session?.did, tealAppViewUrl, 'song', queryArtist, artistCredits?.[0], trackName, period],
    queryFn: ({ signal }) => getSongMusicStats(tealAppViewUrl, queryArtist!, trackName, period, artistCredits, signal),
    enabled: !!session && !!queryArtist,
  });
  const metadata = selectSongMetadata(local.candidates, releaseName || stats.data?.releaseName);
  const primaryArtist = artistCredits?.[0] || stats.data?.artist || queryArtist;
  const remoteMetadata = useTealSongMetadata(primaryArtist, trackName, releaseName, !metadata.album || !metadata.duration || !metadata.artistCredits.length || (!metadata.coverArt && !releaseMbId));
  const options = metadata.candidates;
  const match = metadata.selected;
  const size = Math.min(320, Math.max(100, dimensions.width * 0.73));
  const title = metadata.title || stats.data?.trackName || trackName;
  const displayArtist = metadata.artist || stats.data?.artist || artist;
  const hasStructuredLocalCredits = options.some(song => !!song.artists?.length);
  const remoteCredits = artistCredits?.length ? artistCredits : remoteMetadata.data?.artists;
  const individualArtists = metadata.artistCredits.length && (hasStructuredLocalCredits || !remoteCredits?.length)
    ? metadata.artistCredits : getArtistCredits({ artist: displayArtist }, remoteCredits);
  const album = metadata.album || releaseName || remoteMetadata.data?.releaseName || stats.data?.releaseName;
  const coverMbId = metadata.releaseMbId || releaseMbId || remoteMetadata.data?.releaseMbId || remoteMetadata.data?.coverMbId || stats.data?.releaseMbId;
  const duration = metadata.duration ?? playedDuration ?? remoteMetadata.data?.duration;
  const durationLabel = duration && Number.isFinite(duration) && duration > 0 ? `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}` : undefined;
  const [artworkUri, setArtworkUri] = useState<string>();
  const downloadItems = match ? [match] : [];
  const downloadAction = downloads.action(downloadItems);
  const downloadStatus = downloads.status(downloadItems);
  return (
    <DetailScroll artworkUri={artworkUri} contentContainerStyle={[a.w_full, a.self_center, { maxWidth: 720 }, Platform.OS === 'web' && { paddingBottom: styles.screenContent.paddingBottom + tokens.space.xl }]}>
      <View style={[a.items_center, a.px_20, a.pt_2xl, a.pb_lg, a.gap_sm]}>
        <TealArtwork onArtworkChange={setArtworkUri} coverArt={metadata.coverArt} releaseMbId={coverMbId} artist={primaryArtist} track={trackName} release={album} size={size} radius={tokens.borderRadius.lg} />
        <View style={[a.w_full, a.items_center]}>
          <SongTitle accessibilityRole="header" variant="title" style={a.text_center} song={match ?? { id: [primaryArtist, trackName, album].join('|'), title, artist: primaryArtist, album, releaseMbId: coverMbId }} />
          {!!individualArtists.length && <View style={[a.w_full, a.flex_row, a.flex_wrap, a.justify_center, a.gap_md]}>
            {individualArtists.map(credit => <Pressable key={credit.id || credit.name} accessibilityRole="link" onPress={() => router.push(artistHref(credit.name, credit.id))} style={({ pressed }) => [a.justify_center, a.px_xs, a.max_w_full, { minHeight: 44, minWidth: 44, opacity: pressed ? 0.65 : 1 }]}>
              <AppText variant="headline" style={a.text_center}>{credit.name}</AppText>
            </Pressable>)}
          </View>}
          {!!(album || durationLabel) && <View style={[a.flex_row, a.flex_wrap, a.items_center, a.justify_center, a.gap_xs, a.w_full]}>
            {!!album && <Pressable accessibilityRole="link" onPress={() => router.push(releaseHref({ releaseName: album, artist: primaryArtist, releaseMbId: coverMbId, plays: 0 }, match?.albumId))} style={({ pressed }) => [a.justify_center, a.flex_shrink, a.max_w_full, { minHeight: 44, minWidth: 44, opacity: pressed ? 0.65 : 1 }]}>
              <AppText tone="secondary" variant="subheadline" style={a.text_center}>{album}</AppText>
            </Pressable>}
            {!!(album && durationLabel) && <AppText tone="secondary" variant="subheadline" accessible={false}>·</AppText>}
            {!!durationLabel && <AppText tone="secondary" variant="subheadline">{durationLabel}</AppText>}
          </View>}
        </View>
        {match ? <CollectionPlayControls disabled={!player.available || player.busy} onPlay={() => player.playCollection([match], match.id)} trailing={downloads.available && <GlassIconButton size={48} accessibilityLabel={downloadAction.label} disabled={downloadAction.disabled} onPress={downloadAction.onPress}>
          {downloadStatus === 'downloading' ? <DownloadProgress progress={downloads.progress(downloadItems)} color={theme.palette.accent} trackColor={theme.palette.separator} /> : <SymbolView name={downloadStatus === 'downloaded' ? { ios: 'checkmark', android: 'download_done', web: 'download_done' } : { ios: 'arrow.down', android: 'download', web: 'download' }} size={25} tintColor={theme.palette.text} />}
        </GlassIconButton>} /> : connection ? (
          local.query.isPending ? <ActivityIndicator color={theme.palette.accent} /> : local.query.isError ? <AppButton fullWidth label={_(msg`Retry Library Lookup`)} onPress={() => void local.query.refetch()} /> : options.length > 1 ? (
            <View style={[a.w_full, a.items_center, a.gap_sm]}>
              <AppText tone="secondary">{_(msg`Choose a version from your library`)}</AppText>
              {options.map(song => <CollectionPlayControls key={song.id} label={song.album || song.title} disabled={!player.available || player.busy} onPlay={() => player.playCollection([song], song.id)} />)}
            </View>
          ) : <AppText tone="secondary">{_(msg`Unavailable in your library`)}</AppText>
        ) : <AppText tone="secondary">{_(msg`Connect Navidrome to play this song.`)}</AppText>}
        {!!match && <View style={[a.w_full, { height: StyleSheet.hairlineWidth, backgroundColor: theme.palette.separator }]} />}
      </View>
      {!!queryArtist && <>
        <View style={[a.flex_row, a.items_center, a.gap_sm, a.justify_between, a.mx_xl, a.mt_xl]}>
          <View style={[a.flex_row, a.items_center, a.flex_shrink]}>
            <AppText accessibilityRole="header" variant="title" style={a.flex_shrink}>{_(msg`Listening stats`)}</AppText>
            <StatsWarning stats={stats} />
          </View>
          <Host fitContents ignoreSafeArea="all" seedColor={theme.palette.accent} colorScheme={theme.scheme} style={{ maxWidth: '45%', minHeight: 44 }}>
            <Picker selectedValue={period} onValueChange={setPeriod} accessibilityLabel={_(msg`Listening period`)}>
              {detailPeriods.map(item => <Picker.Item key={item.value} label={_(item.label)} value={item.value} />)}
            </Picker>
          </Host>
        </View>
        <State loading={stats.isPending} error={stats.isError && !stats.data} retry={() => void stats.refetch()} />
        {stats.data && <>
          <Stats plays={stats.data.plays} totalPlays={stats.data.totalPlays} listeners={stats.data.listenerCount} centered />
          <Heading>{_(msg`Top Listeners`)}</Heading>
          <State empty={stats.data.listeners.length === 0} />
          {stats.data.listeners.map((listener, index) => <ListenerRow key={listener.did} listener={listener} index={index} />)}
        </>}
      </>}
    </DetailScroll>
  );
}

export function ArtistCatalogRows({ artist, tracks, releases, localSongs, localAlbums, loading, albums = false }: {
  artist: string;
  tracks: TealTrack[];
  releases: TealRelease[];
  localSongs: NavidromeSong[];
  localAlbums: NavidromeAlbum[];
  loading: boolean;
  albums?: boolean;
}) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const remoteTracks = tracks.filter(track => !localSongs.some(song => artistKey(song.title) === artistKey(track.trackName)));
  const canonical = useCanonicalReleases(releases);
  const remoteAlbums = canonical.filter(release => !localAlbums.some(album => artistKey(album.name) === artistKey(release.releaseName)));
  const empty = albums ? !localAlbums.length && !remoteAlbums.length : !localSongs.length && !remoteTracks.length;
  return <>
    {remoteTracks.map((track, index) => <Pressable key={`${track.trackName}:${index}`} accessibilityRole="button" onPress={() => router.push(songHref(track.trackName, track.artist || artist, track.releaseMbId))} style={[styles.catalogRow, { borderBottomColor: palette.separator }]}>
      <TealArtwork artist={track.artist || artist} track={track.trackName} releaseMbId={track.releaseMbId} size={48} />
      <View style={styles.flex}>
        <SongTitle variant="headline" numberOfLines={2} song={{ id: [track.artist || artist, track.trackName, undefined].join('|'), title: track.trackName, artist: track.artist || artist, releaseMbId: track.releaseMbId }} />
        <AppText tone="secondary" variant="subheadline" numberOfLines={1}>{track.artist || artist}</AppText>
      </View>
      <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={16} />
    </Pressable>)}
    {remoteAlbums.map((release, index) => <Pressable key={`${release.releaseName}:${index}`} accessibilityRole="button" onPress={() => router.push(releaseHref({ ...release, artist: release.artist || artist }))} style={[styles.catalogRow, { borderBottomColor: palette.separator }]}>
      <TealArtwork artist={release.artist || artist} release={release.releaseName} releaseMbId={release.releaseMbId} releaseGroupMbId={release.releaseGroupMbId} size={64} />
      <AppText variant="headline" numberOfLines={2} style={styles.flex}>{release.releaseName}</AppText>
      <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={16} />
    </Pressable>)}
    {empty && (loading ? <ActivityIndicator color={palette.accent} /> : <AppText tone="secondary">{albums ? _(msg`No albums available`) : _(msg`Popular songs aren’t available for this artist.`)}</AppText>)}
  </>;
}

export function useArtistRankings(artist: string, period: ChartPeriod, enabled = true, release?: string) {
  const { session, tealAppViewUrl } = useAccount();
  return useCachedTealStats({
    queryKey: ['teal', session?.did, tealAppViewUrl, 'artist', artist, period, release],
    queryFn: ({ signal }) => getMusicStats(tealAppViewUrl, artist, undefined, period, signal, release),
    enabled: !!artist && enabled,
  });
}

export function ArtistOverviewStats({ stats, listenerRank }: { stats: ReturnType<typeof useArtistRankings>; listenerRank: number }) {
  const { _ } = useLingui();
  return (
    <View style={[a.w_full, a.gap_sm, a.py_md]}>
      <View style={[a.flex_row, a.items_center]}>
        <AppText variant="headline" accessibilityRole="header">{_(msg`teal.fm`)}</AppText>
        <StatsWarning stats={stats} />
      </View>
      <State loading={stats.isPending} error={stats.isError && !stats.data} retry={() => void stats.refetch()} />
      {stats.data && <View style={[a.flex_row, a.gap_md]}>
        <View style={a.flex_1}>
          <AppText variant="title">{stats.data.totalPlays.toLocaleString()}</AppText>
          <AppText tone="secondary" variant="caption">{_(msg`All-time plays`)}</AppText>
        </View>
        <View style={a.flex_1}>
          <AppText variant="title">{stats.data.listenerCount.toLocaleString()}</AppText>
          <AppText tone="secondary" variant="caption">{_(msg`Listeners`)}</AppText>
        </View>
        {listenerRank > 0 && <View style={a.flex_1}>
          <AppText variant="title" tone="accent">#{listenerRank.toLocaleString()}</AppText>
          <AppText tone="secondary" variant="caption">{_(msg`Your listener rank`)}</AppText>
        </View>}
      </View>}
    </View>
  );
}

export function ArtistCommunityRankings({ period, setPeriod, stats, showStats = true }: {
  period: ChartPeriod;
  setPeriod: (period: ChartPeriod) => void;
  stats: ReturnType<typeof useArtistRankings>;
  showStats?: boolean;
}) {
  const { _ } = useLingui();
  return (
    <View style={styles.communityRankings}>
      <Heading stats={stats}>{showStats ? _(msg`teal.fm`) : _(msg`Top Listeners`)}</Heading>
      <Filter period={period} setPeriod={setPeriod} />
      <State loading={stats.isPending} error={stats.isError && !stats.data} retry={() => void stats.refetch()} />
      {stats.data && <>
        {showStats && <>
          <Stats plays={stats.data.plays} totalPlays={stats.data.totalPlays} listeners={stats.data.listenerCount} />
          <Heading>{_(msg`Top Listeners`)}</Heading>
        </>}
        <State empty={stats.data.listeners.length === 0} />
        {stats.data.listeners.map((listener, index) => <ListenerRow key={listener.did} listener={listener} index={index} />)}
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  screenContent: { paddingBottom: 150 },
  heading: { marginHorizontal: 20, marginTop: 24, marginBottom: 12 },
  filter: { paddingHorizontal: 16, gap: 4, paddingVertical: 6 },
  filterButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 22 },
  state: { marginHorizontal: 20, marginVertical: 16, gap: 12, alignItems: 'flex-start' },
  signInPanel: { alignSelf: 'center', width: '100%', maxWidth: 420, paddingHorizontal: 28, paddingTop: 24, paddingBottom: 24, gap: 14, alignItems: 'center' },
  communitySymbol: { width: 84, height: 84, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  centered: { textAlign: 'center' },
  featureList: { alignSelf: 'stretch', gap: 16, paddingVertical: 12 },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 28 },
  signInForm: { alignSelf: 'stretch', gap: 10 },
  signInInput: { minHeight: 50, fontSize: 17, paddingHorizontal: 14, paddingVertical: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  profileAccess: { marginHorizontal: 20, marginVertical: 12, padding: 14, borderRadius: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  chart: { paddingHorizontal: 20, gap: 14 },
  trackCard: { width: 146, gap: 4, paddingBottom: 6 },
  rankRow: { marginHorizontal: 20, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  rank: { width: 24, textAlign: 'center' },
  playRow: { marginHorizontal: 20, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  songLink: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10 },
  listenerLink: { flexDirection: 'row', minHeight: 44, marginLeft: 58, alignItems: 'center', gap: 8 },
  profileHeader: { alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingVertical: 24 },
  description: { textAlign: 'center' },
  catalogRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  communityRankings: { marginHorizontal: -20, marginTop: 16 },
  stats: { flexDirection: 'row', paddingHorizontal: 20, gap: 12, paddingVertical: 20 },
});
