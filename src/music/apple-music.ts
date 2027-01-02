import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export type AppleMusicStatus = {
  authorized: boolean;
  canPlay: boolean;
  apiAvailable: boolean;
  libraryAvailable?: boolean;
  storeAvailable?: boolean;
  libraryDiagnostic?: string;
  subscriptionAvailable?: boolean;
  state: 'notDetermined' | 'permissionDenied' | 'permissionRestricted' | 'unavailable'
    | 'ready' | 'subscriptionUnavailable' | 'networkError' | 'apiError' | 'libraryOnly';
  bundleId?: string;
  stage?: 'storefront' | 'subscription';
  diagnostic?: string;
};

export type AppleMusicEvent = {
  type: 'status' | 'ended' | 'error' | 'favorite' | 'next' | 'previous';
  playing?: boolean;
  position?: number;
  duration?: number;
  id?: string;
  message?: string;
};

type AppleMusicNativeModule = {
  status(): Promise<AppleMusicStatus>;
  authorize(): Promise<AppleMusicStatus>;
  storefront(): Promise<string>;
  get(path: string): Promise<string>;
  localLibrary(kind: string, id: string | null, relation: string | null, term: string | null, offset: number, limit: number): Promise<string>;
  artwork(id: string, size: number): Promise<string | null>;
  addToLibrary(id: string): Promise<void>;
  load(id: string, library: boolean, position: number, autoplay: boolean): Promise<void>;
  loadStore(id: string, position: number, autoplay: boolean, duration: number): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seek(seconds: number): Promise<void>;
  setFavorite(enabled: boolean, active: boolean): Promise<void>;
  setTransport(enabled: boolean): Promise<void>;
  endPlaybackTransition?(): Promise<void>;
  addListener(event: 'onMusicEvent', listener: (event: AppleMusicEvent) => void): { remove(): void };
};

const nativeModule = Platform.OS === 'ios'
  ? requireOptionalNativeModule<AppleMusicNativeModule>('ListeningBuddiesAppleMusic')
  : null;

const unavailable: AppleMusicStatus = {
  authorized: false, canPlay: false, apiAvailable: false, state: 'unavailable',
};

async function checkStatus(authorize = false): Promise<AppleMusicStatus> {
  if (!nativeModule) return unavailable;
  try {
    const result = await (authorize ? nativeModule.authorize() : nativeModule.status());
    return result.state ? result : unavailable;
  } catch {
    return { ...unavailable, state: 'apiError' };
  }
}

function native(): AppleMusicNativeModule {
  if (!nativeModule) throw new Error('Apple Music requires a supported iOS development build.');
  return nativeModule;
}

export const appleMusic = {
  available: nativeModule !== null,
  status: () => checkStatus(),
  authorize: () => checkStatus(true),
  async storefront() { return native().storefront(); },
  async get<T = ReturnType<typeof JSON.parse>>(path: string): Promise<T> {
    return JSON.parse(await native().get(path));
  },
  async localLibrary<T>(kind: string, id: string | null = null, relation: string | null = null, term: string | null = null, offset = 0, limit = 50): Promise<T[]> {
    return JSON.parse(await native().localLibrary(kind, id, relation, term, offset, limit));
  },
  async artwork(id: string, size: number) { return native().artwork(id, size); },
  async addToLibrary(id: string) { return native().addToLibrary(id); },
  async load(id: string, library: boolean, position: number, autoplay: boolean) {
    return native().load(id, library, position, autoplay);
  },
  async loadStore(id: string, position: number, autoplay: boolean, duration: number) {
    return native().loadStore(id, position, autoplay, duration);
  },
  async play() { return native().play(); },
  async pause() { return native().pause(); },
  async stop() { return native().stop(); },
  async seek(seconds: number) { return native().seek(seconds); },
  async setFavorite(enabled: boolean, active: boolean) {
    await nativeModule?.setFavorite(enabled, active);
  },
  async endPlaybackTransition() {
    await nativeModule?.endPlaybackTransition?.();
  },
  async setTransport(enabled: boolean) {
    await nativeModule?.setTransport(enabled);
  },
  subscribe(listener: (event: AppleMusicEvent) => void) {
    const subscription = nativeModule?.addListener('onMusicEvent', listener);
    return () => subscription?.remove();
  },
};
