import { Link } from 'expo-router';
import { Platform, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { MediaMenuPreview } from './media-menu-preview';
import { usePinActions } from './pin-actions';
import type { PinMenuProps } from './pin-menu-types';

export default function PinContextMenu({ item, pinned, children, onPress, disabled, style, search }: PinMenuProps) {
  const actions = usePinActions(item);
  const reduced = useReducedMotion();
  const { width, fontScale } = useWindowDimensions();
  const previewWidth = Math.min(320, width - 32);
  const current = actions.options.find(option => option.value === actions.tapAction);
  return <Link href={actions.href(search)} push asChild onPress={event => {
    if (disabled) { event.preventDefault(); return; }
    if (pinned && !actions.selected && actions.tapAction !== 'open') { event.preventDefault(); void actions.playback(actions.tapAction); }
    else if (onPress) { event.preventDefault(); onPress(); }
  }}>
    <Link.Trigger><Pressable accessibilityRole="button" accessibilityLabel={item.name} accessibilityState={{ disabled, selected: pinned && actions.selected }} style={StyleSheet.flatten(style)}>{children(node => reduced || Number.parseInt(String(Platform.Version), 10) < 18 ? node : <Link.AppleZoom>{node}</Link.AppleZoom>)}</Pressable></Link.Trigger>
    <Link.Preview style={{ width: previewWidth, height: Math.max(124, 92 * fontScale) }}>
      <MediaMenuPreview item={item} />
    </Link.Preview>
    <Link.Menu>
      {pinned && <Link.Menu inline>{actions.playActions.map(action => <Link.MenuAction key={action.label} icon={action.icon} disabled={action.disabled} onPress={action.onPress}>{action.label}</Link.MenuAction>)}</Link.Menu>}
      {pinned && <Link.Menu title="Tap Action" subtitle={current?.label} icon="hand.tap">{actions.options.map(option => <Link.MenuAction key={option.value} icon={option.icon} isOn={actions.tapAction === option.value} onPress={() => actions.setTap(option.value)}>{option.label}</Link.MenuAction>)}</Link.Menu>}
      <Link.Menu inline><Link.MenuAction icon={actions.toggle.icon} subtitle={actions.toggle.subtitle} disabled={actions.toggle.disabled} onPress={actions.toggle.onPress}>{actions.toggle.label}</Link.MenuAction></Link.Menu>
    </Link.Menu>
  </Link>;
}


