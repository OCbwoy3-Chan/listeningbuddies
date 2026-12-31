import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { atoms as a, useTheme } from '@/alf';
import { AppText } from '@/components/ui';

export function CollectionPlayControls({ onPlay, disabled, label, leading, trailing }: {
  onPlay: () => void;
  disabled?: boolean;
  label?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const playLabel = label ?? _(msg`Play`);

  return (
    <View style={[a.flex_row, a.items_center, a.justify_center, a.gap_md, a.w_full, a.mt_md, a.mb_md, { maxWidth: 320 }]}>
      {leading}
      <Pressable accessibilityRole="button" accessibilityLabel={playLabel} accessibilityState={{ disabled }} disabled={disabled} onPress={onPlay} style={({ pressed }) => [a.flex_1, a.flex_row, a.items_center, a.justify_center, a.gap_sm, a.rounded_full, a.px_md, a.py_sm, { minHeight: 48, backgroundColor: palette.text, opacity: disabled ? 0.5 : pressed ? 0.75 : 1 }]}>
        <SymbolView name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }} size={20} tintColor={palette.background} accessible={false} />
        <AppText variant="headline" style={[a.flex_shrink, a.text_center, { color: palette.background }]}>{playLabel}</AppText>
      </Pressable>
      {trailing}
    </View>
  );
}
