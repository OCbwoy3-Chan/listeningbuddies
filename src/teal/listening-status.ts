import type { OAuthSession } from '@atproto/oauth-client-expo';

import type { ScrobbleMetadata } from '@/auth/settings';
import type { NavidromeConnection, NavidromeSong } from '@/music/navidrome';
import { enrichPlayItem, makePlayItem, clientAgent, type PlayItem } from './scrobble-metadata';

const collection = 'fm.teal.actor.status';

type Desired = {
  song: NavidromeSong;
  item: PlayItem;
  metadata: ScrobbleMetadata;
  connection?: NavidromeConnection;
  enriched: boolean;
  listeningAlongWith?: string;
};

async function request(session: OAuthSession, path: `/${string}`, body?: unknown) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    return await session.fetchHandler(path, {
      ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

export function createListeningStatus(did: string) {
  let desired: Desired | null = null;
  let version = 0;
  let lastVersion = -1;
  const ownedTimes = new Set<string>();
  let expires = 0;
  let lastError: string | null = null;
  let active: Promise<void> | null = null;
  let context: { session: OAuthSession; enabled: () => boolean } | null = null;
  let enrichment: AbortController | null = null;

  async function removeOwned(session: OAuthSession) {
    if (!ownedTimes.size) return true;
    const params = new URLSearchParams({ repo: did, collection, rkey: 'self' });
    const current = await request(session, `/xrpc/com.atproto.repo.getRecord?${params}`);
    if (!current.ok) {
      if (current.status === 400 || current.status === 404) {
        const error = await current.json().catch(() => undefined);
        if (error?.error === 'RecordNotFound' || current.status === 404) return true;
      }
      return false;
    }
    const record = await current.json();
    // Another player (including another device running this app) may have
    // replaced self. Never clear a listening status that this writer didn't set.
    if (!ownedTimes.has(record.value?.time) || record.value?.item?.submissionClientAgent !== clientAgent) return true;
    const response = await request(session, '/xrpc/com.atproto.repo.deleteRecord', {
      repo: did, collection, rkey: 'self', swapRecord: record.cid,
    });
    return response.ok;
  }

  function flush(session: OAuthSession, enabled: () => boolean): Promise<void> {
    if (session.did !== did) return Promise.resolve();
    context = { session, enabled };
    if (active) return active;
    active = (async () => {
      let runVersion: number;
      do {
        runVersion = version;
        const current = desired;
        const activeContext = context;
        if (!activeContext) return;
        try {
          if (!current || !activeContext.enabled()) {
            if (await removeOwned(activeContext.session)) {
              ownedTimes.clear();
              expires = 0;
              lastVersion = runVersion;
              lastError = null;
            } else lastError = 'Could not clear status';
          } else if (lastVersion !== runVersion || expires - Date.now() < 60_000) {
            const now = Date.now();
            const time = current.item.playedTime;
            const ttl = Math.min(600, Math.max(90, (current.song.duration ?? 180) + 20)) * 1000;
            const expiry = new Date(now + ttl).toISOString();
            // A lost response may have applied the write. Verify ownership by
            // time and client before removing even an attempted status.
            ownedTimes.add(time);
            const response = await request(activeContext.session, '/xrpc/com.atproto.repo.putRecord', {
              repo: did, collection, rkey: 'self', validate: false,
              record: { $type: collection, time, expiry, item: current.item, ...(current.listeningAlongWith ? { listeningAlongWith: current.listeningAlongWith } : {}) },
            });
            if (response.ok) {
              ownedTimes.clear();
              ownedTimes.add(time);
              lastError = null;
              expires = now + ttl;
              lastVersion = runVersion;
              if (!current.enriched && desired === current) {
                current.enriched = true;
                const controller = new AbortController();
                enrichment = controller;
                void enrichPlayItem(current.item, current.song, current.metadata, current.connection, controller.signal).then(item => {
                  if (controller.signal.aborted || desired !== current || !context?.enabled()) return;
                  if (JSON.stringify(item) === JSON.stringify(current.item)) return;
                  current.item = item;
                  version++;
                  void flush(context.session, context.enabled);
                }).catch(() => {}).finally(() => {
                  if (enrichment === controller) enrichment = null;
                });
              }
            } else {
              lastError = `HTTP ${response.status}`;
              console.warn('teal.fm listening status upload failed', response.status);
            }
          }
        } catch { lastError = 'Network error'; }
      } while (runVersion !== version);
    })().finally(() => { active = null; });
    return active;
  }

  function set(song: NavidromeSong | null, metadata: ScrobbleMetadata, startedAt?: string, connection?: NavidromeConnection, listeningAlongWith?: string) {
    if (!song?.title.trim()) {
      if (!desired) return;
      desired = null;
    } else {
      const time = startedAt && Number.isFinite(Date.parse(startedAt)) ? new Date(startedAt).toISOString() : new Date().toISOString();
      if (desired?.song.id === song.id && (startedAt === undefined || desired.item.playedTime === time)
        && desired.listeningAlongWith === listeningAlongWith && desired.metadata.album === metadata.album && desired.metadata.duration === metadata.duration) return;
      desired = { song, item: makePlayItem(song, time, metadata), metadata, connection, listeningAlongWith, enriched: false };
    }
    enrichment?.abort();
    version++;
  }

  return {
    set,
    flush,
    get lastError() { return lastError; },
    async clear(session: OAuthSession) {
      if (desired) {
        desired = null;
        enrichment?.abort();
        version++;
      }
      await flush(session, () => false);
    },
  };
}

export type ListeningStatus = ReturnType<typeof createListeningStatus>;
