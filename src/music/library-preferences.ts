import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import type { MMKV } from 'react-native-mmkv';
import { libraryAccount } from './sources';
import { useConnection } from './connection-provider';

let store: Promise<MMKV> | undefined;
export function libraryStorage() {
  return store ??= import('react-native-mmkv')
    .then(({ createMMKV }) => createMMKV({ id: 'listeningbuddies.library' }))
    .catch((error: unknown) => { store = undefined; throw error; });
}

export function useLibraryPreference<T>(name: string, initial: T) {
  const { connection } = useConnection();
  const key = connection ? JSON.stringify([...libraryAccount(connection), name]) : null;
  const [snapshot, setSnapshot] = useState<{ key: string | null; value: T }>();

  useEffect(() => {
    if (!key) return;
    let active = true;
    async function read() {
      try {
        const raw = Platform.OS === 'web' ? localStorage.getItem(key!) : (await libraryStorage()).getString(key!);
        if (active) setSnapshot({ key, value: raw ? JSON.parse(raw) as T : initial });
      } catch {
        if (active) setSnapshot({ key, value: initial });
      }
    }
    void read();
    return () => { active = false; };
    // Initial value is only used when the account or preference changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const ready = !!key && snapshot?.key === key;
  const value = ready ? snapshot?.value ?? initial : initial;
  function update(next: T) {
    if (!key || !ready) return;
    setSnapshot({ key, value: next });
    const raw = JSON.stringify(next);
    if (Platform.OS === 'web') {
      try { localStorage.setItem(key, raw); } catch {}
    } else {
      void libraryStorage().then(mmkv => mmkv.set(key, raw)).catch(() => {});
    }
  }
  return { value, update, ready };
}

