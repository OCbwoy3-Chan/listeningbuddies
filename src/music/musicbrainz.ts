// MusicBrainz public API requests share a single rate limiter. No library
// addresses, credentials or account information are sent to MusicBrainz.
let nextRequestAt = 0;
let tail = Promise.resolve();

export async function musicBrainzJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (!path.startsWith('/ws/2/')) throw new Error('Invalid MusicBrainz path');
  const run = tail.then(async () => {
    if (signal?.aborted) throw new Error('MusicBrainz request cancelled');
    const wait = Math.max(0, nextRequestAt - Date.now());
    if (wait) await new Promise<void>(resolve => setTimeout(resolve, wait));
    if (signal?.aborted) throw new Error('MusicBrainz request cancelled');
    nextRequestAt = Date.now() + 1100;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timeout = setTimeout(abort, 8000);
    signal?.addEventListener('abort', abort);
    if (signal?.aborted) abort();
    try {
      const response = await fetch('https://musicbrainz.org' + path, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'ListeningBuddies/1.0 (https://listeningbuddies.wisp.place)' },
        credentials: 'omit',
      });
      if (!response.ok) throw new Error('MusicBrainz request failed');
      return await response.json() as T;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
  });
  tail = run.then(() => undefined, () => undefined);
  if (!signal) return run;
  let cancel: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(new Error('MusicBrainz request cancelled'));
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
  try {
    return await Promise.race([run, cancelled]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export function mbid(value: string | undefined | null) {
  const id = typeof value === 'string' ? value.replace(/^mbid:/i, '').trim() : '';
  return /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id) ? id.toLowerCase() : undefined;
}
