import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import type { ButtonProps } from '@expo/ui/swift-ui';

import { ChoiceSheet } from './choice-sheet';
import { AppText } from './ui';

export type TrackAction = { label: string; subtitle?: string; icon: NonNullable<ButtonProps['systemImage']>; onPress: () => void; disabled?: boolean };
export type TrackMenuProps = { groups: TrackAction[][]; triggerText?: string; tintColor?: string; menuColorScheme?: 'light' | 'dark'; title?: string; triggerIcon?: TrackAction['icon'] };

export default function TrackMenu({ groups, triggerText, tintColor = '#FFFFFF', title, triggerIcon = 'ellipsis' }: TrackMenuProps) {
  const { _ } = useLingui();
  const [open, setOpen] = useState(false);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={triggerText ?? title ?? _(msg`More options`)} onPress={() => setOpen(true)} style={triggerText ? styles.textButton : styles.button}>
      {triggerText ? <AppText numberOfLines={2} style={styles.artist}>{triggerText}</AppText> :
        <SymbolView name={{ ios: triggerIcon, android: triggerIcon === 'ellipsis' ? 'more_horiz' : 'sort', web: triggerIcon === 'ellipsis' ? 'more_horiz' : 'sort' }} size={23} tintColor={tintColor} />}
    </Pressable>
    <ChoiceSheet visible={open} title={title ?? _(msg`Song options`)} onClose={() => setOpen(false)} actions={groups.flat()} />
  </>;
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  textButton: { minHeight: 44, justifyContent: 'center' },
  artist: { fontSize: 19, lineHeight: 23, color: '#D5C7EE' },
});
