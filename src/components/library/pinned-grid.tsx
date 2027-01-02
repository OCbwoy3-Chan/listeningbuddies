import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { pinKey, useLibraryPins } from '@/music/library-pins';
import { AppText } from '../ui';
import PinContextMenu from './pin-context-menu';
import { SongTitle } from '../song-title';
import { PinnedArtwork, pinSong } from './pinned-artwork';

export function PinnedGrid() {
  const { pins } = useLibraryPins();
  const { width } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState(0);
  const size = Math.max(1, Math.floor(((containerWidth || Math.min(width, 720) - 40) - 24) / 3));
  if (!pins.length) return null;
  return <View onLayout={event => setContainerWidth(event.nativeEvent.layout.width)} style={{ width: '100%', gap: 20, marginBottom: 8 }}>
    {[pins.slice(0, 3), pins.slice(3, 6)].filter(row => row.length).map((row, index) => <View key={index} style={{ flexDirection: 'row', gap: 12 }}>
      {row.map(item => <View key={pinKey(item)} style={{ width: size, flexShrink: 0 }}>
        <PinContextMenu item={item} pinned style={{ width: size, gap: 6 }}>{artwork => <>
          {artwork(<PinnedArtwork item={item} size={size} />)}
          {item.kind === 'song' ? <SongTitle numberOfLines={1} variant="caption" song={pinSong(item)} style={{ textAlign: 'center' }} /> : <AppText numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', textAlign: 'center' }}>{item.name}</AppText>}
        </>}</PinContextMenu>
      </View>)}
    </View>)}
  </View>;
}
