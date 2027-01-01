import type { PlayItem } from './scrobble-metadata';

export type ListeningStatus = { time: string; expiry: string; item: PlayItem };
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
  return { time, expiry: new Date(expiry).toISOString(), item };
}

async function getRecord(did: string, collection: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ repo: did, collection, rkey: 'self' });
  const response = await fetch(`${recordEndpoint}?${params}`, { signal, credentials: 'omit' });
  if (response.status === 404) return null;
  const body = await response.json();
  if (response.status === 400 && body.error === 'RecordNotFound') return null;
  if (!response.ok) throw new Error('Could not load listening status');
  return parseListeningStatus(body.value);
}

function newest(statuses: (ListeningStatus | null | undefined)[]) {
  return statuses.filter((status): status is ListeningStatus => !!status && Date.parse(status.expiry) > Date.now())
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0] ?? null;
}

export async function getListeningStatus(did: string, signal?: AbortSignal): Promise<ListeningStatus | null> {
  const statuses = await Promise.all(collections.map(collection => getRecord(did, collection, signal)));
  return newest(statuses);
}

export async function getFriendsListening(profiles: FriendProfile[], signal?: AbortSignal) {
  const listeners: ListeningFriend[] = [];
  let failed = false;
  for (let index = 0; index < profiles.length; index += 8) {
    if (signal?.aborted) throw new Error('Status lookup cancelled');
    await Promise.all(profiles.slice(index, index + 8).map(async profile => {
      try {
        const status = await getListeningStatus(profile.did, signal);
        if (status) listeners.push({ ...profile, status });
      } catch {
        failed = true;
      }
    }));
  }
  if (signal?.aborted) throw new Error('Status lookup cancelled');
  return { listeners, failed };
}

export function subscribeListeningStatus(dids: readonly string[], callback: (did: string, status: ListeningStatus | null) => void): () => void {
  const stop: (() => void)[] = [];
  // Jetstream filters limit each subscription to 100 DIDs for portability.
  for (let offset = 0; offset < dids.length; offset += 100) {
    const group = dids.slice(offset, offset + 100);
    const allowed = new Set(group);
    const records = new Map<string, ListeningStatus | null>();
    const revisions = new Map<string, number>();
    const controller = new AbortController();
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let cursor = 0;
    let stopped = false;
    const key = (did: string, collection: string) => `${did}/${collection}`;
    const publish = (did: string) => callback(did, newest(collections.map(collection => records.get(key(did, collection)))));
    async function refresh(did: string) {
      await Promise.all(collections.map(async collection => {
        const id = key(did, collection), revision = revisions.get(id);
        try {
          const status = await getRecord(did, collection, controller.signal);
          if (!stopped && revision === revisions.get(id)) records.set(id, status);
        } catch { /* A transient lookup failure does not clear a known status. */ }
      }));
      if (!stopped && collections.some(collection => records.has(key(did, collection)))) publish(did);
    }
    async function refreshAll() {
      for (let index = 0; index < group.length && !stopped; index += 8) await Promise.all(group.slice(index, index + 8).map(refresh));
    }
    function connect() {
      if (stopped) return;
      const params = new URLSearchParams();
      for (const collection of collections) params.append('wantedCollections', collection);
      for (const did of group) params.append('wantedDids', did);
      if (cursor) params.set('cursor', String(cursor));
      const ws = new WebSocket(`wss://${jetstreams[failures % jetstreams.length]}/subscribe?${params}`);
      socket = ws;
      ws.onopen = () => {
        failures = 0;
        void refreshAll();
      };
      ws.onmessage = ({ data }) => {
        if (stopped || typeof data !== 'string') return;
        try {
          const event = JSON.parse(data);
          const { did, commit } = event;
          if (!allowed.has(did) || event.kind !== 'commit' || !commit || commit.rkey !== 'self' || !collections.includes(commit.collection)) return;
          const id = key(did, commit.collection);
          if (typeof event.time_us === 'number') cursor = Math.max(cursor, event.time_us);
          revisions.set(id, (revisions.get(id) ?? 0) + 1);
          records.set(id, commit.operation === 'delete' ? null : parseListeningStatus(commit.record));
          publish(did);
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
    stop.push(() => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
      socket?.close();
    });
  }
  return () => stop.forEach(cleanup => cleanup());
}
