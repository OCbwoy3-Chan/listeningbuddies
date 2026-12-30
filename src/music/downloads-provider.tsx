import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { Alert } from 'react-native';

import { useConnection } from './connection-provider';
import { downloadSong, listDownloads, nativeDownloadsSupported, removeDownload } from './downloads';
import type { NavidromeConnection, NavidromeSong } from './navidrome';

type DownloadsContext = {
  available: boolean;
  songs: NavidromeSong[];
  busy: boolean;
  status: (songs: NavidromeSong[]) => 'downloaded' | 'downloading' | 'available';
  progress: (songs: NavidromeSong[]) => number;
  download: (songs: NavidromeSong[]) => void;
  cancel: () => void;
  remove: (songs: NavidromeSong[]) => void;
};
const Context = createContext<DownloadsContext>({ available: false, songs: [], busy: false, status: () => 'available', progress: () => 0, download: () => {}, cancel: () => {}, remove: () => {} });

export function DownloadsProvider({ children }: PropsWithChildren) {
  const { connection } = useConnection();
  const { _ } = useLingui();
  const [loaded, setLoaded] = useState<{ connection: NavidromeConnection; songs: NavidromeSong[] } | null>(null);
  const [fractions, setFractions] = useState<Record<string, number>>({});
  const [pending, setPending] = useState<string[]>([]);
  const available = !!connection && loaded?.connection === connection;
  const songs = available ? loaded.songs : [];
  const job = useRef<AbortController | null>(null);
  const removing = useRef(false);
  const active = useRef(connection);
  useEffect(() => {
    active.current = connection;
    if (!connection || !nativeDownloadsSupported) return;
    let live = true;
    void listDownloads(connection).then((saved) => { if (live) { setLoaded({ connection, songs: saved }); setPending([]); } }).catch(() => {});
    return () => { live = false; job.current?.abort(); job.current = null; };
  }, [connection]);
  const downloaded = new Set(songs.map((song) => song.id));
  const status = (items: NavidromeSong[]) => available && !removing.current && items.some((song) => pending.includes(song.id)) ? 'downloading' : items.length && items.every((song) => downloaded.has(song.id)) ? 'downloaded' : 'available';
  const progress = (items: NavidromeSong[]) => {
    const unique = [...new Map(items.map((song) => [song.id, song])).values()];
    const total = unique.reduce((sum, song) => sum + (song.size || 1), 0);
    return total ? unique.reduce((sum, song) => sum + (song.size || 1) * (downloaded.has(song.id) ? 1 : fractions[song.id] ?? 0), 0) / total : 0;
  };
  async function change(items: NavidromeSong[], remove: boolean) {
    if (!connection || !available || job.current) return;
    const unique = [...new Map(items.map((song) => [song.id, song])).values()].filter((song) => remove === downloaded.has(song.id));
    if (!unique.length) return;
    const controller = new AbortController();
    job.current = controller;
    removing.current = remove;
    setPending(unique.map((song) => song.id));
    setFractions({});
    let failures = 0;
    try {
      for (const song of unique) {
        if (controller.signal.aborted) break;
        try {
          if (remove) await removeDownload(connection, song);
          else await downloadSong(connection, song, controller.signal, (fraction) => {
            if (!controller.signal.aborted && job.current === controller) setFractions((previous) => ({ ...previous, [song.id]: fraction }));
          });
          if (active.current === connection) {
            setLoaded((previous) => previous?.connection === connection ? { ...previous, songs: remove ? previous.songs.filter((item) => item.id !== song.id) : [...previous.songs.filter((item) => item.id !== song.id), song] } : previous);
          }
        } catch { failures++; }
        if (!controller.signal.aborted && active.current === connection) setPending((ids) => ids.filter((id) => id !== song.id));
      }
      if (failures && !controller.signal.aborted) Alert.alert(remove ? _(msg`Could not remove all downloads`) : _(msg`Some downloads failed`), _(msg`Check your Navidrome connection and available storage.`));
    } finally {
      if (job.current === controller) { job.current = null; setPending([]); }
    }
  }
  return <Context.Provider value={{ available, songs, busy: available && pending.length > 0, status, progress, cancel: () => { if (!removing.current) job.current?.abort(); }, download: (items) => void change(items, false), remove: (items) => void change(items, true) }}>{children}</Context.Provider>;
}
export function useDownloads() { return useContext(Context); }
