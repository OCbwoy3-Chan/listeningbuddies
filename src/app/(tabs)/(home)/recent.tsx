import { ScrollView, View, useWindowDimensions } from 'react-native';
import { TabScroll } from '@/components/tab-scroll';
import { atoms as a, tokens } from '@/alf';
import { CollectionTile } from '@/components/home-shelves';
import { useHomeRecommendations } from '@/music/home-recommendations';
import { AppText } from '@/components/ui';

export default function RecentScreen() {
  const { recent } = useHomeRecommendations();
  const { width } = useWindowDimensions();
  const size = (width - 40 - tokens.space.md) / 2;
  return <TabScroll><ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[a.px_20, a.py_md, a.pb_2xl]}>
    <View style={[a.flex_row, a.flex_wrap, a.gap_md]}>{recent.map(item => <CollectionTile key={item.kind + item.id} item={item} width={size} />)}</View>
    {!recent.length && <AppText tone="secondary">Your recently played music will appear here.</AppText>}
  </ScrollView></TabScroll>;
}
