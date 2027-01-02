import { cached, lookup } from './music-cache';
import { mbid, musicBrainzJson } from './musicbrainz';

export type BrainzRecording = {
  id: string;
  title: string;
  length?: number;
  isrcs?: string[];
  'artist-credit'?: { name: string; artist: { id: string; name: string } }[];
  releases?: { id: string; title: string; date?: string; 'release-group'?: { id: string } }[];
};

const normalize = (value?: string) => value?.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
const albumKey = (value?: string) => normalize(value).replace(/[\p{P}\s]+/gu, ' ').trim();
const quote = (value: string) => '"' + value.replace(/["\\]/g, '\\$&') + '"';

export async function brainzRecordings(title: string, artist: string | undefined, isrc: string | undefined, recordingId?: string, signal?: AbortSignal) {
  const id = mbid(recordingId);
  const query = isrc ? 'isrc:' + isrc : 'recording:' + quote(title) + ' AND artist:' + quote(artist ?? '');
  return await lookup<BrainzRecording[]>('mb-recordings-v1:' + (id ?? query), async () => {
    if (id) return [await musicBrainzJson<BrainzRecording>('/ws/2/recording/' + id + '?inc=isrcs+releases+artist-credits&fmt=json', signal)];
    const data = await musicBrainzJson<{ recordings?: BrainzRecording[] }>('/ws/2/recording?' + new URLSearchParams({ query, fmt: 'json', limit: '100' }), signal);
    return data.recordings ?? [];
  }, signal) ?? [];
}

export function cachedReleaseGroup(value?: string) {
  const id = mbid(value);
  return id ? cached<string>('mb-release-group-v1:' + id) ?? undefined : undefined;
}

export async function releaseGroupForRelease(value?: string, signal?: AbortSignal) {
  const id = mbid(value);
  if (!id) return null;
  return lookup<string>('mb-release-group-v1:' + id, async () => {
    const release = await musicBrainzJson<{ 'release-group'?: { id: string } }>('/ws/2/release/' + id + '?inc=release-groups&fmt=json', signal);
    return mbid(release['release-group']?.id) ?? null;
  }, signal);
}

export function cachedNamedReleaseGroup(album?: string, artist?: string) {
  return album && artist ? cached<string>('mb-release-group-name-v1:' + JSON.stringify([normalize(album), normalize(artist)])) ?? undefined : undefined;
}

export async function findReleaseGroup(album?: string, artist?: string, signal?: AbortSignal) {
  if (!album || !artist) return null;
  const key = JSON.stringify([normalize(album), normalize(artist)]);
  return lookup<string>('mb-release-group-name-v1:' + key, async () => {
    const query = 'releasegroup:' + quote(album) + ' AND artist:' + quote(artist);
    const data = await musicBrainzJson<{ 'release-groups'?: { id: string; title: string; 'artist-credit': { name: string }[] }[] }>(
      '/ws/2/release-group?' + new URLSearchParams({ query, fmt: 'json', limit: '100' }), signal);
    const ids = [...new Set((data['release-groups'] ?? []).filter(item =>
      albumKey(item.title) === albumKey(album) && normalize(item['artist-credit'].map(credit => credit.name).join(', ')) === normalize(artist)
    ).map(item => mbid(item.id)).filter(Boolean))];
    return ids.length === 1 ? ids[0]! : null;
  }, signal);
}
