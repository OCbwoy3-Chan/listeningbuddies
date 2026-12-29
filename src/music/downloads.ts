import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { Platform } from 'react-native';

import { navidromeUrl, type NavidromeConnection, type NavidromeSong } from './navidrome';

const digest = (value: string) => bytesToHex(sha256(utf8ToBytes(value)));
export const nativeDownloadsSupported = Platform.OS === 'ios' || Platform.OS === 'android';
export const downloadAccountKey = (connection: NavidromeConnection) => digest(JSON.stringify([connection.server, connection.username]));
const songKey = (id: string) => digest(id);
type DownloadRecord = { song: NavidromeSong; extension: string; size: number };
const extensionFor = (song: NavidromeSong) => /^[a-z0-9]{1,8}$/i.test(song.suffix ?? '') ? song.suffix!.toLowerCase() : 'audio';

async function getFiles(connection: NavidromeConnection) {
  const { Directory, File, Paths } = await import('expo-file-system');
  const directory = new Directory(Paths.document, 'offline-music-v1', downloadAccountKey(connection));
  return { directory, File };
}

async function readRecord(connection: NavidromeConnection, id: string) {
  const { directory, File } = await getFiles(connection);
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

export async function listDownloads(connection: NavidromeConnection): Promise<NavidromeSong[]> {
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

export async function downloadSong(connection: NavidromeConnection, song: NavidromeSong, signal: AbortSignal) {
  if (!nativeDownloadsSupported || signal.aborted) throw new Error('Downloads unavailable');
  if (await localDownloadUri(connection, song.id)) return;
  const { directory, File } = await getFiles(connection);
  directory.create({ intermediates: true, idempotent: true });
  const key = songKey(song.id);
  const extension = extensionFor(song);
  const partial = new File(directory, `${key}.part`);
  const output = new File(directory, `${key}.audio.${extension}`);
  const metadata = new File(directory, `${key}.json`);
  const stagedMetadata = new File(directory, `${key}.json.part`);
  let moved = false;
  try {
    await File.downloadFileAsync(navidromeUrl(connection, 'download', { id: song.id }), partial, { idempotent: true, signal });
    const size = partial.size;
    if (signal.aborted || !size || (song.size && size !== song.size)) throw new Error('Incomplete download');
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
