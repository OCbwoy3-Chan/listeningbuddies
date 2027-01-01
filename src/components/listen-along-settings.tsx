import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useIsFocused } from 'expo-router';
import { File } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { Alert, PlatformColor, Pressable, Share, Switch, View } from 'react-native';

import { atoms as a, tokens, useTheme } from '@/alf';
import { AppText } from '@/components/ui';
import { deleteTraces, exportTrace, traceUsage } from '@/music/listen-along-activity';
import { getEnhanced, setEnhanced } from '@/music/listen-along-settings';

export function ListenAlongSettings() {
  const { _, i18n } = useLingui();
  const { palette } = useTheme();
  const focused = useIsFocused();
  const [enhanced, updateEnhanced] = useState(getEnhanced);
  const [usage, setUsage] = useState<number>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!focused || busy) return;
    let active = true;
    const refresh = () => {
      void traceUsage()
        .then(bytes => { if (active) setUsage(bytes); })
        .catch(() => { if (active) setUsage(undefined); });
    };
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [busy, focused]);

  const formattedUsage = usage === undefined
    ? _(msg`Storage unavailable`)
    : new Intl.NumberFormat(i18n.locale, {
      style: 'unit', unit: usage >= 1_000_000 ? 'megabyte' : 'kilobyte',
      maximumFractionDigits: 1,
    }).format(usage >= 1_000_000 ? usage / 1_000_000 : usage / 1000);

  async function changeMode(value: boolean) {
    updateEnhanced(value);
    try {
      await setEnhanced(value);
      updateEnhanced(getEnhanced());
    } catch {
      updateEnhanced(getEnhanced());
      Alert.alert(_(msg`Listen Along`), _(msg`Could not update the Listen Along setting. Try again.`));
    }
  }

  async function shareTrace() {
    setBusy(true);
    let file: File | undefined;
    try {
      file = new File(await exportTrace());
      await Share.share({ url: file.uri });
    } catch {
      Alert.alert(_(msg`Listen Along`), _(msg`Could not export the session trace. Try again.`));
    } finally {
      try {
        if (file?.exists) file.delete();
      } catch {
        Alert.alert(_(msg`Listen Along`), _(msg`Could not clean up the temporary export. Try Delete Traces in Settings.`));
      }
      setBusy(false);
    }
  }

  function confirmDelete() {
    Alert.alert(_(msg`Delete Traces`), _(msg`This removes local session diagnostics. Your music, downloads, listening history and settings are kept.`), [
      { text: _(msg`Cancel`), style: 'cancel' },
      { text: _(msg`Delete Traces`), style: 'destructive', onPress: () => {
        setBusy(true);
        void deleteTraces()
          .then(() => traceUsage())
          .then(setUsage)
          .catch(() => Alert.alert(_(msg`Listen Along`), _(msg`Could not delete the session traces. Try again.`)))
          .finally(() => setBusy(false));
      } },
    ]);
  }

  return (
    <View style={[a.mt_xl, a.gap_sm]}>
      <AppText accessibilityRole="header" variant="subheadline" tone="secondary" style={a.px_lg}>{_(msg`Listen Along`)}</AppText>
      <View style={[a.rounded_xl, a.overflow_hidden, { backgroundColor: palette.surface }]}>
        <View style={[a.flex_row, a.items_center, a.gap_md, a.px_lg, a.py_md]}>
          <AppText style={a.flex_1}>{_(msg`Enhanced`)}</AppText>
          <Switch value={enhanced} accessibilityLabel={_(msg`Enhanced Listen Along`)}
            onValueChange={value => void changeMode(value)} trackColor={{ true: palette.accent }} />
        </View>
        <View style={[a.mx_lg, { height: tokens.space.xs / 4, backgroundColor: palette.separator }]} />
        <Pressable accessibilityRole="button" disabled={busy || !enhanced} accessibilityState={{ disabled: busy || !enhanced }}
          onPress={() => void shareTrace()} style={({ pressed }) => [a.px_lg, a.py_lg, { opacity: pressed || busy || !enhanced ? 0.5 : 1 }]}>
          <AppText tone="accent">{_(msg`Export Session Trace`)}</AppText>
        </Pressable>
        <View style={[a.mx_lg, { height: tokens.space.xs / 4, backgroundColor: palette.separator }]} />
        <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ disabled: busy }}
          onPress={confirmDelete} style={({ pressed }) => [a.flex_row, a.items_center, a.gap_md, a.px_lg, a.py_lg, { opacity: pressed || busy ? 0.5 : 1 }]}>
          <AppText style={[a.flex_1, { color: PlatformColor('systemRed') }]}>{_(msg`Delete Traces`)}</AppText>
          <AppText tone="secondary">{formattedUsage}</AppText>
        </Pressable>
      </View>
      <AppText variant="caption" tone="secondary" style={a.px_lg}>
        {enhanced
          ? _(msg`Enhanced uses adaptive recovery and saves local diagnostics up to 5 MB. Changes take effect immediately without interrupting playback. Traces are shared only when you export them.`)
          : _(msg`Standard follows your configured source order and stops saving new diagnostics. Changes take effect immediately without interrupting playback.`)}
      </AppText>
    </View>
  );
}
