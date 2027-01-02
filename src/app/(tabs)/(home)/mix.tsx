import { SongArtist, SongTitle } from '@/components/song-title';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { TabScroll } from '@/components/tab-scroll';
import { atoms as a } from '@/alf';
import { AppButton, AppText } from '@/components/ui';
import { SongArtwork } from '@/components/song-artwork';
import { MixArtwork } from '@/components/home-shelves';
import { mixNames, useHomeRecommendations, type MixId } from '@/music/home-recommendations';
import { usePlayer } from '@/music/player-provider';

export default function MixScreen() {
  const { id } = useLocalSearchParams<{ id: MixId }>();
  const { data } = useHomeRecommendations();
  const player = usePlayer();
  const { width } = useWindowDimensions();
  const key = id && id in mixNames ? id : 'rotation';
  const songs = data?.mixes[key] || [];
  const title = mixNames[key];
  const play = (songId?: string) => player.playCollection(songs, songId, !songId && key === 'station', { id: 'home:' + key, name: title });
  return <TabScroll><ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[a.px_20, a.gap_lg, a.pb_2xl]}>
    <Stack.Screen options={{ title }} />
    <View style={[a.items_center, a.gap_md]}><MixArtwork id={key} title={title} width={Math.min(width - 40, 300)} square /></View>
    <AppButton label="Play" disabled={!player.available || player.busy || !songs.length} onPress={() => play()} />
    {songs.map(song => <Pressable key={song.id} onPress={() => play(song.id)} disabled={!player.available || player.busy} accessibilityRole="button" style={[a.flex_row, a.items_center, a.gap_md]}>
      <SongArtwork song={song} coverArt={song.coverArt} size={48} />
      <View style={a.flex_1}><SongTitle variant="headline" numberOfLines={1} song={song} /><SongArtist variant="caption" tone="secondary" numberOfLines={1} song={song} /></View>
    </Pressable>)}
    {!songs.length && <AppText tone="secondary">No matching music is available yet.</AppText>}
  </ScrollView></TabScroll>;
}
