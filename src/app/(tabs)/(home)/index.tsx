import { TabScroll } from '@/components/tab-scroll';
import { router, type Href } from 'expo-router';
import { ActivityIndicator, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { atoms as a, useTheme } from '@/alf';
import { MusicScreenHeader } from '@/components/music-screen';
import { AppButton, AppText } from '@/components/ui';
import { CollectionTile, FeaturedCollection, HomeRail, HomeSection, MixArtwork } from '@/components/home-shelves';
import { pageMessages } from '@/i18n/messages';
import { accountHref } from '@/navigation/routes';
import { useConnection } from '@/music/connection-provider';
import { usePlayer } from '@/music/player-provider';
import { mixIds, mixNames, useHomeRecommendations, type MixId } from '@/music/home-recommendations';
import { useAccountProfile } from '@/auth/profile';

export default function HomeScreen() {
  const { palette } = useTheme();
  const { width } = useWindowDimensions();
  const { connection, loading } = useConnection();
  const player = usePlayer();
  const recommendations = useHomeRecommendations();
  const profile = useAccountProfile();
  const name = profile.data?.displayName?.trim() || connection?.username;
  const stationName = name ? name + '’s Station' : mixNames.station;
  const featuredWidth = Math.min(290, Math.round(width * .65));
  const tileWidth = Math.min(180, Math.round(width * .39));
  const data = recommendations.data;

  function openMix(id: MixId) {
    if (id === 'station' && data?.mixes.station.length) {
      player.playCollection(data.mixes.station, undefined, true, { id: 'home:station', name: stationName });
    } else {
      router.push({ pathname: '/(tabs)/(home)/mix', params: { id } } as Href);
    }
  }

  return <TabScroll><ScrollView style={[a.flex_1, { backgroundColor: palette.background }]} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[a.pb_2xl, Platform.OS === 'web' && { paddingBottom: 164 }]}>
    <MusicScreenHeader title={pageMessages.home} />
    {loading || (connection && recommendations.isPending) ? <ActivityIndicator color={palette.accent} style={a.m_xl} />
      : !connection ? <View style={[a.m_xl, a.p_lg, a.gap_md, a.rounded_xl, { backgroundColor: palette.surface }]}>
        <AppText variant="title">Your music lives here</AppText>
        <AppText tone="secondary">Connect a music source to explore your library.</AppText>
        <AppButton label="Connect Music Source" onPress={() => router.push(accountHref)} />
      </View> : recommendations.isError ? <View style={[a.m_xl, a.gap_md]}>
        <AppText tone="secondary">Could not load your library.</AppText>
        <AppButton label="Try again" onPress={() => void recommendations.refetch()} />
      </View> : data && <>
        {!!data.mixes.station.length && <HomeSection title="Top Picks for You">
          <HomeRail snap={featuredWidth}>
            <Pressable accessibilityRole="button" accessibilityLabel={stationName} disabled={!player.available || player.busy} onPress={() => openMix('station')}>
              <MixArtwork id="station" title={stationName} subtitle="Your personal radio" width={featuredWidth} />
            </Pressable>
            {recommendations.recent.slice(0, 3).map(item => <FeaturedCollection key={item.kind + item.id} item={item} width={featuredWidth} label="Listen Again" />)}
            {data.newest.slice(0, 4).map(item => <FeaturedCollection key={item.id} item={item} width={featuredWidth} label="New in Your Library" />)}
            {!!data.mixes.rotation.length && <Pressable accessibilityRole="button" onPress={() => openMix('rotation')}><MixArtwork id="rotation" title={mixNames.rotation} subtitle="Made for You" width={featuredWidth} /></Pressable>}
          </HomeRail>
        </HomeSection>}
        {!!recommendations.recent.length && <HomeSection title="Recently Played" onPress={() => router.push('/(tabs)/(home)/recent' as Href)}>
          <HomeRail>{recommendations.recent.slice(0, 20).map(item => <CollectionTile key={item.kind + item.id} item={item} width={tileWidth} />)}</HomeRail>
        </HomeSection>}
        {!!data.recommendations.length && <HomeSection title={data.artist ? data.artist + ' Fans Like' : 'Discover More'}>
          <HomeRail>{data.recommendations.map(item => <CollectionTile key={item.kind + item.id} item={item} width={tileWidth} />)}</HomeRail>
        </HomeSection>}
        {!!mixIds.some(id => data.mixes[id].length) && <HomeSection title="Playlists Made for You">
          <HomeRail snap={featuredWidth}>{mixIds.filter(id => data.mixes[id].length).map(id => <Pressable key={id} accessibilityRole="button" onPress={() => openMix(id)}>
            <MixArtwork id={id} title={mixNames[id]} width={featuredWidth} subtitle={[...new Set(data.mixes[id].map(song => song.artist).filter(Boolean))].slice(0, 4).join(', ')} />
          </Pressable>)}</HomeRail>
        </HomeSection>}
        {!data.mixes.station.length && <AppText tone="secondary" style={a.m_xl}>Your music library is empty.</AppText>}
      </>}
  </ScrollView></TabScroll>;
}
