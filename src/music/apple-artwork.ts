import { appleMusic } from './apple-music';
import { findReleaseGroup } from './musicbrainz-identity';
import { appleId, rawId } from './sources';

export function appleArtworkRef(artist?: string, album?: string, device?: string, catalogId?: string) {
  if (!device && !catalogId && (!artist || !album)) return undefined;
  return appleId('artwork:' + encodeURIComponent(JSON.stringify([artist, album, device, catalogId])));
}

export const isAppleArtworkRef = (id?: string) => !!id?.startsWith('lb:apple:artwork:');

export async function resolveAppleArtwork(id: string, size: number, signal?: AbortSignal, nativeOnly = false) {
  const [artist, album, device, catalogId] = JSON.parse(decodeURIComponent(rawId(id).slice(8))) as [string | null, string | null, string | null, string | null];
  if (device && /^media:\d+$/.test(device)) {
    const artwork = await appleMusic.artwork(device, size).catch(() => null);
    if (artwork) return artwork;
  }
  if (signal?.aborted || nativeOnly) return null;
  const store = await (await import('./apple-catalog')).storeAlbumArtwork(artist, album, catalogId, signal).catch(() => undefined);
  if (store) return store.replaceAll('{w}', String(size)).replaceAll('{h}', String(size));
  const group = await findReleaseGroup(album ?? undefined, artist ?? undefined, signal);
  return group ? 'https://coverartarchive.org/release-group/' + group + '/front-500' : null;
}
