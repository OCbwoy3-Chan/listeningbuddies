import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Alert } from 'react-native';
import { useDownloads } from '@/music/downloads-provider';
import type { NavidromeSong } from '@/music/navidrome';
import type { TrackAction } from './track-menu';

export function useDownloadAction() {
  const { _ } = useLingui();
  const downloads = useDownloads();
  return { ...downloads, action(items: NavidromeSong[]): TrackAction {
    const status = downloads.status(items);
    return {
      label: status === 'downloaded' ? _(msg`Remove Download`) : status === 'downloading' ? _(msg`Cancel Download`) : _(msg`Download`),
      icon: status === 'downloaded' ? 'checkmark.circle.fill' : status === 'downloading' ? 'arrow.down.circle' : 'arrow.down.circle.fill',
      disabled: !downloads.canDownload(items) || (downloads.busy && status !== 'downloading'),
      onPress: () => {
        if (status === 'downloading') downloads.cancel();
        else if (status === 'downloaded') Alert.alert(_(msg`Remove Download`), _(msg`Remove the offline files from this device?`), [
          { text: _(msg`Cancel`), style: 'cancel' }, { text: _(msg`Remove Download`), style: 'destructive', onPress: () => downloads.remove(items) },
        ]);
        else downloads.download(items);
      },
    };
  } };
}
