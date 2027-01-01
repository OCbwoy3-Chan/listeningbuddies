import { appleMusic } from './apple-music';
import { lookup } from './music-cache';
import { mbid, musicBrainzJson } from './musicbrainz';
import { appleId, rawId } from './sources';

export function appleArtworkRef(artist?: string, album?: string, device?: string) {
  if (!device && (!artist || !album)) return undefined;
  return appleId('artwork:' + encodeURIComponent(JSON.stringify([artist, album, device])));
}

export const isAppleArtworkRef = (id?: string) => !!id?.startsWith('lb:apple:artwork:');

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');

export async function resolveAppleArtwork(id: string, size: number, signal?: AbortSignal) {
  const [artist, album, device] = JSON.parse(decodeURIComponent(rawId(id).slice(8))) as [string | null, string | null, string | null];
  if (device && /^media:\d+$/.test(device)) {
    const artwork = await appleMusic.artwork(device, size).catch(() => null);
    if (artwork) return artwork;
  }
  if (!artist || !album || signal?.aborted) return null;
  const key = 'album-artwork:' + JSON.stringify([normalize(artist), normalize(album)]);
  const group = await lookup<string>(key, async () => {
    const query = 'releasegroup:"' + album.replaceAll('"', '') + '" AND artist:"' + artist.replaceAll('"', '') + '"';
    const response = await musicBrainzJson<{ 'release-groups': { id: string; title: string; 'artist-credit': { name: string }[] }[] }>(
      '/ws/2/release-group?fmt=json&limit=10&query=' + encodeURIComponent(query), signal);
    const matches = response['release-groups'].filter(item => normalize(item.title) === normalize(album) &&
      normalize(item['artist-credit'].map(credit => credit.name).join(', ')) === normalize(artist));
    return matches.length === 1 ? mbid(matches[0].id) ?? null : null;
  }, signal);
  return group ? 'https://coverartarchive.org/release-group/' + group + '/front-500' : null;
}
