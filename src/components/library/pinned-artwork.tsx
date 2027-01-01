import { SymbolView } from 'expo-symbols';
import { View } from 'react-native';
import { useTheme } from '@/alf';
import { SongArtwork } from '../song-artwork';
import type { PinItem } from '@/music/library-pins';
export function PinnedArtwork({ item, size, radius = 9 }: { item: PinItem; size: number; radius?: number }) {
  const { palette } = useTheme();
  return item.kind === 'favorites' ? <View style={{ width: size, height: size, borderRadius: radius, backgroundColor: palette.accent, justifyContent: 'center', alignItems: 'center' }}><SymbolView name={{ ios: 'star.fill', android: 'star', web: 'star' }} size={size * 0.47} tintColor="#FFFFFF" /></View> : <SongArtwork coverArt={item.coverArt} size={size} radius={item.kind === 'artist' ? size / 2 : radius} />;
}
