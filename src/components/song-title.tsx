import type { ComponentProps } from 'react';
import { useLingui } from '@lingui/react';
import { msg } from '@lingui/core/macro';
import type { NavidromeSong } from '@/music/navidrome';
import { useEnrichedSong } from '@/music/use-enriched-song';
import { AppText } from './ui';

export function SongTitle({ song, fallback, prefix = '', ...props }: Omit<ComponentProps<typeof AppText>, 'children'> & { song?: NavidromeSong | null; fallback?: string; prefix?: string }) {
  const { _ } = useLingui();
  const enriched = useEnrichedSong(song ?? undefined);
  const title = prefix + (enriched?.title || fallback || '');
  return <AppText {...props} accessibilityLabel={enriched?.explicit ? title + ', ' + _(msg`Explicit`) : title}>{title}{enriched?.explicit ? ' 🅴' : ''}</AppText>;
}
export function SongArtist({ song, ...props }: Omit<ComponentProps<typeof AppText>, 'children'> & { song: NavidromeSong }) {
  const enriched = useEnrichedSong(song);
  return <AppText {...props}>{enriched?.artist}</AppText>;
}
