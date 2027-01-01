import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { Platform } from 'react-native';

import { getStreamUrl, navidromeUrl, type NavidromeConnection, type NavidromeSong } from './navidrome';
import { availableCopies, isApple, provider, rawId, serverFor, sourceId, withSource } from './sources';

const digest = (value: string) => bytesToHex(sha256(utf8ToBytes(value)));
export const nativeDownloadsSupported = Platform.OS === 'ios' || Platform.OS === 'android';
export const downloadAccountKey = (connection: NavidromeConnection) => digest(JSON.stringify([connection.server, connection.username]));
const songKey = (id: string) => digest(id);
type DownloadRecord = { song: NavidromeSong; extension: string; size: number };
const iosFormats = ['mp3', 'm4a', 'aac', 'alac', 'flac', 'wav', 'aiff', 'aif', 'caf', 'mp4'];
const extensionFor = (song: NavidromeSong) => /^[a-z0-9]{1,8}$/i.test(song.suffix ?? '') ? song.suffix!.toLowerCase() : 'audio';

async function getFiles(connection: NavidromeConnection, cache = false) {
  const { Directory, File, Paths } = await import('expo-file-system');
  const directory = new Directory(cache ? Paths.cache : Paths.document, cache ? 'playback-music-v1' : 'offline-music-v1', downloadAccountKey(connection));
  return { directory, File };
}

async function readRecord(connection: NavidromeConnection, id: string, cache = false) {
  const { directory, File } = await getFiles(connection, cache);
  const key = songKey(id);
  const metadata = new File(directory, `${key}.json`);
  if (!metadata.exists) return null;
  const record: DownloadRecord = JSON.parse(await metadata.text());
  if (record.song?.id !== id || typeof record.song.title !== 'string' || !/^[a-z0-9]{1,8}$/.test(record.extension) || !(record.size > 0)) return null;
  const audio = new File(directory, `${key}.audio.${record.extension}`);
  return audio.exists && audio.size === record.size ? { record, audio, metadata } : null;
}

export async function localDownloadUri(connection: NavidromeConnection, id: string) {
  if (!nativeDownloadsSupported) return undefined;
  try { return (await readRecord(connection, id))?.audio.uri; } catch { return undefined; }
}

export function downloadableCopies(connection: NavidromeConnection, song: NavidromeSong) {
  return availableCopies(connection, song).filter(copy => !isApple(copy.id)).map(copy => {
    if (!connection.library || provider(copy.id)) return copy;
    return withSource(sourceId(serverFor(connection, copy.id)), copy);
  });
}

export function downloadSource(connection: NavidromeConnection, song: NavidromeSong) {
  const server = serverFor(connection, song.id);
  const { copies, preferredSource, queueKey, ...track } = song;
  // Keep the existing per-account directory and raw Subsonic IDs on disk.
  const id = (value?: string) => value === undefined ? undefined : rawId(value);
  return { server, song: {
    ...track, id: rawId(song.id), coverArt: id(song.coverArt), albumId: id(song.albumId), artistId: id(song.artistId),
    artists: song.artists?.map(artist => ({ ...artist, id: rawId(artist.id) })),
  } };
}

export async function listDownloads(connection: NavidromeConnection): Promise<NavidromeSong[]> {
  if (connection.library) {
    const results = await Promise.all([...connection.library.servers.entries()].map(async ([id, server]) =>
      (await listDownloads(server)).map(song => withSource(id, song))));
    return results.flat();
  }
  if (!nativeDownloadsSupported) return [];
  const { directory, File } = await getFiles(connection);
  if (!directory.exists) return [];
  const songs: NavidromeSong[] = [];
  const files = directory.list();
  for (const file of files) {
    if (!(file instanceof File) || !/^[a-f0-9]{64}\.json$/.test(file.name)) continue;
    try {
      const record: DownloadRecord = JSON.parse(await file.text());
      if (!record.song?.id || file.name !== `${songKey(record.song.id)}.json` || !/^[a-z0-9]{1,8}$/.test(record.extension)) continue;
      const audio = new File(directory, `${songKey(record.song.id)}.audio.${record.extension}`);
      if (typeof record.song.title === 'string' && record.size > 0 && audio.exists && audio.size === record.size) songs.push(record.song);
    } catch { /* Skip damaged downloads. */ }
  }
  return songs;
}

export async function downloadSong(connection: NavidromeConnection, song: NavidromeSong, signal: AbortSignal, onProgress?: (fraction: number) => void, cache = false) {
  if (!nativeDownloadsSupported || signal.aborted) throw new Error('Downloads unavailable');
  if (await readRecord(connection, song.id, cache).catch(() => null)) return;
  const { directory, File } = await getFiles(connection, cache);
  directory.create({ intermediates: true, idempotent: true });
  const key = songKey(song.id);
  const transcode = cache && Platform.OS === 'ios' && !iosFormats.includes(song.suffix?.toLowerCase() ?? '');
  const extension = transcode ? 'mp3' : extensionFor(song);
  const partial = new File(directory, `${key}.part`);
  const output = new File(directory, `${key}.audio.${extension}`);
  const metadata = new File(directory, `${key}.json`);
  const stagedMetadata = new File(directory, `${key}.json.part`);
  let moved = false;
  try {
    await File.downloadFileAsync(navidromeUrl(connection, transcode ? 'stream' : 'download', transcode ? { id: song.id, format: 'mp3' } : { id: song.id }), partial, { idempotent: true, signal, onProgress: ({ bytesWritten, totalBytes }) => {
      const total = totalBytes > 0 ? totalBytes : song.size;
      if (total && total > 0) onProgress?.(Math.min(0.99, bytesWritten / total));
    } });
    const size = partial.size;
    if (signal.aborted || !size || (!transcode && song.size && size !== song.size)) throw new Error('Incomplete download');
    const handle = partial.open();
    try {
      const bytes = await handle.readBytes(Math.min(size, 128));
      const header = String.fromCharCode(...bytes).replace(/^\xEF\xBB\xBF/, '').trimStart();
      // Subsonic can return JSON/XML errors with HTTP 200 instead of media.
      if (/^[<{\[]/.test(header)) throw new Error('Server did not return audio');
    } finally { handle.close(); }
    if (output.exists) output.delete();
    await partial.move(output);
    moved = true;
    stagedMetadata.create({ overwrite: true });
    await stagedMetadata.write(JSON.stringify({ song, extension, size } satisfies DownloadRecord));
    if (metadata.exists) metadata.delete();
    await stagedMetadata.move(metadata);
  } catch (error) {
    if (moved && output.exists) output.delete();
    throw error;
  } finally {
    // move() mutates the source URI; construct fresh temporary references for cleanup.
    for (const name of [`${key}.part`, `${key}.json.part`]) {
      const temp = new File(directory, name);
      if (temp.exists) temp.delete();
    }
  }
}

export async function removeDownload(connection: NavidromeConnection, song: NavidromeSong) {
  const record = await readRecord(connection, song.id);
  if (!record) return;
  record.audio.delete();
  record.metadata.delete();
}

// Playback files live in the OS-managed cache, independently of offline downloads.
const caching = new Map<string, Promise<string | undefined>>();
const recentlyCached = new Map<string, number>();
const webCache = new Map<string, string>();

export async function cachedPlaybackUri(connection: NavidromeConnection, id: string) {
  const offline = await localDownloadUri(connection, id);
  if (offline || !nativeDownloadsSupported) return offline;
  try { return (await readRecord(connection, id, true))?.audio.uri; } catch { return undefined; }
}

export async function playbackUri(connection: NavidromeConnection, song: NavidromeSong) {
  const offline = await localDownloadUri(connection, song.id);
  if (offline) return offline;
  const key = `${downloadAccountKey(connection)}:${songKey(song.id)}`;
  const existing = caching.get(key);
  if (existing) return existing;
  const task = (async () => {
    try {
      if (Platform.OS === 'web') {
        const cached = webCache.get(key);
        if (cached) {
          webCache.delete(key);
          webCache.set(key, cached);
          return cached;
        }
        const response = await fetch(getStreamUrl(connection, song));
        if (!response.ok) return undefined;
        const blob = await response.blob();
        if (!blob.size || /json|xml|text\//i.test(blob.type)) return undefined;
        const uri = URL.createObjectURL(blob);
        webCache.set(key, uri);
        if (webCache.size > 12) {
          const oldest = webCache.keys().next().value;
          if (oldest) {
            URL.revokeObjectURL(webCache.get(oldest)!);
            webCache.delete(oldest);
          }
        }
        return uri;
      }
      if (!nativeDownloadsSupported) return undefined;
      recentlyCached.set(key, Date.now());
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 120000);
      try { await downloadSong(connection, song, controller.signal, undefined, true); }
      finally { clearTimeout(timeout); }
      const record = await readRecord(connection, song.id, true);
      const { directory, File } = await getFiles(connection, true);
      // Keep a small rolling cache and leave in-flight downloads alone.
      const entries = directory.list();
      const files = entries.filter((file) => file instanceof File && /^[a-f0-9]{64}\.json$/.test(file.name));
      const prefix = `${downloadAccountKey(connection)}:`;
      files.sort((a, b) => (recentlyCached.get(prefix + b.name.slice(0, 64)) ?? 0) - (recentlyCached.get(prefix + a.name.slice(0, 64)) ?? 0));
      for (const metadata of files.slice(12)) {
        const hash = metadata.name.slice(0, 64);
        if (caching.has(prefix + hash)) continue;
        for (const file of entries) {
          if (file.name.startsWith(`${hash}.`)) file.delete();
        }
        recentlyCached.delete(prefix + hash);
      }
      return record?.audio.uri;
    } catch { return undefined; }
  })();
  caching.set(key, task);
  try { return await task; } finally { caching.delete(key); }
}
