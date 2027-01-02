import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { PlayItem } from './scrobble-metadata';

export type ListeningStatus = { time: string; expiry: string; item: PlayItem; listeningAlongWith?: string };
export type FriendProfile = { did: string; handle: string; displayName?: string; avatar?: string };
export type ListeningFriend = FriendProfile & { status: ListeningStatus };

const collections = ['fm.teal.actor.status', 'fm.teal.alpha.actor.status'] as const;
const recordEndpoint = 'https://slingshot.microcosm.blue/xrpc/com.atproto.repo.getRecord';
const jetstreams = ['jetstream2.us-east.bsky.network', 'jetstream1.us-east.bsky.network', 'jetstream2.us-west.bsky.network', 'jetstream1.us-west.bsky.network'];
const str = (value: unknown) => typeof value === 'string' && value.trim() ? value : undefined;
function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export async function getMutuals(actor: string, signal?: AbortSignal): Promise<FriendProfile[]> {
  async function graph(method: 'getFollows' | 'getFollowers') {
    const profiles = new Map<string, FriendProfile>();
    const cursors = new Set<string>();
    const field = method === 'getFollows' ? 'follows' : 'followers';
    let cursor: string | undefined;
    do {
      const params = new URLSearchParams({ actor, limit: '100', ...(cursor ? { cursor } : {}) });
      const response = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.graph.${method}?${params}`, { signal, credentials: 'omit' });
      if (!response.ok) throw new Error('Could not load mutuals');
      const page = await response.json();
      if (!Array.isArray(page[field])) throw new Error('Invalid graph response');
      for (const raw of page[field]) {
        const profile = object(raw);
        const did = str(profile?.did), handle = str(profile?.handle);
        if (!did?.startsWith('did:') || did === actor || !handle) continue;
        profiles.set(did, { did, handle, displayName: str(profile?.displayName), avatar: str(profile?.avatar) });
      }
      cursor = str(page.cursor);
      if (cursor && cursors.has(cursor)) throw new Error('Repeated graph cursor');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return profiles;
  }
  const [following, followers] = await Promise.all([graph('getFollows'), graph('getFollowers')]);
  return [...following.values()].filter(profile => followers.has(profile.did));
}

export function parseListeningStatus(value: unknown, now = Date.now()): ListeningStatus | null {
  const record = object(value), raw = object(record?.item);
  const started = Date.parse(str(record?.time) ?? '');
  const explicitExpiry = Date.parse(str(record?.expiry) ?? '');
  const expiry = Math.min(Number.isFinite(explicitExpiry) ? explicitExpiry : started + 600_000, started + 10_800_000);
  const trackName = str(raw?.trackName);
  if (!raw || !trackName || !Number.isFinite(started) || !Number.isFinite(expiry) || expiry <= now) return null;
  const time = new Date(started).toISOString();
  const artists = Array.isArray(raw.artists) ? raw.artists.flatMap(value => {
    const artist = object(value);
    const artistName = str(artist?.artistName) ?? str(artist?.name) ?? str(value);
    return artistName ? [{ artistName, artistMbId: str(artist?.artistMbId) ?? str(artist?.mbid) }] : [];
  }) : [];
  if (!artists.length && Array.isArray(raw.artistNames)) {
    for (const value of raw.artistNames) {
      const artistName = str(value);
      if (artistName) artists.push({ artistName, artistMbId: undefined });
    }
  }
  const item: PlayItem = {
    trackName, artists, trackMbId: str(raw.trackMbId), recordingMbId: str(raw.recordingMbId),
    releaseName: str(raw.releaseName), releaseMbId: str(raw.releaseMbId), isrc: str(raw.isrc),
    duration: typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration > 0 ? raw.duration : undefined,
    playedTime: time, submissionClientAgent: str(raw.submissionClientAgent) ?? '',
  };
  const reference = str(record?.listeningAlongWith);
  const listeningAlongWith = reference && /^did:[a-z0-9]+:[A-Za-z0-9._:%-]+$/.test(reference) ? reference : undefined;
  return { time, expiry: new Date(expiry).toISOString(), item, listeningAlongWith };
}

async function getRecord(did: string, collection: string, signal?: AbortSignal): Promise<{ status: ListeningStatus | null; cid?: string }> {
  const params = new URLSearchParams({ repo: did, collection, rkey: 'self' });
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  if (signal?.aborted) abort();
  const timeout = setTimeout(abort, 8000);
  try {
    const response = await fetch(`${recordEndpoint}?${params}`, { signal: controller.signal, credentials: 'omit', cache: 'no-store' });
    if (response.status === 404) return { status: null };
    const body = await response.json();
    if (response.status === 400 && body.error === 'RecordNotFound') return { status: null };
    if (!response.ok) throw new Error('Could not load listening status');
    return { status: parseListeningStatus(body.value), cid: str(body.cid) };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

function newest(statuses: (ListeningStatus | null | undefined)[], now: number) {
  return statuses.filter((status): status is ListeningStatus => !!status && Date.parse(status.expiry) > now)
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0] ?? null;
}

export function useCurrentListeningStatus(did?: string) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!did) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [did]);
  const query = useQuery({
    queryKey: ['teal', 'public-status', did],
    queryFn: async ({ signal }) => {
      const results = await Promise.allSettled(collections.map(collection => getRecord(did!, collection, signal)));
      if (results.every(result => result.status === 'rejected')) throw new Error('Could not load listening status');
      return newest(results.flatMap(result => result.status === 'fulfilled' ? [result.value.status] : []), Date.now());
    },
    enabled: !!did,
    staleTime: 15_000,
    refetchInterval: 15_000,
  });
  return { ...query, data: query.data && Date.parse(query.data.expiry) > Math.max(now, query.dataUpdatedAt) ? query.data : null };
}

// Keep each collection separately so a failed lookup cannot erase the other
// collection's last known status. HTTP and Jetstream update the same records.
type FriendStatusRecord = {
  status: ListeningStatus | null;
  cid?: string;
  retired?: string[];
  deletedByStream?: boolean;
  pendingCID?: string;
  eventAt?: number;
};

export type FriendStatusRecords = Map<string, FriendStatusRecord>;

function replaceRecord(previous: FriendStatusRecord | undefined, next: FriendStatusRecord): FriendStatusRecord {
  const retired = previous?.retired ?? [];
  return {
    ...next,
    retired: previous?.cid && previous.cid !== next.cid ? [...retired, previous.cid].slice(-16) : retired,
  };
}

export function friendStatus(records: FriendStatusRecords, did: string, now: number) {
  return newest(collections.map(collection => records.get(`${did}/${collection}`)?.status), now);
}

export function subscribeListeningStatus(
  dids: readonly string[],
  records: FriendStatusRecords,
  changed: (pending: boolean, failed: boolean) => void,
) {
  const groups: { refresh: () => Promise<void>; stop: () => void }[] = [];
  const failed = new Set<string>();
  const pending = new Set<string>();
  const publish = () => changed(pending.size > 0, failed.size > 0);
  for (const did of dids) for (const collection of collections) pending.add(`${did}/${collection}`);

  for (let offset = 0; offset < dids.length; offset += 100) {
    const group = dids.slice(offset, offset + 100);
    const allowed = new Set(group);
    const revisions = new Map<string, number>();
    const eventTimes = new Map<string, number>();
    const controller = new AbortController();
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let stopped = false;
    let refreshing: Promise<void> | undefined;
    const key = (did: string, collection: string) => `${did}/${collection}`;

    async function refreshRecord(did: string, collection: string) {
      const id = key(did, collection), revision = revisions.get(id);
      try {
        const next = await getRecord(did, collection, controller.signal);
        if (!stopped && revision === revisions.get(id)) {
          failed.delete(id);
          const previous = records.get(id);
          if (next.cid && previous?.retired?.includes(next.cid)) return;
          // Slingshot may briefly return the old record while indexing a commit.
          if (previous?.eventAt && Date.now() - previous.eventAt < 5000 && next.cid !== previous.cid) return;
          if (previous?.deletedByStream && next.cid && previous.pendingCID !== next.cid) {
            records.set(id, { ...previous, pendingCID: next.cid });
            return;
          }
          records.set(id, replaceRecord(previous, {
            ...next,
            deletedByStream: !next.cid && previous?.deletedByStream,
          }));
        }
      } catch {
        if (!stopped && revision === revisions.get(id)) failed.add(id);
      } finally {
        if (!stopped) pending.delete(id);
      }
    }

    function refresh() {
      if (refreshing) return refreshing;
      refreshing = (async () => {
        for (let index = 0; index < group.length && !stopped; index += 8) {
          await Promise.all(group.slice(index, index + 8).flatMap(did => collections.map(collection => refreshRecord(did, collection))));
          if (!stopped) publish();
        }
      })().finally(() => { refreshing = undefined; });
      return refreshing;
    }

    function connect() {
      if (stopped) return;
      const params = new URLSearchParams();
      for (const collection of collections) params.append('wantedCollections', collection);
      for (const did of group) params.append('wantedDids', did);
      const ws = new WebSocket(`wss://${jetstreams[failures % jetstreams.length]}/subscribe?${params}`);
      socket = ws;
      ws.onopen = () => {
        failures = 0;
        // An in-flight snapshot might have started before this socket connected.
        void (refreshing ?? Promise.resolve()).then(() => {
          if (!stopped && socket === ws) void refresh();
        });
      };
      ws.onmessage = ({ data }) => {
        if (stopped || socket !== ws || typeof data !== 'string') return;
        try {
          const event = JSON.parse(data);
          const { did, commit } = event;
          if (!allowed.has(did) || event.kind !== 'commit' || !commit || commit.rkey !== 'self' || !collections.includes(commit.collection) ||
              !['create', 'update', 'delete'].includes(commit.operation)) return;
          const id = key(did, commit.collection);
          if (typeof event.time_us === 'number') {
            if (event.time_us <= (eventTimes.get(id) ?? 0)) return;
            eventTimes.set(id, event.time_us);
          }
          revisions.set(id, (revisions.get(id) ?? 0) + 1);
          const deleted = commit.operation === 'delete';
          records.set(id, replaceRecord(records.get(id), {
            status: deleted ? null : parseListeningStatus(commit.record),
            cid: deleted ? undefined : str(commit.cid),
            deletedByStream: deleted,
            eventAt: Date.now(),
          }));
          failed.delete(id);
          pending.delete(id);
          publish();
        } catch { /* Ignore malformed events. */ }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (stopped || socket !== ws) return;
        failures++;
        timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)));
      };
    }

    connect();
    groups.push({
      refresh,
      stop() {
        stopped = true;
        controller.abort();
        clearTimeout(timer);
        socket?.close();
      },
    });
  }

  const refresh = async () => { await Promise.all(groups.map(group => group.refresh())); };
  publish();
  void refresh();
  const poll = setInterval(() => void refresh(), 30_000);
  return {
    refresh,
    stop() {
      clearInterval(poll);
      groups.forEach(group => group.stop());
    },
  };
}
