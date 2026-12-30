import type { AudioPlaylistStatus } from 'expo-audio';

import type { NavidromeSong } from './navidrome';

type Sample = Pick<AudioPlaylistStatus, 'currentTime' | 'playing' | 'isBuffering' | 'playbackRate'> & {
  duration: number;
  at: number;
};

/** Counts playback progress while discarding position changes caused by seeking. */
export class ScrobblePlayback {
  private sample: Sample | null = null;
  private listened = 0;
  private startedAt: string | null = null;
  private submitted = false;
  private account: string | null = null;

  reset() {
    this.sample = null;
    this.listened = 0;
    this.startedAt = null;
    this.submitted = false;
  }

  discontinuity() {
    this.sample = null;
  }

  updateAccount(did: string | null) {
    if (did !== this.account) {
      this.reset();
      this.account = did;
    }
  }

  finish(song: NavidromeSong, submit: (song: NavidromeSong, timestamp: string) => void) {
    const sample = this.sample;
    if (!sample || !sample.playing || sample.isBuffering || !this.startedAt || this.submitted) return;
    const rate = sample.playbackRate > 0 ? sample.playbackRate : 1;
    const remaining = sample.duration - sample.currentTime;
    const elapsed = Math.max(0, (performance.now() - sample.at) / 1000);
    // A native track change is also emitted for manual skips. Only account for
    // the tail when the elapsed playback and media duration can corroborate it.
    if (sample.duration > 0 && remaining >= 0 && remaining <= elapsed * rate + 0.35 &&
        this.listened + remaining / rate >= Math.min(sample.duration / 2, 240)) {
      this.submitted = true;
      submit(song, this.startedAt);
    }
  }

  update(next: AudioPlaylistStatus & { error?: unknown }, song: NavidromeSong, submit: (song: NavidromeSong, timestamp: string) => void) {
    if (!this.account || !next.isLoaded || next.error || !Number.isFinite(next.currentTime)) {
      this.discontinuity();
      return;
    }

    const now = performance.now();
    const previous = this.sample;
    const duration = next.duration > 0 && Number.isFinite(next.duration) ? next.duration : song.duration ?? 0;
    const sample: Sample = {
      duration,
      currentTime: next.currentTime,
      playing: next.playing,
      isBuffering: next.isBuffering,
      playbackRate: next.playbackRate,
      at: now,
    };
    this.sample = sample;

    if (next.playing && !next.isBuffering) this.startedAt ??= new Date().toISOString();
    if (!previous || !previous.playing || previous.isBuffering || next.isBuffering) return;

    const elapsed = Math.max(0, (now - previous.at) / 1000);
    const rate = previous.playbackRate > 0 ? previous.playbackRate : 1;
    const maxProgress = elapsed * rate + 0.35;
    const progress = next.currentTime - previous.currentTime;

    const count = (seconds: number) => {
      if (seconds <= 0 || !Number.isFinite(seconds)) return;
      this.startedAt ??= new Date().toISOString();
      this.listened += seconds / rate;
      if (!this.submitted && duration > 0 && this.listened >= Math.min(duration / 2, 240)) {
        this.submitted = true;
        submit(song, this.startedAt);
      }
    };

    // Native repeat-one wraps the position without a finish event on iOS.
    const remaining = duration - previous.currentTime;
    if (next.loop === 'single' && duration > 0 && progress < 0 && remaining >= 0
      && remaining + next.currentTime <= maxProgress) {
      count(remaining);
      this.reset();
      this.sample = sample;
      count(next.currentTime);
    } else if (progress >= 0 && progress <= maxProgress) {
      count(progress);
    }
  }
}
