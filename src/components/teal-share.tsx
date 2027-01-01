import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useState } from 'react';
import { Platform, Share } from 'react-native';
import { ChoiceSheet } from '@/components/choice-sheet';
import { AppButton, AppText } from '@/components/ui';

export function useTealShare() {
  const { _ } = useLingui();
  const [link, setLink] = useState<string>();
  function open(kind: 'track' | 'album' | 'artist', artist: string, title?: string) {
    if (!artist || (kind !== 'artist' && !title)) return;
    const url = `https://teal.fm/${kind}/${encodeURIComponent(artist)}${kind === 'artist' ? '' : `/${encodeURIComponent(title!)}`}`;
    if (Platform.OS === 'web') setLink(url);
    else void Share.share({ message: url }).catch(() => setLink(url));
  }
  return { open, dialog: <ChoiceSheet visible={!!link} title={_(msg`Share link`)} onClose={() => setLink(undefined)}>
    <AppText selectable tone="accent">{link}</AppText>
    {Platform.OS === 'web' && <AppButton label={_(msg`Copy link`)} onPress={() => { if (link) void navigator.clipboard?.writeText(link); }} />}
  </ChoiceSheet> };
}
