import type { ExpoOAuthClient, OAuthClientMetadataInput } from '@atproto/oauth-client-expo';
import { Platform } from 'react-native';

import clientMetadata from '../../public/oauth-client-metadata.json';

let client: Promise<ExpoOAuthClient> | undefined;

export const oauthRedirectOptions = Platform.OS === 'web' ? {} : {
  redirect_uri: clientMetadata.redirect_uris[0] as `${string}.${string}:/${string}`,
};

export function isUnsupportedScope(error: unknown) {
  return typeof error === 'object' && error !== null && 'error' in error && error.error === 'invalid_scope';
}

export function getOAuthClient() {
  client ??= import('@atproto/oauth-client-expo')
    .then(({ ExpoOAuthClient }) => new ExpoOAuthClient({
      clientMetadata: clientMetadata as OAuthClientMetadataInput,
      handleResolver: 'https://bsky.social',
    }))
    .catch((error: unknown) => {
      client = undefined;
      throw error;
    });
  return client;
}
