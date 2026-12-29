import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useState } from 'react';
import { Platform, Share, View } from 'react-native';

import { ChoiceSheet } from '@/components/choice-sheet';
import { AppButton, AppText } from '@/components/ui';
import { useConnection } from '@/music/connection-provider';
import { createShareLink } from '@/music/navidrome';

type ShareTarget = { id: string; label: string };
export function useNavidromeShare() {
  const { _ } = useLingui();
  const { connection } = useConnection();
  const [target, setTarget] = useState<ShareTarget | null>(null);
  const [link, setLink] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  function open(id: string, label: string) {
    if (!connection || busy) return;
    setLink(undefined); setError(false); setTarget({ id, label });
  }
  async function create() {
    if (!connection || !target || busy) return;
    setBusy(true); setError(false);
    try { setLink(await createShareLink(connection, target.id)); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  const close = () => { if (!busy) { setTarget(null); setLink(undefined); } };
  return { open, dialog: <ChoiceSheet visible={!!target} title={_(msg`Share link`)} onClose={close}>
    <View style={{ padding: 8, gap: 12 }}>
      <AppText variant="headline">{target?.label}</AppText>
      {!link ? <>
        <AppText tone="secondary">{_(msg`Anyone with this link can access the shared media for 7 days, without a Navidrome account.`)}</AppText>
        {error && <AppText tone="secondary">{_(msg`Could not create a share. Check whether sharing is enabled on your Navidrome server.`)}</AppText>}
        <AppButton fullWidth label={busy ? _(msg`Creating link…`) : _(msg`Create public link`)} disabled={busy} onPress={() => void create()} />
      </> : <>
        <AppText selectable tone="accent">{link}</AppText>
        {Platform.OS !== 'web' && <AppButton fullWidth label={_(msg`Share`)} onPress={() => { void Share.share({ message: link }).catch(() => setError(true)); }} />}
        {Platform.OS === 'web' && <AppButton fullWidth label={_(msg`Copy link`)} onPress={() => { if (navigator.clipboard) void navigator.clipboard.writeText(link).catch(() => setError(true)); else setError(true); }} />}
        {error && <AppText tone="secondary">{_(msg`Could not share the link. You can select and copy it instead.`)}</AppText>}
      </>}
    </View>
  </ChoiceSheet> };
}
