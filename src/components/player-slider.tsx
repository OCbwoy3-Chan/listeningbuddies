import { useRef, useState } from 'react';
import { StyleSheet, View, type GestureResponderEvent } from 'react-native';

type Props = {
  label: string;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  relative?: boolean;
  onPreview?: (value: number | null) => void;
};

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

export function PlayerSlider({ label, value, disabled, onChange, onPreview, relative = false }: Props) {
  const width = useRef(1);
  const origin = useRef(0);
  const startValue = useRef(0);
  const [draft, setDraft] = useState<number | null>(null);
  const fraction = clamp(draft ?? value);

  function fractionAt(event: GestureResponderEvent) {
    return clamp(startValue.current + (event.nativeEvent.pageX - origin.current) / width.current);
  }

  function preview(value: number | null) {
    setDraft(value);
    onPreview?.(value);
  }

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => {
        if (disabled) return;
        if (event.nativeEvent.actionName === 'increment') onChange(clamp(value + 0.05));
        if (event.nativeEvent.actionName === 'decrement') onChange(clamp(value - 0.05));
      }}
      onLayout={(event) => { width.current = Math.max(1, event.nativeEvent.layout.width); }}
      onStartShouldSetResponder={() => !disabled}
      onResponderGrant={(event) => {
        startValue.current = relative ? clamp(value) : 0;
        origin.current = event.nativeEvent.pageX - (relative ? 0 : event.nativeEvent.locationX);
        preview(fractionAt(event));
      }}
      onResponderMove={(event) => {
        const next = fractionAt(event);
        preview(next);
        if (relative) onChange(next);
      }}
      onResponderRelease={(event) => {
        preview(null);
        if (!disabled) onChange(fractionAt(event));
      }}
      onResponderTerminationRequest={() => false}
      onResponderTerminate={() => preview(null)}
      style={[styles.touchArea, disabled && { opacity: 0.45 }]}
    >
      <View pointerEvents="none" style={[styles.track, draft !== null && styles.activeTrack]}>
        <View style={[styles.fill, draft !== null && styles.activeFill, { width: `${fraction * 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  touchArea: { minHeight: 44, flexGrow: 1, justifyContent: 'center' },
  track: { height: 6, backgroundColor: '#FFFFFF38', borderRadius: 5, overflow: 'hidden' },
  activeTrack: { height: 10 },
  activeFill: { backgroundColor: '#C3A6FF' },
  fill: { height: '100%', backgroundColor: '#C5BED4', borderRadius: 5 },
});
