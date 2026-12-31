import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { View } from 'react-native';
import { atoms as a, tokens, useTheme } from '@/alf';
import { useEffect } from 'react';

type Props = {
  label: string;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  onPreview: (value: number | null) => void;
};

export function IOSProgressSlider({ label, value, disabled, onChange, onPreview }: Props) {
  const { playerMetadata, playerForeground, playerTrack } = useTheme().palette;
  const width = useSharedValue(1);
  const fraction = useSharedValue(value);
  const start = useSharedValue(value);
  const active = useSharedValue(0);
  const tracking = useSharedValue(false);

  useEffect(() => {
    if (!tracking.get()) fraction.set(value);
  }, [value, fraction, tracking]);

  const gesture = Gesture.Pan().enabled(!disabled).minDistance(0)
    .onBegin(() => {
      const currentFraction = fraction.get();
      tracking.set(true);
      start.set(currentFraction);
      active.set(withSpring(1));
      scheduleOnRN(onPreview, currentFraction);
    })
    .onUpdate(event => {
      const nextFraction = Math.max(0, Math.min(1, start.get() + event.translationX / width.get()));
      fraction.set(nextFraction);
      scheduleOnRN(onPreview, nextFraction);
    })
    .onEnd(() => {
      const currentFraction = fraction.get();
      if (currentFraction !== start.get()) scheduleOnRN(onChange, currentFraction);
    })
    .onFinalize(() => {
      tracking.set(false);
      active.set(withSpring(0));
      scheduleOnRN(onPreview, null);
    });

  const track = useAnimatedStyle(() => {
    const activity = active.get();
    const height = tokens.space.xs + tokens.space._2xs + activity * tokens.space.sm;
    return {
      height,
      borderRadius: height / 2,
      transform: [{ scaleX: 1 + activity * 0.045 }],
      backgroundColor: playerTrack,
      overflow: 'hidden',
    };
  });
  const fill = useAnimatedStyle(() => ({
    width: `${fraction.get() * 100}%`,
    height: '100%',
    backgroundColor: interpolateColor(active.get(), [0, 1], [playerMetadata, playerForeground]),
  }));
  return (
    <GestureDetector gesture={gesture}>
      <View accessible accessibilityRole="adjustable" accessibilityLabel={label}
        accessibilityState={{ disabled }} accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => {
          if (!disabled) onChange(Math.max(0, Math.min(1, value + (event.nativeEvent.actionName === 'increment' ? 0.05 : -0.05))));
        }}
        onLayout={event => width.set(Math.max(1, event.nativeEvent.layout.width))}
        style={[a.justify_center, { minHeight: 44, opacity: disabled ? 0.45 : 1 }]}>
        <Animated.View pointerEvents="none" style={track}><Animated.View style={fill} /></Animated.View>
      </View>
    </GestureDetector>
  );
}
