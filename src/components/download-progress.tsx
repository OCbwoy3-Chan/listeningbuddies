import { View } from 'react-native';

// Clip two rotating semicircular strokes to reveal a continuous clockwise ring.
export function DownloadProgress({ progress, color, trackColor, size = 25 }: {
  progress: number;
  color: string;
  trackColor: string;
  size?: number;
}) {
  const value = Math.max(0, Math.min(1, progress));
  const half = size / 2;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
      style={{ width: size, height: size, borderRadius: half, borderWidth: 2, borderColor: trackColor, alignItems: 'center', justifyContent: 'center' }}>
      {[0, 1].map((index) => (
        <View key={index} style={{ position: 'absolute', top: -2, left: index === 0 ? half - 2 : -2, width: half, height: size, overflow: 'hidden' }}>
          <View style={{ position: 'absolute', left: index === 0 ? -half : 0, width: size, height: size, borderRadius: half, borderWidth: 2,
            borderTopColor: color, borderRightColor: color, borderBottomColor: 'transparent', borderLeftColor: 'transparent',
            transform: [{ rotate: `${-135 + index * 180 + Math.min(180, Math.max(0, value * 360 - index * 180))}deg` }] }} />
        </View>
      ))}
      <View style={{ width: size * 0.28, height: size * 0.28, borderRadius: 2, backgroundColor: color }} />
    </View>
  );
}
