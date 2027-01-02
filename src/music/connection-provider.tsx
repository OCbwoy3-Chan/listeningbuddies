import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { AppState, Platform } from 'react-native';
import type { MMKV } from 'react-native-mmkv';

import { appleMusic, type AppleMusicStatus } from './apple-music';
import { connectToNavidrome, createConnection, type NavidromeConnection } from './navidrome';
import { createLibraryConnection, sourceId } from './sources';

export type EnrichmentSource = 'apple' | 'musicbrainz' | 'coverartarchive' | 'itunes';
type Registry = {
  account?: [string, string];
  servers: NavidromeConnection[];
  appleEnabled: boolean;
  disabledSources: string[];
  priority: string[];
  enrichment: EnrichmentSource[];
};

type ConnectionContextValue = {
  connection: NavidromeConnection | null;
  servers: NavidromeConnection[];
  apple: boolean;
  appleEnabled: boolean;
  appleCanPlay: boolean;
  appleStatus: AppleMusicStatus | null;
  disabledSources: string[];
  priority: string[];
  enrichment: EnrichmentSource[];
  loading: boolean;
  busy: boolean;
  connect: (server: string, username: string, password: string, replaceId?: string) => Promise<void>;
  reconnect: (id: string) => Promise<void>;
  disconnect: (id?: string) => Promise<void>;
  setAppleEnabled: (enabled: boolean) => Promise<void>;
  setSourceEnabled: (id: string, enabled: boolean) => Promise<void>;
  setPriority: (priority: string[]) => Promise<void>;
  setEnrichment: (priority: EnrichmentSource[]) => Promise<void>;
};

const ConnectionContext = createContext<ConnectionContextValue | null>(null);
const storageKey = 'connection';
const registryKey = 'connections';
const defaultEnrichment: EnrichmentSource[] = ['apple', 'musicbrainz', 'coverartarchive', 'itunes'];
const emptyRegistry: Registry = { servers: [], appleEnabled: false, disabledSources: [], priority: [], enrichment: defaultEnrichment };
let storage: Promise<MMKV> | undefined;

function getStorage() {
  storage ??= import('react-native-mmkv')
    .then(({ createMMKV }) => createMMKV({ id: 'listeningbuddies.navidrome' }))
    .catch((error: unknown) => {
      storage = undefined;
      throw error;
    });
  return storage;
}

function ordered<T extends string>(saved: T[], available: T[]): T[] {
  return [...new Set([...saved.filter(id => available.includes(id)), ...available])];
}

function normalizeRegistry(registry: Registry): Registry {
  const available = registry.servers.map(sourceId);
  if (registry.appleEnabled) available.push('apple');
  return {
    ...registry,
    account: registry.account ?? (registry.servers[0] ? [registry.servers[0].server, registry.servers[0].username] : registry.appleEnabled ? ['apple-music', ''] : undefined),
    disabledSources: [...new Set(registry.disabledSources.filter(id => available.includes(id)))],
    priority: ordered(registry.priority, available),
    enrichment: ordered(registry.enrichment, defaultEnrichment),
  };
}

function validConnection(value: NavidromeConnection | null | undefined): value is NavidromeConnection {
  return !!(value?.server && value.username && value.salt && value.token);
}

export function ConnectionProvider({ children }: PropsWithChildren) {
  const client = useQueryClient();
  const [registry, setRegistry] = useState(emptyRegistry);
  const [appleStatus, setAppleStatus] = useState<AppleMusicStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const appleEnabledRef = useRef(false);
  const appleCheck = useRef(0);
  const multiSource = Platform.OS === 'ios';
  const appleActive = registry.appleEnabled && !registry.disabledSources.includes('apple');
  const apple = multiSource && appleActive && (appleStatus?.apiAvailable === true || (appleStatus?.libraryAvailable === true || appleStatus?.storeAvailable === true) && appleStatus.authorized);
  const appleLibrary = apple && appleStatus?.libraryAvailable === true;
  const appleCatalog = apple && appleStatus?.apiAvailable === true;
  const connection = useMemo(() => multiSource
    ? createLibraryConnection(registry.servers.filter(server => !registry.disabledSources.includes(sourceId(server))), apple, registry.priority, registry.enrichment, registry.account, appleCatalog, appleLibrary)
    : registry.servers[0] ?? null, [multiSource, registry.servers, registry.disabledSources, apple, registry.priority, registry.enrichment, registry.account, appleCatalog, appleLibrary]);

  useEffect(() => {
    let active = true;
    async function refreshAppleStatus() {
      if (!multiSource || operation.current || !appleEnabledRef.current) return;
      const check = ++appleCheck.current;
      const status = await appleMusic.status();
      if (active && check === appleCheck.current && appleEnabledRef.current) setAppleStatus(status);
    }
    async function restore() {
      try {
        // Keep replayable credentials in memory for the current web session.
        if (Platform.OS === 'web') return;
        const mmkv = await getStorage();
        const saved = multiSource ? mmkv.getString(registryKey) : undefined;
        let next = emptyRegistry;
        if (saved) {
          const parsed = JSON.parse(saved) as Partial<Registry>;
          next = normalizeRegistry({
            account: Array.isArray(parsed.account) && parsed.account.length === 2 && parsed.account.every(value => typeof value === 'string') ? parsed.account : undefined,
            servers: (parsed.servers ?? []).filter(validConnection),
            appleEnabled: parsed.appleEnabled === true,
            disabledSources: Array.isArray(parsed.disabledSources) ? parsed.disabledSources.filter(id => typeof id === 'string') : [],
            priority: parsed.priority ?? [],
            enrichment: parsed.enrichment ?? defaultEnrichment,
          });
        } else {
          const legacy = mmkv.getString(storageKey);
          const value = legacy ? JSON.parse(legacy) as NavidromeConnection : null;
          if (validConnection(value)) next = normalizeRegistry({ ...emptyRegistry, servers: [value] });
        }
        if (multiSource) mmkv.set(registryKey, JSON.stringify(next));
        if (active) {
          appleEnabledRef.current = next.appleEnabled && !next.disabledSources.includes('apple');
          setRegistry(next);
          if (appleEnabledRef.current) void refreshAppleStatus();
        }
      } catch {
        // Allow reconnecting if the saved credentials cannot be read.
      } finally {
        if (active) setLoading(false);
      }
    }
    void restore();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refreshAppleStatus();
    });
    return () => { active = false; subscription.remove(); };
  }, [multiSource]);

  async function save(next: Registry) {
    const normalized = normalizeRegistry(next);
    if (Platform.OS !== 'web') {
      const mmkv = await getStorage();
      if (multiSource) mmkv.set(registryKey, JSON.stringify(normalized));
      else if (normalized.servers[0]) mmkv.set(storageKey, JSON.stringify(normalized.servers[0]));
      else mmkv.remove(storageKey);
    }
    await client.cancelQueries({ queryKey: ['navidrome'] });
    appleEnabledRef.current = normalized.appleEnabled && !normalized.disabledSources.includes('apple');
    setRegistry(normalized);
    void client.invalidateQueries({ queryKey: ['navidrome'] });
  }

  async function operate(action: () => Promise<void>) {
    if (operation.current || loading) return;
    operation.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  async function connect(server: string, username: string, password: string, replaceId?: string) {
    await operate(async () => {
      const next = await createConnection(server, username, password);
      await connectToNavidrome(next);
      if (!multiSource) {
        await save({ ...registry, servers: [next] });
        return;
      }
      const id = sourceId(next);
      const servers = registry.servers.filter(item => sourceId(item) !== replaceId && sourceId(item) !== id);
      const previousIndex = registry.servers.findIndex(item => sourceId(item) === (replaceId ?? id));
      servers.splice(previousIndex < 0 ? servers.length : previousIndex, 0, next);
      const priority = replaceId ? registry.priority.map(item => item === replaceId ? id : item) : registry.priority;
      const disabledSources = replaceId ? registry.disabledSources.map(item => item === replaceId ? id : item) : registry.disabledSources;
      await save({ ...registry, servers, priority, disabledSources });
    });
  }

  async function reconnect(id: string) {
    await operate(async () => {
      const server = registry.servers.find(item => sourceId(item) === id);
      if (!server) return;
      await connectToNavidrome(server);
      await client.invalidateQueries({ queryKey: ['navidrome'] });
    });
  }

  async function disconnect(id?: string) {
    await operate(() => save({ ...registry, servers: id
      ? registry.servers.filter(item => sourceId(item) !== id)
      : [] }));
  }

  async function setAppleEnabled(enabled: boolean) {
    if (!multiSource) return;
    await operate(async () => {
      ++appleCheck.current;
      if (enabled) {
        const status = await appleMusic.authorize();
        setAppleStatus(status);
        if (!status.authorized || (!status.apiAvailable && !status.libraryAvailable && !status.storeAvailable)) return;
      }
      await save({ ...registry, appleEnabled: enabled, disabledSources: registry.disabledSources.filter(id => id !== 'apple') });
      if (!enabled) setAppleStatus(null);
    });
  }

  async function setSourceEnabled(id: string, enabled: boolean) {
    if (!multiSource || !registry.priority.includes(id)) return;
    await operate(async () => {
      const disabledSources = enabled
        ? registry.disabledSources.filter(source => source !== id)
        : [...registry.disabledSources, id];
      if (id === 'apple') {
        ++appleCheck.current;
        if (enabled) {
          const status = await appleMusic.status();
          setAppleStatus(status);
        }
      }
      await save({ ...registry, disabledSources });
    });
  }

  async function setPriority(priority: string[]) {
    await operate(() => save({ ...registry, priority }));
  }

  async function setEnrichment(enrichment: EnrichmentSource[]) {
    await operate(() => save({ ...registry, enrichment }));
  }

  return <ConnectionContext.Provider value={{
    connection, servers: registry.servers, apple, appleEnabled: registry.appleEnabled,
    appleStatus, disabledSources: registry.disabledSources, appleCanPlay: apple && appleStatus?.canPlay === true, priority: registry.priority, enrichment: registry.enrichment,
    loading, busy, connect, disconnect, reconnect, setAppleEnabled, setSourceEnabled, setPriority, setEnrichment,
  }}>{children}</ConnectionContext.Provider>;
}

export function useConnection() {
  const value = useContext(ConnectionContext);
  if (!value) throw new Error('ConnectionProvider is missing');
  return value;
}
