import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { View } from 'react-native';
import { atoms as a } from '@/alf';
import { useEffect } from 'react';

type Props = {
  label: string;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  onPreview: (value: number | null) => void;
};

export function IOSProgressSlider({ label, value, disabled, onChange, onPreview }: Props) {
  const width = useSharedValue(1);
  const fraction = useSharedValue(value);
  const start = useSharedValue(value);
  const active = useSharedValue(0);
  const tracking = useSharedValue(false);

  useEffect(() => {
    if (!tracking.value) fraction.value = value;
  }, [value, fraction, tracking]);

  const gesture = Gesture.Pan().enabled(!disabled).minDistance(0)
    .onBegin(() => {
      tracking.value = true;
      start.value = fraction.value;
      active.value = withSpring(1);
      scheduleOnRN(onPreview, fraction.value);
    })
    .onUpdate(event => {
      fraction.value = Math.max(0, Math.min(1, start.value + event.translationX / width.value));
      scheduleOnRN(onPreview, fraction.value);
    })
    .onEnd(() => {
      if (fraction.value !== start.value) scheduleOnRN(onChange, fraction.value);
    })
    .onFinalize(() => {
      tracking.value = false;
      active.value = withSpring(0);
      scheduleOnRN(onPreview, null);
    });

  const track = useAnimatedStyle(() => ({
    height: 6 + active.value * 7,
    borderRadius: (6 + active.value * 7) / 2,
    transform: [{ scaleX: 1 + active.value * 0.045 }],
    backgroundColor: '#FFFFFF38',
    overflow: 'hidden',
  }));
  const fill = useAnimatedStyle(() => ({
    width: `${fraction.value * 100}%`,
    height: '100%',
    backgroundColor: interpolateColor(active.value, [0, 1], ['#C5BED4', '#E9DDFF']),
  }));
  return (
    <GestureDetector gesture={gesture}>
      <View accessible accessibilityRole="adjustable" accessibilityLabel={label}
        accessibilityState={{ disabled }} accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => {
          if (!disabled) onChange(Math.max(0, Math.min(1, value + (event.nativeEvent.actionName === 'increment' ? 0.05 : -0.05))));
        }}
        onLayout={event => { width.value = Math.max(1, event.nativeEvent.layout.width); }}
        style={[a.justify_center, { minHeight: 44, opacity: disabled ? 0.45 : 1 }]}>
        <Animated.View pointerEvents="none" style={track}><Animated.View style={fill} /></Animated.View>
      </View>
    </GestureDetector>
  );
}
