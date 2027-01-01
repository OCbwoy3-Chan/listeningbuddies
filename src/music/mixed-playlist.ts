import { createAudioPlayer, type AudioPlayer, type AudioPlaylistStatus, type AudioMetadata } from 'expo-audio';

import { appleMusic, type AppleMusicEvent } from './apple-music';
import { localDownloadUri } from './downloads';
import { getArtworkUrl, type NavidromeConnection as Connection, type NavidromeSong as Song } from './navidrome';
import { linkCopies, resolveRecording, sameRecording } from './recordings';
import { availableCopies, isApple, provider, rawId, serverFor } from './sources';
import { getStreamUrl } from './subsonic';

type Status = AudioPlaylistStatus & { error?: unknown };
type Candidate = { copy: Song; uri?: string };
type Source = { song: Song; uri: string; name: string };
export const queueKey = (song: Song) => song.queueKey ?? song.id;

async function candidates(connection: Connection, song: Song, downloads: boolean) {
  const copies = availableCopies(connection, song);
  const items: Candidate[] = [];
  for (const copy of copies) {
    if (isApple(copy.id)) {
      if (!downloads) items.push({ copy });
      continue;
    }
    const server = serverFor(connection, copy.id);
    const raw = { ...copy, id: rawId(copy.id) };
    const uri = downloads ? await localDownloadUri(server, raw.id).catch(() => undefined) : getStreamUrl(server, raw, true);
    if (uri) items.push({ copy, uri });
  }
  return items;
}

// One logical queue, with exactly one active audio session. A source change for
// the same occurrence keeps the index and listening progress intact.
export class MixedPlaylist {
  private queue: Song[] = [];
  private native?: AudioPlayer;
  private subscription?: { remove: () => void };
  private unsubscribe: () => void;
  private listener?: (status: Status) => void;
  private revision = 0;
  private wantsPlay = false;
  private appleId?: string;
  private activeSource?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private fallback?: () => void;
  private stopped = Promise.resolve();
  private downloaded: Song[] = [];
  private state: Status = {
    id: 'listening-buddies', currentIndex: 0, trackCount: 0, currentTime: 0,
    duration: 0, playing: false, isBuffering: false, isLoaded: false, playbackRate: 1,
    muted: false, volume: 1, loop: 'none', didJustFinish: false,
  };

  constructor(private connection: Connection) {
    this.unsubscribe = appleMusic.subscribe(event => this.onApple(event));
  }

  updateConnection(connection: Connection, downloaded: Song[]) {
    this.connection = connection;
    this.downloaded = downloaded;
    const source = this.activeSource;
    if (source && connection.library && !connection.library.priority.includes(source)) {
      this.fallback?.();
    }
  }

  get currentStatus() { return this.state; }
  get currentIndex() { return this.state.currentIndex; }
  get trackCount() { return this.queue.length; }
  get playing() { return this.state.playing; }
  get isLoaded() { return this.state.isLoaded; }
  get currentTime() { return this.state.currentTime; }
  get duration() { return this.state.duration; }
  get volume() { return this.state.volume; }
  set volume(value: number) {
    this.state.volume = value;
    if (this.native) this.native.volume = value;
  }
  get loop() { return this.state.loop; }
  set loop(value: AudioPlaylistStatus['loop']) { this.state.loop = value; }
  addListener(_event: 'playlistStatusUpdate', handler: (status: Status) => void) {
    this.listener = handler;
    return { remove: () => { this.listener = undefined; } };
  }
  add(source: Source) { this.queue.push(source.song); }
  remove(index: number) { this.queue.splice(index, 1); }
  clearLockScreenControls() { this.native?.clearLockScreenControls(); }
  updateLockScreenMetadata(metadata: AudioMetadata) { this.native?.updateLockScreenMetadata(metadata); }
  clear() {
    this.revision++;
    this.wantsPlay = false;
    this.queue = [];
    this.release();
  }
  destroy() {
    this.clear();
    this.unsubscribe();
    void appleMusic.setTransport(false).catch(() => {});
  }

  private release() {
    clearTimeout(this.timer);
    this.fallback = undefined;
    this.activeSource = undefined;
    this.subscription?.remove();
    this.subscription = undefined;
    if (this.native) {
      this.native.clearLockScreenControls();
      this.native.pause();
      this.native.remove();
      this.native = undefined;
    }
    if (this.appleId) {
      this.appleId = undefined;
      this.stopped = appleMusic.stop().catch(() => {});
    }
  }

  private emit(values: Partial<Status>) {
    const started = !this.state.playing && values.playing;
    this.state = { ...this.state, error: undefined, didJustFinish: false, trackCount: this.trackCount, ...values };
    this.listener?.(this.state);
    if (started) this.prefetch();
  }

  private onApple(event: AppleMusicEvent) {
    if (event.id && event.id !== this.appleId) return;
    if (event.type === 'next') return this.next();
    if (event.type === 'previous') {
      if (this.currentTime > 3 || !this.currentIndex) void this.seekTo(0).catch(() => {});
      else this.skipTo(this.currentIndex - 1);
      return;
    }
    if (!this.appleId) return;
    if (event.type === 'ended') return this.finish();
    if (event.type === 'error') return this.fallback?.();
    if (event.type === 'status') {
      clearTimeout(this.timer);
      this.emit({ currentTime: event.position ?? 0, duration: event.duration || this.duration,
        playing: !!event.playing, isLoaded: true, isBuffering: false });
    }
  }

  private prefetch() {
    const next = this.queue[this.currentIndex + 1];
    if (next && this.connection.library) void resolveRecording(this.connection, next).catch(() => {});
  }

  private finish() {
    const next = this.loop === 'single' ? this.currentIndex : this.currentIndex + 1;
    if (next < this.trackCount || this.loop === 'all') {
      this.emit({ playing: false, currentTime: this.duration, didJustFinish: true });
      this.wantsPlay = true;
      this.skipTo(next % this.trackCount);
    } else {
      this.wantsPlay = false;
      this.emit({ playing: false, currentTime: this.duration, didJustFinish: true });
    }
  }

  next() {
    if (this.trackCount && (this.currentIndex + 1 < this.trackCount || this.loop === 'all')) {
      this.wantsPlay = true;
      this.skipTo((this.currentIndex + 1) % this.trackCount);
    }
  }
  play() {
    this.wantsPlay = true;
    if (this.native) this.native.play();
    else if (this.appleId) void appleMusic.play().catch(() => this.fallback?.());
  }
  pause() {
    this.wantsPlay = false;
    if (this.native) this.native.pause();
    else if (this.appleId) void appleMusic.pause().catch(() => {});
  }
  async seekTo(seconds: number) {
    if (this.native) await this.native.seekTo(seconds);
    else if (this.appleId) await appleMusic.seek(seconds);
    this.emit({ currentTime: seconds });
  }

  skipTo(index: number) {
    const song = this.queue[index];
    if (!song) return;
    const run = ++this.revision;
    this.release();
    this.emit({ currentIndex: index, currentTime: 0, duration: song.duration ?? 0, isLoaded: false, isBuffering: true, playing: false });
    void this.prepare(song, run).catch(() => {
      if (run === this.revision) this.emit({ playing: false, isBuffering: false, error: true });
    });
  }

  private async prepare(song: Song, run: number) {
    song = linkCopies(song, this.downloaded.filter(copy => sameRecording(song, copy)));
    const knownDownloads = await candidates(this.connection, song, true);
    if (run !== this.revision) return;
    const knownRemote = await candidates(this.connection, song, false);
    const attempted = new Set<string>();
    const choiceKey = (choice: Candidate) => choice.copy.id + ':' + (choice.uri ?? 'apple');
    let choices = knownDownloads;
    let attemptedRemote = false;
    const preferred = song.preferredSource ?? this.connection.library?.priority[0];
    const preferredKnown = knownRemote.filter(choice => provider(choice.copy.id) === preferred);
    if (song.preferredSource) choices = [...knownDownloads.filter(choice => provider(choice.copy.id) === preferred), ...preferredKnown].sort((a, b) =>
      Number(provider(b.copy.id) === preferred) - Number(provider(a.copy.id) === preferred));
    else if (preferredKnown.length) choices = [...knownDownloads, ...preferredKnown];
    const attempt = async () => {
      if (run !== this.revision) return;
      this.release();
      await this.stopped;
      if (run !== this.revision) return;
      choices = choices.filter(choice => this.connection.library?.priority.includes(provider(choice.copy.id)));
      if (!choices.length && !attemptedRemote) {
        attemptedRemote = true;
        const matched = await resolveRecording(this.connection, song);
        choices = [...await candidates(this.connection, matched, true), ...await candidates(this.connection, matched, false)]
          .filter(choice => !attempted.has(choiceKey(choice)));
        if (song.preferredSource) choices.sort((a, b) => Number(provider(b.copy.id) === preferred) - Number(provider(a.copy.id) === preferred));
        if (run !== this.revision) return;
      }
      choices = choices.filter(choice => this.connection.library?.priority.includes(provider(choice.copy.id)));
      const choice = choices.shift();
      if (!choice) {
        this.emit({ playing: false, isBuffering: false, error: true });
        return;
      }
      attempted.add(choiceKey(choice));
      this.activeSource = provider(choice.copy.id);
      const position = this.currentTime;
      const retry = () => {
        if (run === this.revision && this.fallback === retry) void attempt().catch(() => {
          if (run === this.revision) this.emit({ playing: false, isBuffering: false, error: true });
        });
      };
      this.fallback = retry;
      this.timer = setTimeout(retry, 15000);
      try {
        if (choice.uri) {
          this.loadAudio(choice.uri, song, position, retry);
        } else {
          const copy = choice.copy;
          this.appleId = copy.libraryId ?? copy.catalogId ?? rawId(copy.id);
          const autoplay = this.wantsPlay;
          await appleMusic.load(this.appleId, !!copy.libraryId, position, autoplay);
          if (this.fallback === retry && autoplay !== this.wantsPlay) {
            if (this.wantsPlay) this.play(); else this.pause();
          }
        }
      } catch { retry(); }
    };
    await attempt();
  }

  private loadAudio(uri: string, song: Song, position: number, retry: () => void) {
    const player = createAudioPlayer({ uri });
    this.native = player;
    player.volume = this.volume;
    let resume = position;
    this.subscription = player.addListener('playbackStatusUpdate', status => {
      if (this.native !== player) return;
      if (status.error) return retry();
      if (status.didJustFinish) return this.finish();
      if (status.isLoaded) {
        clearTimeout(this.timer);
        if (resume > 0) {
          const seek = resume;
          resume = 0;
          void player.seekTo(seek).then(() => { if (this.native === player && this.wantsPlay) player.play(); }).catch(retry);
          return;
        }
      }
      this.emit({ playing: status.playing, isLoaded: status.isLoaded, isBuffering: status.isBuffering,
        duration: status.duration || this.duration, currentTime: status.isLoaded ? status.currentTime : this.currentTime });
    });
    player.setActiveForLockScreen(true, { title: song.title, albumTitle: song.album, artist: song.artist,
      artworkUrl: song.coverArt ? getArtworkUrl(this.connection, song.coverArt, 400) : undefined });
    void appleMusic.setTransport(true).catch(() => {});
    void appleMusic.setFavorite(true, !!song.starred).catch(() => {});
    if (this.wantsPlay && !resume) player.play();
  }
}
