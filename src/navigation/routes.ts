import { router, useNavigationContainerRef, type Href } from 'expo-router';
import { useLayoutEffect } from 'react';

export const accountHref = '/account' as Href;
export const communityHref = '/(tabs)/community' as Href;

const tabs = ['(home)', 'community', 'friends', 'library', 'search'] as const;
let navigation: ReturnType<typeof useNavigationContainerRef> | undefined;

export function useRegisterNavigation() {
  const ref = useNavigationContainerRef();
  useLayoutEffect(() => {
    navigation = ref;
    return () => { if (navigation === ref) navigation = undefined; };
  }, [ref]);
}

function rootState() {
  return navigation?.current?.getRootState();
}

export function detailHref(screen: 'collection' | 'profile' | 'song' | 'mix', params: Record<string, string>): Href {
  const state = rootState()?.routes.find(route => route.name === '(tabs)')?.state;
  const name = state?.routes[state.index ?? 0]?.name;
  const tab = tabs.find(candidate => candidate === name) ?? '(home)';
  return { pathname: `/(tabs)/${tab}/${screen}`, params } as Href;
}

export function openDetail(href: Href) {
  const state = rootState();
  if (state && state.routes[state.index]?.name !== '(tabs)' && router.canDismiss()) router.dismiss();
  router.push(href);
}

export function profileHref(did: string) {
  return detailHref('profile', { did });
}

export function artistHref(artist: string, id?: string) {
  return detailHref('collection', { kind: 'artist', artist, ...(id ? { id } : {}) });
}
