import { createAudioPlayer, type AudioPlayer, type AudioPlaylistStatus, type AudioMetadata } from 'expo-audio';

import { AppState } from 'react-native';
import { appleMusic, type AppleMusicEvent } from './apple-music';
import { cachedPlaybackUri, localDownloadUri, playbackUri } from './downloads';
import { getArtworkUrl, type NavidromeConnection as Connection, type NavidromeSong as Song } from './navidrome';
import { linkCopies, resolveRecording, sameRecording } from './recordings';
import { availableCopies, isApple, provider, rawId, serverFor } from './sources';
import { getStreamUrl, navidromeUrl } from './subsonic';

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
    try {
      const server = serverFor(connection, copy.id);
      const raw = { ...copy, id: rawId(copy.id) };
      const uri = downloads ? await localDownloadUri(server, raw.id) : getStreamUrl(server, raw, true);
      if (uri) items.push({ copy, uri });
    } catch { /* An unavailable copy must not prevent other sources from playing. */ }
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
  private resolution?: AbortController;
  private prefetchResolution?: AbortController;
  private appleReady = false;
  private appleStatus?: AppleMusicEvent;
  private resumePosition?: number;
  private wantsPlay = false;
  private appleId?: string;
  private activeSource?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private fallback?: () => void;
  private stopped = Promise.resolve();
  private appleOperations = new Set<Promise<unknown>>();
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
    const changed = this.connection.salt !== connection.salt;
    this.connection = connection;
    this.downloaded = downloaded;
    if (!changed) return;
    this.prefetchResolution?.abort();
    const source = this.activeSource;
    const song = this.queue[this.currentIndex];
    if (!song || !connection.library) return;
    if ((source && !connection.library.priority.includes(source)) || (!source && this.state.isBuffering)) {
      // Re-resolve the current occurrence against the new registry, keeping its position.
      const run = ++this.revision;
      this.cancelResolution();
      this.release();
      this.emit({ playing: false, isLoaded: false, isBuffering: this.wantsPlay });
      void this.prepare(song, run).catch(() => {
        if (run === this.revision) this.emit({ playing: false, isBuffering: false, error: true });
      });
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
    this.cancelResolution();
    this.wantsPlay = false;
    this.queue = [];
    this.release();
  }
  async releaseForListenAlong() {
    this.clear();
    void appleMusic.endPlaybackTransition().catch(() => {});
    // A native MusicKit prepare/play can finish after its JS request was cancelled.
    // Wait for those commands to settle before the Swift owner acquires the shared player.
    await Promise.allSettled([...this.appleOperations]);
    await this.stopped;
    if (appleMusic.available) await appleMusic.stop();
    await appleMusic.setTransport(false);
    this.emit({ playing: false, isBuffering: false, isLoaded: false });
  }

  destroy() {
    this.clear();
    void appleMusic.endPlaybackTransition().catch(() => {});
    this.unsubscribe();
    void appleMusic.setTransport(false).catch(() => {});
  }

  private trackApple<T>(operation: Promise<T>): Promise<T> {
    this.appleOperations.add(operation);
    void operation.then(() => this.appleOperations.delete(operation), () => this.appleOperations.delete(operation));
    return operation;
  }

  private cancelResolution() {
    this.resolution?.abort();
    this.prefetchResolution?.abort();
  }

  private watch(retry: () => void, waiting: boolean) {
    if (!waiting) {
      clearTimeout(this.timer);
      this.timer = undefined;
    } else if (!this.timer) {
      this.timer = setTimeout(retry, 15000);
    }
  }

  private release() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.appleReady = false;
    this.appleStatus = undefined;
    this.resumePosition = undefined;
    this.fallback = undefined;
    this.activeSource = undefined;
    this.subscription?.remove();
    this.subscription = undefined;
    if (this.native) {
      const player = this.native;
      this.native = undefined;
      player.clearLockScreenControls();
      player.pause();
      player.remove();
    }
    if (this.appleId) {
      this.appleId = undefined;
      this.stopped = this.trackApple(appleMusic.stop()).catch(() => {});
    }
  }

  private emit(values: Partial<Status>) {
    const started = !this.state.playing && values.playing;
    this.state = { ...this.state, error: undefined, didJustFinish: false, trackCount: this.trackCount, ...values };
    this.listener?.(this.state);
    if (started && this.state.playing) {
      void appleMusic.endPlaybackTransition().catch(() => {});
      this.prefetch();
    } else if (values.error) {
      void appleMusic.endPlaybackTransition().catch(() => {});
    }
  }

  private onApple(event: AppleMusicEvent) {
    if (event.id && event.id !== this.appleId) return;
    if (event.type === 'next') return this.next();
    if (event.type === 'previous') {
      if (this.currentTime > 3 || !this.currentIndex) void this.seekTo(0).catch(() => {});
      else this.skipTo(this.currentIndex - 1);
      return;
    }
    if (!this.appleId || !event.id) return;
    if (!this.appleReady) {
      if (event.type === 'status') this.appleStatus = event;
      return;
    }
    if (event.type === 'ended') return this.finish();
    if (event.type === 'error') return this.fallback?.();
    if (event.type === 'status') {
      // A paused native transport event is also delivered by remote controls.
      if (this.state.playing && !event.playing) this.wantsPlay = false;
      if (event.playing && !this.state.playing && this.state.isLoaded) this.wantsPlay = true;
      const waiting = this.wantsPlay && !event.playing;
      const position = event.position ?? this.currentTime;
      if (this.fallback) {
        if (position > this.currentTime + 0.02) this.watch(this.fallback, false);
        this.watch(this.fallback, waiting || (this.wantsPlay && !!event.playing));
      }
      this.emit({ currentTime: position, duration: event.duration || this.duration,
        playing: !!event.playing, isLoaded: true, isBuffering: waiting });
    }
  }

  private prefetch() {
    const next = this.queue[this.currentIndex + 1];
    if (!next || !this.connection.library) return;
    this.prefetchResolution?.abort();
    const controller = new AbortController();
    this.prefetchResolution = controller;
    const connection = this.connection;
    void resolveRecording(connection, next, false, controller.signal).then(async resolved => {
      if (controller.signal.aborted) return;
      const copy = availableCopies(connection, resolved)[0];
      if (!copy || isApple(copy.id)) return;
      await playbackUri(serverFor(connection, copy.id), { ...copy, id: rawId(copy.id) });
    }).catch(() => {});
  }

  private finish() {
    if (this.fallback) this.watch(this.fallback, false);
    const next = this.loop === 'single' ? this.currentIndex : this.currentIndex + 1;
    if (next < this.trackCount || this.loop === 'all') {
      this.wantsPlay = true;
      this.emit({ playing: false, currentTime: this.duration, didJustFinish: true });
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
    const retry = this.fallback;
    if (retry && !this.playing && (this.native || this.appleId)) this.watch(retry, true);
    if (this.native && this.resumePosition === undefined) this.native.play();
    else if (this.appleId) void this.trackApple(appleMusic.play()).catch(() => { if (this.fallback === retry) retry?.(); });
  }
  pause() {
    this.wantsPlay = false;
    void appleMusic.endPlaybackTransition().catch(() => {});
    if (this.state.isLoaded && this.fallback) this.watch(this.fallback, false);
    if (this.native) this.native.pause();
    else if (this.appleId) void this.trackApple(appleMusic.pause()).catch(() => {});
  }
  async seekTo(seconds: number) {
    const run = this.revision;
    const attempt = this.fallback;
    if (this.native && this.state.isLoaded && this.resumePosition === undefined) await this.native.seekTo(seconds);
    else if (this.appleId && this.appleReady) await this.trackApple(appleMusic.seek(seconds));
    else if (this.native) this.resumePosition = seconds;
    if (run === this.revision && this.fallback === attempt) this.emit({ currentTime: seconds });
  }

  skipTo(index: number) {
    const song = this.queue[index];
    if (!song) return;
    const run = ++this.revision;
    this.cancelResolution();
    this.release();
    this.emit({ currentIndex: index, currentTime: 0, duration: song.duration ?? 0, isLoaded: false, isBuffering: true, playing: false });
    void this.prepare(song, run).catch(() => {
      if (run === this.revision) this.emit({ playing: false, isBuffering: false, error: true });
    });
  }

  private async prepare(song: Song, run: number) {
    const controller = new AbortController();
    this.resolution = controller;
    song = linkCopies(song, this.downloaded.filter(copy => sameRecording(song, copy)));
    const knownDownloads = await candidates(this.connection, song, true);
    if (run !== this.revision) return;
    const knownRemote = await candidates(this.connection, song, false);
    if (run !== this.revision) return;
    const attempted = new Set<string>();
    const choiceKey = (choice: Candidate) => choice.copy.id + ':' + (choice.uri ?? 'apple');
    let choices = knownDownloads;
    let attemptedRemote = false;
    const preferred = song.preferredSource ?? this.connection.library?.priority[0];
    const preferredKnown = knownRemote.filter(choice => provider(choice.copy.id) === preferred);
    if (song.preferredSource) {
      // A manual source choice takes precedence over downloads from other sources.
      choices = [...knownDownloads.filter(choice => provider(choice.copy.id) === preferred), ...preferredKnown];
    } else if (preferredKnown.length) {
      choices = [...knownDownloads, ...preferredKnown];
    }
    const attempt = async () => {
      if (run !== this.revision) return;
      this.release();
      this.emit({ playing: false, isLoaded: false, isBuffering: this.wantsPlay });
      await this.stopped;
      if (run !== this.revision) return;
      choices = choices.filter(choice => this.connection.library?.priority.includes(provider(choice.copy.id)));
      if (!choices.length && !attemptedRemote) {
        attemptedRemote = true;
        const matched = await resolveRecording(this.connection, song, false, controller.signal).catch(() => song);
        if (run !== this.revision) return;
        choices = [...await candidates(this.connection, matched, true), ...await candidates(this.connection, matched, false)]
          .filter(choice => !attempted.has(choiceKey(choice)));
        if (song.preferredSource) choices.sort((a, b) =>
          Number(provider(b.copy.id) === preferred) - Number(provider(a.copy.id) === preferred));
        if (run !== this.revision) return;
      }
      choices = choices.filter(choice => this.connection.library?.priority.includes(provider(choice.copy.id)));
      const choice = choices.shift();
      if (!choice) {
        // An explicitly disabled source may leave the current recording unavailable.
        // Continue to the next enabled recording if playback was in progress.
        if (this.wantsPlay && !availableCopies(this.connection, song).length) {
          const index = this.queue.findIndex((item, index) => index > this.currentIndex && availableCopies(this.connection, item).length > 0);
          if (index >= 0) {
            this.skipTo(index);
            return;
          }
        }
        this.wantsPlay = false;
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
      try {
        if (choice.uri) {
          const copy = choice.copy;
          const server = serverFor(this.connection, copy.id);
          const raw = { ...copy, id: rawId(copy.id) };
          // shortcut: stream an uncached background track to keep the audio transition inside iOS's limited background time.
          const uri = choice.uri.startsWith('file:') ? choice.uri
            : AppState.currentState !== 'active' ? await cachedPlaybackUri(server, raw.id) ?? (choice.uri.includes('format=raw') ? choice.uri : navidromeUrl(server, 'stream', { id: raw.id, format: 'mp3' }))
              : await playbackUri(server, raw);
          if (run !== this.revision || this.fallback !== retry) return;
          if (!uri) throw new Error('Could not cache song for playback');
          this.watch(retry, true);
          this.loadAudio(uri, song, this.currentTime, retry);
        } else {
          this.watch(retry, true);
          const copy = choice.copy;
          this.appleId = copy.libraryId ?? copy.catalogId ?? rawId(copy.id);
          const autoplay = this.wantsPlay;
          if (rawId(copy.id).startsWith('store:')) {
            this.appleId = rawId(copy.id).slice(6);
            await this.trackApple(appleMusic.loadStore(this.appleId, position, autoplay, copy.duration ?? song.duration ?? 0));
          } else {
            await this.trackApple(appleMusic.load(this.appleId, !!copy.libraryId, position, autoplay));
          }
          if (run !== this.revision || this.fallback !== retry) return;
          this.appleReady = true;
          if (this.currentTime !== position) {
            await this.trackApple(appleMusic.seek(this.currentTime));
            if (run !== this.revision || this.fallback !== retry) return;
          }
          const desired = this.wantsPlay;
          if (this.appleStatus && autoplay === desired) this.onApple(this.appleStatus);
          else {
            this.watch(retry, this.wantsPlay);
            this.emit({ isLoaded: true, isBuffering: this.wantsPlay });
          }
          if (this.fallback === retry && autoplay !== desired) {
            if (desired) this.play(); else this.pause();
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
    this.resumePosition = position > 0 ? position : undefined;
    let seeking = false;
    this.subscription = player.addListener('playbackStatusUpdate', status => {
      if (this.native !== player || this.fallback !== retry) return;
      if (status.error) return retry();
      if (seeking) return;
      if (status.didJustFinish) return this.finish();
      if (status.isLoaded && this.resumePosition !== undefined) {
        const seek = this.resumePosition;
        seeking = true;
        void player.seekTo(seek).then(() => {
          if (this.native !== player || this.fallback !== retry) return;
          seeking = false;
          if (this.resumePosition !== seek) return;
          this.resumePosition = undefined;
          this.emit({ currentTime: seek, isLoaded: true, isBuffering: this.wantsPlay });
          if (this.wantsPlay) player.play();
        }).catch(retry);
        return;
      }
      if (status.playing && !this.state.playing && this.state.isLoaded) this.wantsPlay = true;
      else if (!status.playing && this.state.playing && !status.isBuffering && status.timeControlStatus === 'paused') this.wantsPlay = false;
      const waiting = this.wantsPlay && (status.isBuffering || !status.playing);
      if (status.isLoaded && status.currentTime > this.currentTime + 0.02) this.watch(retry, false);
      this.watch(retry, !status.isLoaded || waiting || (this.wantsPlay && status.playing));
      this.emit({ playing: status.playing, isLoaded: status.isLoaded, isBuffering: waiting,
        duration: status.duration || this.duration, currentTime: status.isLoaded ? status.currentTime : this.currentTime });
    });
    player.setActiveForLockScreen(true, { title: song.title, albumTitle: song.album, artist: song.artist,
      artworkUrl: song.coverArt ? getArtworkUrl(this.connection, song.coverArt, 400) : undefined }, { isLiveStream: false });
    void appleMusic.setTransport(true).catch(() => {});
    void appleMusic.setFavorite(true, !!song.starred).catch(() => {});
    if (this.wantsPlay && this.resumePosition === undefined) player.play();
  }
}
