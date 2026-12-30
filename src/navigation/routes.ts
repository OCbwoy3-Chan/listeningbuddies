import type { Href } from 'expo-router';

// Nested index screens resolve to their directory URL at runtime.
export const accountHref = '/account' as Href;
export const communityHref = '/(tabs)/community' as Href;

export function profileHref(did: string) {
  return { pathname: '/(tabs)/community/profile', params: { did } } satisfies Href;
}

export function artistHref(artist: string, id?: string) {
  return { pathname: '/(tabs)/community/artist', params: { artist, ...(id ? { id } : {}) } } satisfies Href;
}
