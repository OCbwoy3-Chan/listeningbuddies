import type { MMKV } from 'react-native-mmkv';

import type { RecentCollection } from './recent-collections';
import type { NavidromeSong } from './navidrome';

export type PlaybackSnapshot = {
  current: NavidromeSong | null;
  queue: NavidromeSong[];
  collectionQueue?: boolean;
  sourcePlaylist?: { id: string; name: string } | null;
  recentlyPlayed: NavidromeSong[];
  recentCollections?: RecentCollection[];
  shuffledIds: string[] | null;
  repeat: 'off' | 'all' | 'one';
  autoplay?: boolean;
  volume: number;
  position: number;
};

let storage: Promise<MMKV> | undefined;

function getStorage() {
  storage ??= import('react-native-mmkv')
    .then(({ createMMKV }) => createMMKV({ id: 'listeningbuddies.playback' }))
    .catch((error: unknown) => {
      storage = undefined;
      throw error;
    });
  return storage;
}

function normalizeSong(value: unknown): NavidromeSong | null {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string'
    || !('title' in value) || typeof value.title !== 'string') return null;
  const song: NavidromeSong = { id: value.id, title: value.title };
  for (const field of ['artist', 'artistId', 'album', 'albumId', 'genre', 'coverArt', 'suffix', 'starred', 'musicBrainzId', 'recordingMbId', 'trackMbId', 'releaseMbId', 'catalogId', 'libraryId', 'preferredSource', 'queueKey'] as const) {
    if (field in value && typeof (value as Record<string, unknown>)[field] === 'string') {
      song[field] = (value as Record<string, string>)[field];
    }
  }
  for (const field of ['track', 'discNumber', 'year', 'playCount'] as const) {
    const number = (value as Record<string, unknown>)[field];
    if (typeof number === 'number' && Number.isFinite(number)) song[field] = number;
  }
  if ('artists' in value && Array.isArray(value.artists)) {
    song.artists = value.artists.filter((artist): artist is { id: string; name: string } =>
      !!artist && typeof artist.id === 'string' && typeof artist.name === 'string').map(artist => ({
        id: artist.id, name: artist.name,
        musicBrainzId: 'musicBrainzId' in artist && typeof artist.musicBrainzId === 'string' ? artist.musicBrainzId : undefined,
      }));
  }
  if ('isrc' in value) {
    if (typeof value.isrc === 'string') song.isrc = value.isrc;
    else if (Array.isArray(value.isrc)) song.isrc = value.isrc.filter((code): code is string => typeof code === 'string');
  }
  if ('duration' in value && typeof value.duration === 'number' && Number.isFinite(value.duration)) {
    song.duration = Math.max(0, value.duration);
  }
  if ('copies' in value && Array.isArray(value.copies)) song.copies = value.copies.map(copy => normalizeSong({ ...copy, copies: undefined })).filter((copy): copy is NavidromeSong => copy !== null);
  return song;
}

function normalizeQueue(value: unknown): NavidromeSong[] {
  if (!Array.isArray(value)) return [];
  return value.map(normalizeSong).filter((song): song is NavidromeSong => song !== null);
}

export async function openPlaybackStorage(account: string) {
  try {
    const mmkv = await getStorage();
    const key = `playback.v1.${account}`;
    let saved: PlaybackSnapshot | null = null;
    try {
      const value = JSON.parse(mmkv.getString(key) ?? 'null');
      if (value && typeof value === 'object') {
        saved = {
          current: normalizeSong(value.current),
          queue: normalizeQueue(value.queue),
          collectionQueue: value.collectionQueue === true,
          sourcePlaylist: typeof value.sourcePlaylist?.id === 'string' && typeof value.sourcePlaylist?.name === 'string'
            ? { id: value.sourcePlaylist.id, name: value.sourcePlaylist.name } : null,
          recentlyPlayed: normalizeQueue(value.recentlyPlayed).slice(0, 20),
          recentCollections: Array.isArray(value.recentCollections) ? value.recentCollections.filter((item: RecentCollection) => item && typeof item.id === "string" && typeof item.name === "string" && ["album", "playlist", "favorites", "song", "mix"].includes(item.kind)).slice(0, 80) : undefined,
          shuffledIds: Array.isArray(value.shuffledIds) ? value.shuffledIds.filter((id: unknown) => typeof id === 'string') : null,
          autoplay: value.autoplay === true,
          repeat: value.repeat === 'all' || value.repeat === 'one' ? value.repeat : 'off',
          volume: Number.isFinite(value.volume) ? Math.min(1, Math.max(0, value.volume)) : 1,
          position: Number.isFinite(value.position) ? Math.max(0, value.position) : 0,
        };
      }
    } catch {
      // A damaged snapshot should never prevent playback.
    }
    if (saved) {
      try {
        const position = JSON.parse(mmkv.getString(`${key}.position`) ?? 'null');
        if (position?.id === (saved.current?.queueKey ?? saved.current?.id) && Number.isFinite(position?.seconds)) saved.position = Math.max(0, position.seconds);
      } catch {
        // The last full snapshot is still usable.
      }
      const volume = mmkv.getNumber(`${key}.volume`);
      if (volume !== undefined && Number.isFinite(volume)) saved.volume = Math.max(0, Math.min(1, volume));
    }
    return {
      saved,
      savePosition: (id: string, seconds: number) => {
        try { mmkv.set(`${key}.position`, JSON.stringify({ id, seconds })); } catch { /* Optional persistence. */ }
      },
      saveVolume: (volume: number) => {
        try { mmkv.set(`${key}.volume`, volume); } catch { /* Optional persistence. */ }
      },
      save: (snapshot: PlaybackSnapshot) => {
        try {
          mmkv.set(key, JSON.stringify({
            ...snapshot,
            current: normalizeSong(snapshot.current),
            queue: normalizeQueue(snapshot.queue),
            recentlyPlayed: normalizeQueue(snapshot.recentlyPlayed),
          }));
        } catch { /* Playback remains available. */ }
      },
    };
  } catch {
    // MMKV is unavailable in some development environments.
    return null;
  }
}

