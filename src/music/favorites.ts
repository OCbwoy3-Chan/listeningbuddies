import { createMMKV, type MMKV } from 'react-native-mmkv';
import { mergeSongs, resolveRecording } from './recordings';
import { availableCopies, copiesOf, isApple, provider, rawId, serverFor, legacySource, withSource } from './sources';
import { setSongFavorite as writeStar, type NavidromeSong as Song, type NavidromeConnection as Connection } from './subsonic';

let store: MMKV | undefined;
const storage = () => store ??= createMMKV({ id: 'listeningbuddies.favorites' });
const pendingKey = (id: string) => 'pending.' + id;
const localKey = (id: string) => 'local.' + id;

export function withFavorite(song: Song) {
  const db = storage();
  for (const copy of copiesOf(song)) {
    const value = db.getBoolean(pendingKey(copy.id));
    if (value !== undefined) return { ...song, starred: value ? song.starred ?? 'pending' : undefined };
    if (db.contains(localKey(copy.id))) return { ...song, starred: 'local' };
  }
  return song;
}

export function favoriteSongs(c: Connection, results: Song[]) {
  const db = storage();
  const saved = db.getAllKeys().filter(key => key.startsWith('local.')).flatMap(key => {
    try {
      const song = JSON.parse(db.getString(key) ?? 'null') as Song | null;
      return song && availableCopies(c, song).length ? [song] : [];
    } catch { return []; }
  });
  return mergeSongs([...results, ...saved]).map(withFavorite).filter(song => song.starred);
}

const running = new Map<string, Promise<void>>();
async function flush(c: Connection, id: string) {
  if (running.has(id)) return running.get(id);
  const db = storage();
  const key = pendingKey(id);
  const work = (async () => {
    while (db.contains(key)) {
      const value = db.getBoolean(key);
      if (value === undefined) break;
      await writeStar(serverFor(c, id), rawId(id), value);
      if (db.getBoolean(key) === value) {
        db.remove(key);
        db.remove(localKey(id));
      }
    }
  })();
  running.set(id, work);
  try { await work; } finally { running.delete(id); }
}

export async function retryFavorites(c: Connection) {
  const db = storage();
  const ids = db.getAllKeys().filter(key => key.startsWith('pending.')).map(key => key.slice(8));
  await Promise.allSettled(ids.filter(id => c.library?.servers.has(provider(id))).map(id => flush(c, id)));
}

export async function setSongFavorite(c: Connection, song: Song, favorite: boolean) {
  if (!c.library) return writeStar(c, song.id, favorite);
  const original = provider(song.id) ? song : withSource(legacySource(c), song);
  const resolved = await resolveRecording(c, original);
  const db = storage();
  const writes = [];
  for (const copy of availableCopies(c, resolved)) {
    // An Apple star stays app-local until both remote operations are supported.
    if (favorite) db.set(localKey(copy.id), JSON.stringify({ ...copy, starred: new Date().toISOString() }));
    else db.remove(localKey(copy.id));
    if (isApple(copy.id)) continue;
    db.set(pendingKey(copy.id), favorite);
    writes.push(flush(c, copy.id));
  }
  await Promise.allSettled(writes);
}
