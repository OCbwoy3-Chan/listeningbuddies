import { Directory, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { createMMKV, type MMKV } from 'react-native-mmkv';

import { getStorage } from '@/auth/session-storage';
import { clearArtworkColors } from './artwork-colors';

let store: MMKV | undefined;
const cache = () => store ??= createMMKV({ id: 'listeningbuddies.recordings' });
const appleArtwork = () => new Directory(Paths.cache, 'apple-artwork-v1');
const playback = () => new Directory(Paths.cache, 'playback-music-v1');
const pending = new Map<string, Promise<unknown>>();
const memory = new Map<string, { value: unknown; expires: number }>();
let generation = 0;

export function cached<T>(key: string): T | undefined {
  try {
    const data = JSON.parse(cache().getString(key) ?? 'null');
    if (data?.expires > Date.now()) return data.value;
    if (data) cache().remove(key);
  } catch { /* Rebuild unavailable or damaged cache entries on demand. */ }
}

export function remember<T>(key: string, value: T, hours = 24 * 14) {
  try {
    cache().set(key, JSON.stringify({ value, expires: Date.now() + hours * 3600000 }));
  } catch { /* Library reads shouldn't depend on a working cache. */ }
}

export async function memoryLookup<T>(key: string, load: () => Promise<T>): Promise<T> {
  const saved = memory.get(key);
  if (saved && saved.expires > Date.now()) return saved.value as T;
  const existing = pending.get(key);
  if (existing) return existing as Promise<T>;
  const run = generation;
  const task = load().then(value => {
    if (run === generation) {
      memory.delete(key);
      memory.set(key, { value, expires: Date.now() + 15 * 60_000 });
      if (memory.size > 256) memory.delete(memory.keys().next().value!);
    }
    return value;
  });
  pending.set(key, task);
  try { return await task; }
  finally { if (pending.get(key) === task) pending.delete(key); }
}

export async function lookup<T>(key: string, fetchValue: () => Promise<T | null>, signal?: AbortSignal): Promise<T | null> {
  const saved = cached<T | null>(key);
  if (saved !== undefined) return saved;
  const existing = pending.get(key);
  if (existing && !signal) return existing as Promise<T | null>;
  const run = generation;
  const task = fetchValue().then(value => {
    if (run === generation && !signal?.aborted) remember(key, value, value === null ? 12 : 168);
    return value;
  });
  if (!signal) pending.set(key, task);
  try { return await task; }
  finally { if (pending.get(key) === task) pending.delete(key); }
}

export async function musicCacheBytes() {
  const directory = playback();
  const artwork = appleArtwork();
  return (directory.exists ? directory.size ?? 0 : 0) + (artwork.exists ? artwork.size ?? 0 : 0) + (cache().length ? cache().byteSize : 0);
}

export async function clearMusicCaches() {
  generation++;
  pending.clear();
  memory.clear();
  cache().clearAll();
  cache().trim();
  clearArtworkColors();
  const storage = getStorage();
  for (const key of storage.getAllKeys()) if (key.startsWith('home.mix.')) storage.remove(key);
  const directory = playback();
  if (directory.exists) directory.delete();
  const artwork = appleArtwork();
  if (artwork.exists) artwork.delete();
  await Promise.all([Image.clearMemoryCache(), Image.clearDiskCache()]);
}
