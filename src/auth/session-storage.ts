import { createMMKV, type MMKV } from 'react-native-mmkv';

import { DEFAULT_ACCOUNT_SETTINGS, type AccountSettings } from './settings';

type StoredSession = {
  did: string;
  settings?: AccountSettings;
};

const sessionKey = 'session';
let storage: MMKV | undefined;

export function getStorage() {
  return storage ??= createMMKV({ id: 'listeningbuddies.atproto' });
}

// The OAuth SDK persists the tokens and DPoP key in its own MMKV store.
// Keep the active session's DID here so the SDK can restore it after a restart.
export function getStoredSession(): StoredSession | null {
  const mmkv = getStorage();
  const json = mmkv.getString(sessionKey);
  if (!json) return null;

  try {
    const saved: StoredSession = JSON.parse(json);
    if (typeof saved?.did === 'string' && saved.did.startsWith('did:')) {
      return {
        did: saved.did,
        settings: {
          tealAppViewUrl: typeof saved.settings?.tealAppViewUrl === 'string'
            ? saved.settings.tealAppViewUrl : DEFAULT_ACCOUNT_SETTINGS.tealAppViewUrl,
          bskyProxy: typeof saved.settings?.bskyProxy === 'string'
            ? saved.settings.bskyProxy : DEFAULT_ACCOUNT_SETTINGS.bskyProxy,
          scrobblingEnabled: saved.settings?.scrobblingEnabled === true,
          scrobbleMetadata: {
            album: saved.settings?.scrobbleMetadata?.album !== false,
            duration: saved.settings?.scrobbleMetadata?.duration !== false,
          },
        },
      };
    }
  } catch {
    // Discard malformed session JSON so the next sign-in can start cleanly.
  }

  mmkv.remove(sessionKey);
  return null;
}

export async function setStoredSession(session: StoredSession) {
  const mmkv = getStorage();
  mmkv.set(sessionKey, JSON.stringify(session));
}

export async function clearStoredSession() {
  const mmkv = getStorage();
  mmkv.remove(sessionKey);
}
