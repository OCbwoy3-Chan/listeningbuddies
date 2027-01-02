import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react';
import { Platform, Alert } from 'react-native';
import { useConnection } from './connection-provider';
import { libraryAccount, legacySource, provider, scoped } from './sources';
import { libraryStorage } from './library-preferences';
import type { NavidromeSong } from './navidrome';

export type PinKind = 'song' | 'album' | 'artist' | 'playlist' | 'favorites';
export type TapAction = 'open' | 'play' | 'shuffle';
export type PinItem = { kind: PinKind; id: string; name: string; coverArt?: string; subtitle?: string; albumId?: string; album?: string; explicit?: boolean; catalogId?: string; duration?: number };
export type LibraryPin = PinItem & { tapAction: TapAction };
export const favoritesItem: PinItem = { kind: 'favorites', id: 'favorites', name: 'Favorite Songs' };
export const pinKey = (item: PinItem) => JSON.stringify([item.kind, item.id]);
export const songPin = (song: NavidromeSong): PinItem => ({ kind: 'song', id: song.id, name: song.title, subtitle: song.artist, coverArt: song.coverArt, albumId: song.albumId, album: song.album, explicit: song.explicit, catalogId: song.catalogId, duration: song.duration });
export const defaultTap = (item: PinItem): TapAction => item.kind === 'song' ? 'play' : 'open';
const kinds = ['song', 'album', 'artist', 'playlist', 'favorites'];
function decode(raw: string | null | undefined): LibraryPin[] {
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  const legacy = Array.isArray(parsed);
  const records = legacy ? parsed : parsed?.version === 1 ? parsed.pins : null;
  if (!Array.isArray(records)) throw new Error('Invalid pin storage');
  const pins: LibraryPin[] = [];
  for (const record of records) {
    if (!record || !kinds.includes(record.kind) || typeof record.id !== 'string' || !record.id || typeof record.name !== 'string' || !record.name) continue;
    const item: PinItem = { kind: record.kind, id: record.kind === 'favorites' ? favoritesItem.id : record.id, name: record.kind === 'favorites' ? favoritesItem.name : record.name };
    for (const field of ['subtitle', 'albumId', 'album', 'catalogId'] as const) if (typeof record[field] === 'string') item[field] = record[field];
    if (typeof record.explicit === 'boolean') item.explicit = record.explicit;
    if (typeof record.duration === 'number' && Number.isFinite(record.duration)) item.duration = record.duration;
    if (typeof record.coverArt === 'string' && !/^https?:|^file:|[?&#]/i.test(record.coverArt)) item.coverArt = record.coverArt;
    const tapAction = legacy ? 'open' : record.tapAction === 'play' || (record.tapAction === 'shuffle' && item.kind !== 'song') || record.tapAction === 'open' ? record.tapAction : defaultTap(item);
    if (!pins.some(pin => pinKey(pin) === pinKey(item))) pins.push({ ...item, tapAction });
    if (pins.length === 6) break;
  }
  return pins;
}

type PinState = { pins: LibraryPin[]; ready: boolean; toggle: (item: PinItem, pinned: boolean) => void; setTap: (item: PinItem, tapAction: TapAction) => void; reorder: (keys: string[]) => void };
const Context = createContext<PinState | null>(null);
export function LibraryPinsProvider({ children }: PropsWithChildren) {
  const { connection } = useConnection();
  const key = connection ? JSON.stringify([...libraryAccount(connection), 'pins']) : null;
  const [snapshot, setSnapshot] = useState<{ key: string; pins: LibraryPin[] }>();
  const current = useRef(snapshot);
  const activeKey = useRef(key);
  useLayoutEffect(() => { activeKey.current = key; }, [key]);
  const writes = useRef(Promise.resolve());
  function persist(account: string, pins: LibraryPin[]) {
    const raw = JSON.stringify({ version: 1, pins });
    writes.current = writes.current.catch(() => {}).then(async () => {
      if (Platform.OS === 'web') localStorage.setItem(account, raw);
      else (await libraryStorage()).set(account, raw);
    }).catch(() => { Alert.alert('Could not save library pins'); });
  }
  useEffect(() => {
    if (!key) return;
    let active = true;
    void (async () => {
      try {
        await writes.current;
        const raw = Platform.OS === 'web' ? localStorage.getItem(key) : (await libraryStorage()).getString(key);
        const pins = decode(raw);
        if (connection?.library) {
          const scope = (id: string) => provider(id) ? id : scoped(legacySource(connection), id);
          for (const pin of pins) {
            if (pin.kind === 'favorites') continue;
            pin.id = scope(pin.id);
            if (pin.albumId) pin.albumId = scope(pin.albumId);
            if (pin.coverArt) pin.coverArt = scope(pin.coverArt);
          }
          if (raw) persist(key, pins);
        }
        if (!active) return;
        const next = { key, pins };
        current.current = next;
        setSnapshot(next);
        if (raw && Array.isArray(JSON.parse(raw))) persist(key, pins);
      } catch { if (active) Alert.alert('Could not load library pins'); }
    })();
    return () => { active = false; };
  // The account key identifies the legacy source throughout the registry lifetime.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const ready = !!key && snapshot?.key === key;
  function update(transform: (pins: LibraryPin[]) => LibraryPin[]) {
    if (!ready || !key || activeKey.current !== key || current.current?.key !== key) return;
    const pins = transform(current.current.pins);
    if (pins === current.current.pins) return;
    current.current = { key, pins };
    setSnapshot(current.current);
    persist(key, pins);
  }
  const toggle = (item: PinItem, pinned: boolean) => update(pins => { const exists = pins.some(pin => pinKey(pin) === pinKey(item)); if (!pinned) return exists ? pins.filter(pin => pinKey(pin) !== pinKey(item)) : pins; if (exists || pins.length >= 6) return pins; const clean = decode(JSON.stringify({ version: 1, pins: [{ ...item, tapAction: defaultTap(item) }] }))[0]; return clean ? [...pins, clean] : pins; });
  const setTap = (item: PinItem, tapAction: TapAction) => update(pins => pins.map(pin => pinKey(pin) === pinKey(item) && !(item.kind === "song" && tapAction === "shuffle") ? { ...pin, tapAction } : pin));
  const reorder = (keys: string[]) => update(pins => [...pins].sort((a, b) => (keys.indexOf(pinKey(a)) + 1 || Infinity) - (keys.indexOf(pinKey(b)) + 1 || Infinity)));
  return <Context.Provider value={{ pins: ready ? snapshot.pins : [], ready, toggle, setTap, reorder }}>{children}</Context.Provider>;
}
export function useLibraryPins() {
  const value = useContext(Context);
  if (!value) throw new Error('LibraryPinsProvider missing');
  return value;
}


