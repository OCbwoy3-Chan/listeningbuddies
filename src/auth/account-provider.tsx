import type { OAuthSession } from '@atproto/oauth-client-expo';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';

import type { NavidromeConnection, NavidromeSong } from '@/music/navidrome';
import { createListeningStatus, type ListeningStatus } from '@/teal/listening-status';
import { openScrobbleQueue, type ScrobbleQueue } from '@/teal/scrobble-queue';

import { getOAuthClient, isUnsupportedScope, oauthRedirectOptions } from './client';
import { clearStoredSession, getStoredSession, setStoredSession } from './session-storage';
import { DEFAULT_ACCOUNT_SETTINGS, FULL_SCOPE, SCROBBLE_ONLY_SCOPE, PROFILE_SCOPE, getPermissions, normalizeAppView, normalizeProxy, type AccountSettings, type ScrobbleMetadata } from './settings';

type AccountError = 'restore' | 'signIn' | 'signOut' | 'settings' | 'authorize' | null;
type AccountStatus = 'restoring' | 'signingIn' | 'signingOut' | 'idle';

type AccountContextValue = AccountSettings & {
  did: string | null;
  session: OAuthSession | null;
  status: AccountStatus;
  error: AccountError;
  signIn: (handle: string) => Promise<void>;
  signOut: () => Promise<void>;
  restore: () => Promise<void>;
  profileAuthorized: boolean;
  scrobbleAuthorized: boolean;
  statusAuthorized: boolean;
  scrobblingRequested: boolean;
  pendingScrobbles: number;
  scrobbleSyncError: string | null;
  statusSyncError: string | null;
  retryListeningSync: () => void;
  authorizeProfile: () => Promise<void>;
  authorizePermissions: () => Promise<void>;
  setScrobblingEnabled: (enabled: boolean) => Promise<void>;
  setAppViews: (url: string, proxy: string) => Promise<void>;
  setScrobbleMetadata: (metadata: ScrobbleMetadata) => Promise<void>;
  enqueueScrobble: (song: NavidromeSong, playedTime: string, connection?: NavidromeConnection, entryID?: string) => boolean;
  setListeningStatus: (song: NavidromeSong | null, startedAt?: string, connection?: NavidromeConnection, listeningAlongWith?: string) => void;
};

const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({ children }: PropsWithChildren) {
  const [savedAccount] = useState(() => {
    try { return getStoredSession(); } catch { return null; }
  });
  const [did, setDid] = useState<string | null>(savedAccount?.did ?? null);
  const [session, setSession] = useState<OAuthSession | null>(null);
  const [status, setStatus] = useState<AccountStatus>('restoring');
  const [error, setError] = useState<AccountError>(null);
  const [settings, setSettings] = useState<AccountSettings>(savedAccount?.settings ?? DEFAULT_ACCOUNT_SETTINGS);
  const [scope, setScope] = useState('');
  const [pendingScrobbles, setPendingScrobbles] = useState(0);
  const [scrobbleSyncError, setScrobbleSyncError] = useState<string | null>(null);
  const [statusSyncError, setStatusSyncError] = useState<string | null>(null);
  const permissions = getPermissions(scope, settings.bskyProxy);
  const operation = useRef(false);
  const current = useRef<{ session: OAuthSession; queue: ScrobbleQueue; listening: ListeningStatus; settings: AccountSettings; scope: string; connection?: NavidromeConnection } | null>(null);

  const flush = useCallback(() => {
    const account = current.current;
    if (!account) return;
    const activeSession = account.session;
    const enabled = () => current.current === account && account.session === activeSession && account.settings.scrobblingEnabled;
    if (getPermissions(account.scope, account.settings.bskyProxy).status) {
      void account.listening.flush(activeSession, () => enabled() && getPermissions(account.scope, account.settings.bskyProxy).status).then(() => {
        if (current.current === account) setStatusSyncError(account.listening.lastError);
      });
    }
    setPendingScrobbles(account.queue.pendingCount);
    if (!enabled() || !getPermissions(account.scope, account.settings.bskyProxy).scrobble) return;
    void account.queue.flush(activeSession, () => current.current === account && account.session === activeSession
      && account.settings.scrobblingEnabled && getPermissions(account.scope, account.settings.bskyProxy).scrobble, account.connection)
      .then(async () => {
        if (current.current === account) {
          setPendingScrobbles(account.queue.pendingCount);
          setScrobbleSyncError(account.queue.lastError);
        }
        const info = await activeSession.getTokenInfo(false);
        if (current.current === account && account.session === activeSession && info.scope !== account.scope) {
          account.scope = info.scope;
          setScope(info.scope);
        }
      }).catch(() => {});
  }, []);

  const restore = useCallback(async () => {
    if (operation.current) return;
    operation.current = true;
    setStatus('restoring');
    setError(null);
    try {
      const saved = getStoredSession();
      const savedDid = saved?.did ?? null;
      setDid(savedDid);
      if (savedDid) {
        const client = await getOAuthClient();
        const restoredSession = await client.restore(savedDid).catch(() => client.restore(savedDid, true));
        const restoredSettings = saved?.settings ?? DEFAULT_ACCOUNT_SETTINGS;
        const restoredScope = (await restoredSession.getTokenInfo()).scope;
        const queue = await openScrobbleQueue(savedDid);
        if (!restoredSettings.scrobblingEnabled) queue.clear();
        current.current?.queue.stop();
        current.current = { session: restoredSession, queue, listening: createListeningStatus(savedDid), settings: restoredSettings, scope: restoredScope };
        setSettings(restoredSettings);
        setSession(restoredSession);
        setScope(restoredScope);
        flush();
      }
    } catch {
      current.current?.queue.stop();
      current.current = null;
      setSession(null);
      setScope('');
      setError('restore');
    } finally {
      operation.current = false;
      setStatus('idle');
    }
  }, [flush]);

  useEffect(() => { void Promise.resolve().then(restore); }, [restore]);
  useEffect(() => {
    const timer = setInterval(flush, 30_000);
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active' || operation.current) return;
      const account = current.current;
      if (!account) {
        if (did) void restore();
        return;
      }
      const activeSession = account.session;
      void activeSession.getTokenInfo().then(info => {
        if (current.current !== account || account.session !== activeSession) return;
        account.scope = info.scope;
        setScope(info.scope);
        flush();
      }).catch(() => {
        if (current.current === account && account.session === activeSession) void restore();
      });
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [did, flush, restore]);
  useEffect(() => () => current.current?.queue.stop(), []);

  async function signIn(handle: string) {
    const normalizedHandle = handle.trim().replace(/^@+/, '').trim();
    if (operation.current || did || !normalizedHandle) return;
    operation.current = true;
    setStatus('signingIn');
    setError(null);
    try {
      const client = await getOAuthClient();
      const nextSession = await client.signIn(normalizedHandle, { ...oauthRedirectOptions, scope: FULL_SCOPE })
        .catch((error: unknown) => {
          if (!isUnsupportedScope(error)) throw error;
          return client.signIn(normalizedHandle, { ...oauthRedirectOptions, scope: SCROBBLE_ONLY_SCOPE });
        })
        .catch((error: unknown) => {
          if (!isUnsupportedScope(error)) throw error;
          return client.signIn(normalizedHandle, { ...oauthRedirectOptions, scope: PROFILE_SCOPE });
        })
        .catch((error: unknown) => {
          if (!isUnsupportedScope(error)) throw error;
          return client.signIn(normalizedHandle, { ...oauthRedirectOptions, scope: 'atproto' });
        });
      try {
        const queue = await openScrobbleQueue(nextSession.did);
        queue.clear();
        const nextScope = (await nextSession.getTokenInfo(false)).scope;
        await setStoredSession({ did: nextSession.did, settings: DEFAULT_ACCOUNT_SETTINGS });
        current.current = { session: nextSession, queue, listening: createListeningStatus(nextSession.did), settings: DEFAULT_ACCOUNT_SETTINGS, scope: nextScope };
        setSettings(DEFAULT_ACCOUNT_SETTINGS);
        setScope(nextScope);
      } catch (storageError) {
        await client.revoke(nextSession.did).catch(() => undefined);
        throw storageError;
      }
      setSession(nextSession);
      setDid(nextSession.did);
    } catch (signInError) {
      if (!(signInError instanceof Error && signInError.message.startsWith('Authentication cancelled:'))) {
        setError('signIn');
      }
    } finally {
      operation.current = false;
      setStatus('idle');
    }
  }

  async function signOut() {
    if (operation.current || !did) return;
    operation.current = true;
    setStatus('signingOut');
    setError(null);
    const account = current.current;
    current.current = null;
    setSettings(DEFAULT_ACCOUNT_SETTINGS);
    setScope('');
    setPendingScrobbles(0);
    setScrobbleSyncError(null);
    setStatusSyncError(null);
    setSession(null);
    try {
      if (account) {
        account.queue.clear();
        await account.listening.clear(account.session);
      }
      else (await openScrobbleQueue(did)).clear();
      await clearStoredSession();
      setDid(null);
      await getOAuthClient().then((client) => client.revoke(did)).catch(() => undefined);
    } catch {
      setError('signOut');
    } finally {
      operation.current = false;
      setStatus('idle');
    }
  }

  async function reauthorize(requestScrobble: boolean, enableScrobbling = false) {
    const account = current.current;
    if (operation.current || !account) return;
    operation.current = true;
    setStatus('signingIn');
    setError(null);
    try {
      const client = await getOAuthClient();
      const requestedScope = requestScrobble ? FULL_SCOPE : PROFILE_SCOPE;
      const nextSession = await client.signIn(account.session.did, { ...oauthRedirectOptions, scope: requestedScope, prompt: 'consent' })
        .catch((error: unknown) => {
          if (!requestScrobble || !isUnsupportedScope(error)) throw error;
          return client.signIn(account.session.did, { ...oauthRedirectOptions, scope: SCROBBLE_ONLY_SCOPE, prompt: 'consent' });
        });
      if (nextSession.did !== account.session.did) {
        await client.revoke(nextSession.did).catch(() => undefined);
        throw new Error('Different account authorized');
      }
      const nextScope = (await nextSession.getTokenInfo(false)).scope;
      const granted = getPermissions(nextScope, account.settings.bskyProxy);
      const nextSettings = { ...account.settings, scrobblingEnabled: account.settings.scrobblingEnabled || (enableScrobbling && granted.scrobble) };
      account.queue.stop();
      account.session = nextSession;
      account.settings = nextSettings;
      account.scope = nextScope;
      setSettings(nextSettings);
      setSession(nextSession);
      setScope(nextScope);
      await setStoredSession({ did: nextSession.did, settings: nextSettings });
      if (!granted.profile || (requestScrobble && (!granted.scrobble || !granted.status))) setError('authorize');
      flush();
    } catch (authorizationError) {
      if (!(authorizationError instanceof Error && authorizationError.message.startsWith('Authentication cancelled:'))) {
        setError('authorize');
      }
    } finally {
      operation.current = false;
      setStatus('idle');
    }
  }

  async function setScrobblingEnabled(enabled: boolean) {
    const account = current.current;
    if (!account || operation.current) return;
    if (enabled && (!getPermissions(account.scope, account.settings.bskyProxy).scrobble || !getPermissions(account.scope, account.settings.bskyProxy).status)) {
      await reauthorize(true, true);
      return;
    }
    if (account.settings.scrobblingEnabled === enabled) return;
    operation.current = true;
    account.settings = { ...account.settings, scrobblingEnabled: enabled };
    setSettings(account.settings);
    try {
      if (!enabled) {
        account.queue.clear();
        setPendingScrobbles(0);
        setScrobbleSyncError(null);
        await account.listening.clear(account.session);
        setStatusSyncError(account.listening.lastError);
      }
      await setStoredSession({ did: account.session.did, settings: account.settings });
      if (enabled) flush();
    } catch {
      setError('settings');
    } finally {
      operation.current = false;
    }
  }

  async function setAppViews(url: string, proxy: string) {
    const account = current.current;
    if (!account || operation.current) return;
    const nextSettings = { ...account.settings, tealAppViewUrl: normalizeAppView(url), bskyProxy: normalizeProxy(proxy) };
    operation.current = true;
    try {
      await setStoredSession({ did: account.session.did, settings: nextSettings });
      account.settings = nextSettings;
      setSettings(nextSettings);
    } finally {
      operation.current = false;
    }
  }

  async function setScrobbleMetadata(metadata: ScrobbleMetadata) {
    const account = current.current;
    if (!account || operation.current) return;
    operation.current = true;
    try {
      const nextSettings = { ...account.settings, scrobbleMetadata: { ...metadata } };
      await setStoredSession({ did: account.session.did, settings: nextSettings });
      account.settings = nextSettings;
      setSettings(nextSettings);
    } finally {
      operation.current = false;
    }
  }

  const enqueueScrobble = useCallback((song: NavidromeSong, playedTime: string, connection?: NavidromeConnection, entryID?: string) => {
    const account = current.current;
    if (!settings.scrobblingEnabled || !account?.settings.scrobblingEnabled || account.session.did !== did
      || !getPermissions(account.scope, account.settings.bskyProxy).scrobble) return false;
    if (connection) account.connection = connection;
    try {
      const queued = account.queue.enqueue(song, playedTime, account.settings.scrobbleMetadata, connection, entryID);
      flush();
      return queued;
    } catch {
      setScrobbleSyncError('Could not save queued listen');
      return false;
    }
  }, [did, settings.scrobblingEnabled, flush]);

  const setListeningStatus = useCallback((song: NavidromeSong | null, startedAt?: string, connection?: NavidromeConnection, listeningAlongWith?: string) => {
    const account = current.current;
    if (!account || account.session.did !== did) return;
    if (connection) account.connection = connection;
    account.listening.set(account.settings.scrobblingEnabled ? song : null, account.settings.scrobbleMetadata, startedAt, connection, listeningAlongWith);
    if (getPermissions(account.scope, account.settings.bskyProxy).status) {
      const activeSession = account.session;
      void account.listening.flush(activeSession, () => current.current === account
        && account.session === activeSession && account.settings.scrobblingEnabled
        && getPermissions(account.scope, account.settings.bskyProxy).status).then(() => {
          if (current.current === account) setStatusSyncError(account.listening.lastError);
        });
    }
  }, [did]);

  return (
    <AccountContext.Provider value={{
      ...settings, scrobblingEnabled: !!session && settings.scrobblingEnabled && permissions.scrobble, did, session, status, error, signIn, signOut, restore,
      profileAuthorized: permissions.profile, scrobbleAuthorized: permissions.scrobble, statusAuthorized: permissions.status,
      scrobblingRequested: !!session && settings.scrobblingEnabled,
      pendingScrobbles, scrobbleSyncError, statusSyncError, retryListeningSync: flush,
      authorizeProfile: () => reauthorize(permissions.scrobble || settings.scrobblingEnabled),
      authorizePermissions: () => reauthorize(true),
      setScrobblingEnabled, setAppViews, setScrobbleMetadata, enqueueScrobble, setListeningStatus,
    }}>
      {children}
    </AccountContext.Provider>
  );
}

export function useAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error('useAccount requires AccountProvider');
  return account;
}
