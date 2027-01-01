import { useQuery } from '@tanstack/react-query';
import type { OAuthSession } from '@atproto/oauth-client-expo';

import { useAccount } from './account-provider';
import { getStorage } from './session-storage';

export type PublicProfile = {
  did: string;
  handle?: string;
  displayName?: string;
  avatar?: string;
  description?: string;
};

type CachedProfile = { profile: PublicProfile };

function readProfile(key: string): CachedProfile | undefined {
  try {
    const raw = getStorage().getString(key);
    if (!raw) return;
    const cached = JSON.parse(raw) as CachedProfile;
    if (cached.profile?.did) return cached;
  } catch {
    // A missing or unreadable cache should never prevent a profile lookup.
  }
}

function saveProfile(key: string, profile: PublicProfile) {
  try {
    getStorage().set(key, JSON.stringify({ profile }));
  } catch {
    // The in-memory query remains usable if local storage is unavailable.
  }
  return profile;
}

function validHandle(value: unknown): value is string {
  return typeof value === 'string' && value !== 'handle.invalid' && value.length > 0;
}

async function getOwnProfile(session: OAuthSession, signal: AbortSignal): Promise<PublicProfile> {
  const did = session.did;
  const repo = encodeURIComponent(did);
  const [identity, record, token] = await Promise.allSettled([
    session.fetchHandler(`/xrpc/com.atproto.repo.describeRepo?repo=${repo}`, { signal }).then(response => response.ok ? response.json() : null),
    session.fetchHandler(`/xrpc/com.atproto.repo.getRecord?repo=${repo}&collection=app.bsky.actor.profile&rkey=self`, { signal }).then(async response => {
      const body = await response.json();
      if (response.ok) return body;
      if (body?.error === 'RecordNotFound') return {};
      throw new Error('Profile record unavailable');
    }),
    session.getTokenInfo(false),
  ]);
  if (signal.aborted) throw new Error('Profile lookup cancelled');
  if (identity.status !== 'fulfilled' || !identity.value || record.status !== 'fulfilled' || !record.value || token.status !== 'fulfilled') {
    throw new Error('Profile lookup incomplete');
  }
  const handle = identity.status === 'fulfilled' && identity.value?.did === did && validHandle(identity.value.handle)
    ? identity.value.handle : undefined;
  const value = record.status === 'fulfilled' ? record.value?.value : undefined;
  const cid = value?.avatar?.ref?.$link;
  let avatar: string | undefined;
  if (token.status === 'fulfilled' && typeof cid === 'string' && /^b[a-z2-7]+$/.test(cid)) {
    const url = new URL('/xrpc/com.atproto.sync.getBlob', token.value.aud);
    if (url.protocol === 'https:') {
      url.search = new URLSearchParams({ did, cid }).toString();
      avatar = url.href;
    }
  }
  return {
    did, handle, avatar,
    displayName: typeof value?.displayName === 'string' && value.displayName.trim() ? value.displayName : undefined,
    description: typeof value?.description === 'string' ? value.description : undefined,
  };
}

export function useActorProfile(did?: string | null) {
  const { did: accountDid, session, bskyProxy, profileAuthorized } = useAccount();
  const cacheKey = `profile:${accountDid}:${bskyProxy}:${did}`;
  return useQuery({
    queryKey: ['atproto', 'profile', accountDid, bskyProxy, profileAuthorized, did],
    initialData: () => accountDid && did ? readProfile(cacheKey)?.profile : undefined,
    initialDataUpdatedAt: 0,
    enabled: !!session && !!did,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<PublicProfile> => {
      if (!session || !did) throw new Error('No signed-in account');
      if (profileAuthorized) {
        try {
          const response = await session.fetchHandler(
            `/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`,
            { signal, headers: { 'atproto-proxy': bskyProxy } },
          );
          if (!response.ok) throw new Error('Profile unavailable');
          const profile = await response.json() as PublicProfile;
          if (profile.did !== did || typeof profile.handle !== 'string') throw new Error('Invalid profile');
          if (did === session.did && !profile.avatar) {
            const own = await getOwnProfile(session, signal).catch(error => {
              if (signal.aborted) throw error;
              return readProfile(cacheKey)?.profile;
            });
            return saveProfile(cacheKey, { ...profile, handle: validHandle(profile.handle) ? profile.handle : own?.handle,
              avatar: own?.avatar, displayName: profile.displayName || own?.displayName,
              description: profile.description || own?.description });
          }
          if (signal.aborted) throw new Error('Profile lookup cancelled');
          return saveProfile(cacheKey, { ...profile, handle: validHandle(profile.handle) ? profile.handle : undefined });
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
      if (did === session.did) return saveProfile(cacheKey, await getOwnProfile(session, signal));
      // Resolve an identity through the same PDS even when profile access is missing.
      try {
        const path = `/xrpc/com.atproto.identity.resolveIdentity?identifier=${encodeURIComponent(did)}` as const;
        const response = await session.fetchHandler(path, { signal });
        if (response.ok) {
          const identity = await response.json();
          if (identity.did === did && validHandle(identity.handle)) {
            if (signal.aborted) throw new Error('Profile lookup cancelled');
            const cached = readProfile(cacheKey)?.profile;
            if (profileAuthorized && cached) throw new Error('Full profile unavailable');
            return saveProfile(cacheKey, { ...cached, did, handle: identity.handle });
          }
        }
      } catch (error) {
        if (signal.aborted) throw error;
      }
      throw new Error('Profile unavailable');
    },
  });
}

export function useAccountProfile() {
  const { did } = useAccount();
  return useActorProfile(did);
}

// Warm the signed-in profile even when the first route has no account button.
export function AccountProfileCache() {
  useAccountProfile();
  return null;
}
