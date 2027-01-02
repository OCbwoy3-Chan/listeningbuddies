import type { OAuthSession } from '@atproto/oauth-client-expo';

import { getStorage } from '@/auth/session-storage';
import type { ScrobbleMetadata } from '@/auth/settings';
import type { NavidromeConnection, NavidromeSong } from '@/music/navidrome';
import { enrichPlayItem, makePlayItem, playCollection as collection, type PlayRecord } from './scrobble-metadata';

const alphabet = '234567abcdefghijklmnopqrstuvwxyz';
const clockId = Math.floor(Math.random() * 32);
let lastTimestamp = 0;

// ATProto Timestamp IDs use sort-order base32 for microseconds and clock ID.
function nextKey(playedTime?: string, entryID?: string) {
  // Native Listen Along keeps an outbox across launches. A stable record key
  // makes replay after a crash between queue commit and acknowledgement safe.
  let timestamp: number;
  let clock = clockId;
  if (playedTime && entryID && /^[a-f0-9-]{36}$/i.test(entryID)) {
    const identifier = entryID.replace(/-/g, '');
    timestamp = Date.parse(playedTime) * 1000 + parseInt(identifier.slice(0, 5), 16) % 1000;
    clock = parseInt(identifier.slice(5, 8), 16) % 1024;
  } else {
    lastTimestamp = Math.max(Date.now() * 1000, lastTimestamp + 1);
    timestamp = lastTimestamp;
  }
  let prefix = '';
  for (let index = 0; index < 11; index++) {
    prefix = alphabet[timestamp % 32] + prefix;
    timestamp = Math.floor(timestamp / 32);
  }
  return prefix + alphabet[Math.floor(clock / 32)] + alphabet[clock % 32];
}

type PendingPlay = {
  key: string;
  record: PlayRecord;
  source?: { song: NavidromeSong; metadata: ScrobbleMetadata; salt?: string };
};

export async function openScrobbleQueue(did: string) {
  const storage = await getStorage();
  const storageKey = `scrobbles.v1.${did}`;
  let pending: PendingPlay[];
  try {
    const saved: unknown = JSON.parse(storage.getString(storageKey) ?? '[]');
    pending = Array.isArray(saved) ? saved : [];
  } catch {
    pending = [];
  }
  let active: AbortController | null = null;
  let lastError: string | null = null;
  let generation = 0;
  const openedAt = Date.now();

  function save(next: PendingPlay[]) {
    storage.set(storageKey, JSON.stringify(next));
    pending = next;
  }

  function stop() {
    generation++;
    active?.abort();
  }

  async function flush(session: OAuthSession, enabled: () => boolean, connection?: NavidromeConnection) {
    if (active || !enabled() || session.did !== did || !pending.length) return;
    const controller = new AbortController();
    active = controller;
    lastError = null;
    const run = generation;
    const valid = () => !controller.signal.aborted && generation === run && enabled();
    try {
      // Iterate a snapshot so a rejected record cannot block subsequent valid plays.
      for (const queued of [...pending]) {
        if (!valid()) return;
        if (!queued || typeof queued.key !== 'string' || typeof queued.record?.trackName !== 'string' || !queued.record.trackName.trim()) {
          console.warn('teal.fm skipped an invalid queued entry');
          continue;
        }
        let play = queued;
        if (play.source) {
          const { song, metadata, salt } = play.source;
          // Account restoration may precede the Navidrome connection provider.
          if (salt && !connection && Date.now() - openedAt < 15_000) continue;
          const item = await enrichPlayItem(play.record, song, metadata, salt && connection?.salt === salt ? connection : undefined, controller.signal)
            .catch(() => play.record);
          if (!valid()) return;
          play = { key: play.key, record: { ...item, $type: collection } };
          save(pending.map(item => item.key === play.key ? play : item));
        }
        const timeout = setTimeout(() => { lastError = 'Request timed out'; controller.abort(); }, 20_000);
        try {
          const response = await session.fetchHandler('/xrpc/com.atproto.repo.createRecord', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repo: did, collection, rkey: play.key, record: play.record, validate: false }),
            signal: controller.signal,
          });
          if (!valid()) return;
          if (!response.ok) {
            // A lost response can leave the record already present on the server.
            if (response.status !== 400 && response.status !== 409) {
              lastError = `HTTP ${response.status}`;
              console.warn('teal.fm scrobble upload failed', response.status);
              return;
            }
            const params = new URLSearchParams({ repo: did, collection, rkey: play.key });
            const existing = await session.fetchHandler(`/xrpc/com.atproto.repo.getRecord?${params}`, { signal: controller.signal });
            if (!valid()) return;
            if (!existing.ok) {
              lastError = `HTTP ${response.status}`;
              console.warn('teal.fm rejected a scrobble; it remains queued', response.status);
              continue;
            }
            const { value } = await existing.json();
            if (value?.playedTime !== play.record.playedTime || value?.trackName !== play.record.trackName) {
              // A rare TID collision must not hold up the queue.
              save(pending.map(item => item.key === play.key ? { ...item, key: nextKey() } : item));
              continue;
            }
          }
          if (valid()) save(pending.filter(item => item.key !== play.key));
        } finally {
          clearTimeout(timeout);
        }
      }
    } catch {
      if (generation === run) lastError = 'Network error';
      if (!controller.signal.aborted) console.warn('teal.fm could not sync queued scrobbles; retry scheduled');
      // The persisted record is retried when the account comes online again.
    } finally {
      if (active === controller) active = null;
    }
  }

  return {
    enqueue(song: NavidromeSong, playedTime: string, metadata: ScrobbleMetadata, connection?: NavidromeConnection, entryID?: string) {
      if (typeof song.title !== 'string' || !song.title.trim() || !Number.isFinite(Date.parse(playedTime))) return false;
      const record: PlayRecord = { ...makePlayItem(song, playedTime, metadata), $type: collection };
      const key = nextKey(playedTime, entryID);
      if (!pending.some(item => item.key === key)) {
        save([...pending, { key, record, source: { song, metadata, salt: connection?.salt } }]);
      }
      return true;
    },
    flush,
    get pendingCount() { return pending.length; },
    get lastError() { return lastError; },
    stop,
    clear() {
      stop();
      storage.remove(storageKey);
      pending = [];
      lastError = null;
    },
  };
}

export type ScrobbleQueue = Awaited<ReturnType<typeof openScrobbleQueue>>;
