import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Platform, View, type PressableProps } from 'react-native';
import { AppText } from '../ui';
import { PinnedArtwork } from './pinned-artwork';
import { ChoiceSheet } from '../choice-sheet';
import { openLabel, usePinActions } from './pin-actions';
import type { PinMenuProps } from './pin-menu-types';
export default function PinContextMenu({ item, pinned, children, onPress, disabled, style, search }: PinMenuProps) {
  const actions = usePinActions(item);
  const [menu, setMenu] = useState<'main' | 'tap' | null>(null);
  const open = () => setMenu('main');
  const webEvents: Partial<PressableProps> & { onContextMenu?: (event: { preventDefault: () => void }) => void } = Platform.OS === 'web' ? { onContextMenu: (event: { preventDefault: () => void }) => { event.preventDefault(); open(); }, onKeyDown: (event) => { if (event.nativeEvent.key === 'ContextMenu' || (event.nativeEvent.shiftKey && event.nativeEvent.key === 'F10')) { event.preventDefault(); open(); } } } : {};
  const current = actions.options.find(option => option.value === actions.tapAction);
  return <><Pressable {...webEvents} accessibilityRole="button" accessibilityLabel={item.name} accessibilityState={{ disabled, selected: pinned && actions.selected }} accessibilityActions={[{ name: 'options', label: 'Show options' }]} onAccessibilityAction={open} onLongPress={open} style={style} onPress={() => {
    if (disabled) return;
    if (pinned && !actions.selected && actions.tapAction !== 'open') void actions.playback(actions.tapAction);
    else if (onPress) onPress();
    else router.push(actions.href(search));
  }}>{children(node => node)}</Pressable>
  <ChoiceSheet visible={menu !== null} title={menu === 'tap' ? 'Tap Action' : item.name} onClose={() => setMenu(null)} actions={menu === 'tap' ? actions.options.map(option => ({ label: option.label, subtitle: option.value === actions.tapAction ? 'Selected' : undefined, onPress: () => actions.setTap(option.value) })) : [...(pinned ? [...actions.playActions, { label: 'Tap Action', subtitle: current?.label, onPress: () => setMenu('tap') }] : []), actions.toggle]}>{menu === 'main' && <Pressable accessibilityRole="button" accessibilityLabel={openLabel(item)} onPress={() => { setMenu(null); router.push(actions.href(search)); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8 }}><PinnedArtwork item={item} size={80} /><View style={{ flex: 1 }}><AppText variant="headline">{item.name}</AppText>{!!item.subtitle && <AppText tone="secondary">{item.subtitle}</AppText>}{!!item.album && <AppText tone="secondary">{item.album}</AppText>}</View></Pressable>}</ChoiceSheet></>;
}



