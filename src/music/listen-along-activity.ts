import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export type ListenAlongActivity = {
  did: string;
  name: string;
  avatar?: string;
  track: string;
  artist: string;
  artwork?: string;
  startedAt: number;
  duration?: number;
  waiting?: boolean;
};

type Subscription = { remove(): void };
type NativeModule = {
  updateActivity(payload: ListenAlongActivity | null): void;
  subscribe(did: string, id: string): void;
  unsubscribe(id: string): void;
  addListener(event: 'onStop', callback: () => void): Subscription;
  addListener(event: 'onListeningStatus', callback: (payload: { id: string; event: unknown }) => void): Subscription;
};
const native = Platform.OS === 'ios' ? requireOptionalNativeModule<NativeModule>('ListenAlong') : null;
let revision = 0;

export function updateListenAlongActivity(payload: ListenAlongActivity | null) {
  native?.updateActivity(payload);
}

export function onListenAlongStop(callback: () => void): Subscription {
  return native?.addListener('onStop', callback) ?? { remove() {} };
}

export function subscribeNativeListeningStatus(did: string, onChange: (event: unknown) => void): Subscription | undefined {
  if (!native) return undefined;
  const id = String(++revision);
  const listener = native.addListener('onListeningStatus', payload => {
    if (payload.id === id) onChange(payload.event);
  });
  native.subscribe(did, id);
  return {
    remove() {
      listener.remove();
      native.unsubscribe(id);
    },
  };
}
