export const DEFAULT_ACCOUNT_SETTINGS = {
  tealAppViewUrl: 'https://view.teal.fm',
  bskyProxy: 'did:web:api.bsky.app#bsky_appview',
  scrobblingEnabled: false,
  scrobbleMetadata: { album: true, duration: true },
};

export type AccountSettings = typeof DEFAULT_ACCOUNT_SETTINGS;

export const PROFILE_PERMISSION = 'rpc:app.bsky.actor.getProfile?aud=*';
export const PROFILE_SCOPE = `atproto ${PROFILE_PERMISSION}`;
export const SCROBBLE_SCOPE = 'repo:fm.teal.feed.play?action=create';
export const STATUS_SCOPE = 'repo:fm.teal.actor.status?action=create&action=update&action=delete';
export const SCROBBLE_ONLY_SCOPE = `${PROFILE_SCOPE} ${SCROBBLE_SCOPE}`;
export const FULL_SCOPE = `${SCROBBLE_ONLY_SCOPE} ${STATUS_SCOPE}`;
export type ScrobbleMetadata = AccountSettings['scrobbleMetadata'];

export function getPermissions(scope: string, proxy: string) {
  const scopes = scope.split(/\s+/);
  const legacy = scopes.includes('transition:generic');
  const matches = (resource: string, parameter: string, value: string, restriction: string, expected: string) =>
    scopes.some(token => {
      const [name, query] = token.split('?');
      const [kind, positional] = name.split(':');
      if (kind !== resource) return false;
      const params = new URLSearchParams(query);
      const values = positional ? [positional] : params.getAll(parameter);
      const restrictions = params.getAll(restriction);
      return (values.includes(value) || values.includes('*'))
        && (restrictions.includes(expected) || restrictions.includes('*') || (resource === 'repo' && restrictions.length === 0));
    });
  return {
    profile: legacy || matches('rpc', 'lxm', 'app.bsky.actor.getProfile', 'aud', proxy),
    scrobble: legacy || matches('repo', 'collection', 'fm.teal.feed.play', 'action', 'create'),
    status: legacy || ['create', 'update', 'delete'].every(action => matches('repo', 'collection', 'fm.teal.actor.status', 'action', action)),
  };
}

export function normalizeAppView(value: string) {
  const url = new URL(value.trim());
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname
    || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid AppView URL');
  }
  return url.href.replace(/\/+$/, '');
}

export function normalizeProxy(value: string) {
  const proxy = value.trim();
  if (!/^did:[a-z0-9]+:[A-Za-z0-9._:%-]+#[A-Za-z0-9._-]+$/.test(proxy)) {
    throw new Error('Invalid ATProto service reference');
  }
  return proxy;
}
