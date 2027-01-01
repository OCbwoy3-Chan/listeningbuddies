import { requireOptionalNativeModule } from 'expo';

import { getStoredSession } from '@/auth/session-storage';
import { digest } from './sources';
import type { ListeningFriend, ListeningStatus } from '@/teal/friends';

import { downloadAccountKey } from './downloads';
import type { NavidromeConnection, NavidromeSong } from './navidrome';

export type FollowScrobble = { id: string; track: NavidromeSong; time: string };

export type FollowSnapshot = {
  sessionID: string;
  sequence: number;
  phase: 'resolving' | 'starting' | 'playing' | 'retrying' | 'switching' | 'unavailable' | 'waiting' | 'interrupted' | 'ended';
  released: boolean;
  status?: ListeningStatus;
  track?: NavidromeSong;
  playID: number;
  position: number;
  duration: number;
  enhanced: boolean;
  heard: number;
  scrobbles: FollowScrobble[];
};

// This in-memory configuration is private to the native module. Never include it in
// ActivityKit, the diagnostic store or messages sent back to React.
export function followSources(c: NavidromeConnection, downloads: NavidromeSong[]) {
  const sources = c.library?.servers ?? new Map([['', c]]);
  return {
    priority: c.library?.priority ?? [''],
    servers: Array.from(sources, ([id, server]) => ({
      id, server: server.server, username: server.username, salt: server.salt, token: server.token,
      directory: downloadAccountKey(server),
    })),
    appleCatalog: !!(c.library?.apple && c.library.appleCatalog),
    appleLibrary: !!(c.library?.apple && c.library.appleLibrary),
    downloads,
  };
}

type Sources = ReturnType<typeof followSources>;
type Bridge = {
  start(id: string, owner: string, friend: ListeningFriend, sources: Sources, enhanced: boolean, scrobble: boolean): Promise<void>;
  stop(id: string): Promise<boolean>;
  retry(id: string): Promise<void>;
  configure(id: string, sources: Sources): Promise<void>;
  setScrobbling(id: string, enabled: boolean): Promise<void>;
  acknowledge(owner: string, token: string): Promise<void>;
  pendingScrobbles(owner: string): Promise<FollowScrobble[]>;
  snapshot(): Promise<FollowSnapshot | null>;
  setMode(enhanced: boolean): Promise<void>;
  traceUsage(): Promise<number>;
  deleteTraces(): Promise<void>;
  exportTrace(owner: string): Promise<string>;
  addListener(event: 'onSnapshot', callback: (value: FollowSnapshot) => void): { remove(): void };
};
const module = requireOptionalNativeModule<Bridge>('ListenAlong');
export const nativeFollow = module?.start ? module : null;
let commandTail: Promise<void> = Promise.resolve();
export function orderedFollowCommand(action: () => Promise<void> | undefined): Promise<void> {
  const operation = commandTail.then(() => action());
  commandTail = operation.catch(() => {});
  return operation;
}
export const setNativeMode = (enabled: boolean) => orderedFollowCommand(() => nativeFollow?.setMode(enabled));
export const traceUsage = () => nativeFollow?.traceUsage() ?? Promise.resolve(0);
export const deleteTraces = () => nativeFollow?.deleteTraces() ?? Promise.resolve();
export async function exportTrace() {
  if (!nativeFollow) throw new Error('Listen Along requires a new iOS build.');
  const did = getStoredSession()?.did;
  if (!did) throw new Error('Sign in before exporting a trace.');
  return nativeFollow.exportTrace(digest(did));
}
