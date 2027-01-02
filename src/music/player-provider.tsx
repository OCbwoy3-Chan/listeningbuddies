import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { setIsAudioActiveAsync, type AudioPlaylist, type AudioPlaylistStatus } from 'expo-audio';
import { createContext, useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Alert, AppState, Platform } from 'react-native';

import { useAccount } from '@/auth/account-provider';

import { MixedPlaylist, queueKey } from './mixed-playlist';
import { appleMusic } from './apple-music';
import { isAppleArtworkRef, resolveAppleArtwork } from './apple-artwork';
import { useEnrichedSong } from './use-enriched-song';
import { retryFavorites } from './favorites';
import { resolveRecording, mergeSongs } from './recordings';
import { availableCopies, copiesOf, digest, provider, legacySource, libraryAccount, withSource } from './sources';
import { useDownloads } from './downloads-provider';
import { localDownloadUri } from './downloads';
import { useConnection } from './connection-provider';
import { getArtworkUrl, getSimilarSongs, getStreamUrl, pageSize, setSongFavorite, type NavidromeConnection, type NavidromeSong } from './navidrome';
import { useSongs } from './use-songs';
import { openPlaybackStorage, type PlaybackSnapshot } from './playback-storage';
import { createPlaybackTimeline, useTimeline, useTimelineVolume } from './playback-timeline';
import { systemVolumeAvailable } from './system-volume';
import { songCollection, uniqueCollections, type RecentCollection } from './recent-collections';
import { ScrobblePlayback } from './scrobble-playback';
import type { ListeningFriend } from '@/teal/friends';
import { followSources, nativeFollow, orderedFollowCommand, type FollowScrobble, type FollowSnapshot } from './listen-along-activity';
import { getEnhanced } from './listen-along-settings';

let joinSerial = 0;
const createSessionID = () => Date.now().toString(36) + '-' + (++joinSerial);
type FollowSession = {
  id: string;
  owner: string;
  friend: ListeningFriend;
  started: boolean;
  position: number;
  sequence: number;
  repeat: PlayerContextValue['repeat'];
  autoplay: boolean;
  playID?: number;
  published?: number;
  publishedStart?: string;
  confirmed?: boolean;
  trackID?: string;
};

type Playlist = AudioPlaylist | MixedPlaylist;
type PlaybackStatus = AudioPlaylistStatus & { error?: unknown };

type PlayerContextValue = {
  listeningAlong: ListeningFriend | null;
  listenAlongError: string | null;
  listenAlongRetryable: boolean;
  listenAlong: (friend: ListeningFriend) => void;
  stopListeningAlong: () => void;
  retryListeningAlong: () => void;
  song: (NavidromeSong & { isPlaying: boolean }) | null;
  available: boolean;
  busy: boolean;
  failed: boolean;
  audioUnavailable: boolean;
  canSkipNext: boolean;
  canSkipPrevious: boolean;
  canSkipPreviousTrack: boolean;
  recentlyPlayed: NavidromeSong[];
  recentCollections: RecentCollection[];
  pendingSongId?: string;
  favoriteBusy: boolean;
  toggleFavorite: (song?: NavidromeSong) => void;
  upcoming: NavidromeSong[];
  reorderUpcoming: (id: string, offset: number) => void;
  reorderableUpcomingCount: number;
  autoplay: boolean;
  toggleAutoplay: () => void;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  playSong: (id: string) => void;
  playSource: (song: NavidromeSong, source: string) => void;
  playCollection: (songs: NavidromeSong[], id?: string, shuffle?: boolean, playlist?: { id: string; name: string }) => void;
  enqueueCollection: (songs: NavidromeSong[], position: 'next' | 'after') => void;
  sourcePlaylist: { id: string; name: string } | null;
  canLoadMore: boolean;
  toggle: () => void;
  skipNext: () => void;
  skipPrevious: () => void;
  skipPreviousTrack: () => void;
  seek: (seconds: number) => void;
};

const disconnectedPlayer: PlayerContextValue = {
  listeningAlong: null,
  listenAlongError: null,
  listenAlongRetryable: false,
  listenAlong: () => {},
  stopListeningAlong: () => {},
  retryListeningAlong: () => {},
  song: null,
  available: false,
  busy: false,
  failed: false,
  audioUnavailable: false,
  canSkipNext: false,
  canSkipPrevious: false,
  canSkipPreviousTrack: false,
  recentlyPlayed: [],
  recentCollections: [],
  favoriteBusy: false,
  toggleFavorite: () => {},
  upcoming: [],
  reorderUpcoming: () => {},
  reorderableUpcomingCount: 0,
  autoplay: false,
  toggleAutoplay: () => {},
  shuffle: false,
  repeat: 'off',
  toggleShuffle: () => {},
  cycleRepeat: () => {},
  playSong: () => {},
  playSource: () => {},
  playCollection: () => {},
  enqueueCollection: () => {},
  sourcePlaylist: null,
  canLoadMore: false,
  toggle: () => {},
  skipNext: () => {},
  skipPrevious: () => {},
  skipPreviousTrack: () => {},
  seek: () => {},
};

const PlayerContext = createContext<PlayerContextValue | null>(null);
const AudioContext = createContext<{ timeline: ReturnType<typeof createPlaybackTimeline>; changeVolume: (volume: number) => void }>({
  timeline: createPlaybackTimeline(),
  changeVolume: () => {},
});

function activateMediaSession(audio: Playlist, connection: NavidromeConnection, song: NavidromeSong) {
  if (audio instanceof MixedPlaylist) return;
  audio.setActiveForLockScreen(true, {
    title: song.title,
    artist: song.artist,
    albumTitle: song.album,
    artworkUrl: song.coverArt ? getArtworkUrl(connection, song.coverArt, 400) : undefined,
  }, { isLiveStream: false });
}

function nativeLoop(repeat: PlayerContextValue['repeat'], hasMore: boolean) {
  return repeat === 'one' ? 'single' : repeat === 'all' && !hasMore ? 'all' : 'none';
}

async function nativeSources(connection: NavidromeConnection, songs: NavidromeSong[]) {
  // Native players stream subsequent tracks directly and use durable offline files
  // where available. Loading every item into the queue does not download the audio.
  return Promise.all(songs.map(async song => ({
    song,
    name: song.title,
    uri: connection.library ? '' : await localDownloadUri(connection, song.id).catch(() => undefined)
      ?? getStreamUrl(connection, song, Platform.OS === 'ios'),
  })));
}

function getPlaybackQueue(items: NavidromeSong[], shuffledIds: string[] | null) {
  if (!shuffledIds) return items;
  const rank = new Map(shuffledIds.map((id, index) => [id, index]));
  const seed = shuffledIds[1] ?? shuffledIds[0] ?? '';
  // Shuffle later library pages independently so fetching more music cannot reorder the current queue.
  return items.map((song, index) => {
    const position = rank.get(queueKey(song));
    if (position !== undefined) return { song, group: position, order: 0 };
    let order = 2166136261;
    for (const character of seed + song.id) order = Math.imul(order ^ character.charCodeAt(0), 16777619);
    return { song, group: shuffledIds.length + Math.floor(index / pageSize), order };
  }).sort((a, b) => a.group - b.group || a.order - b.order).map(({ song }) => song);
}

export function PlayerProvider({ children }: PropsWithChildren) {
  const { connection } = useConnection();
  const { songs: downloaded } = useDownloads();
  const { did, scrobblingEnabled, enqueueScrobble, setListeningStatus } = useAccount();
  const [scrobblePlayback] = useState(() => new ScrobblePlayback());
  const seeking = useRef(false);
  const nativeSongs = useRef<NavidromeSong[]>([]);
  const nativeQueueGeneration = useRef(0);
  const resumeAfterRestore = useRef(false);
  const completed = useRef(false);
  const loadingAhead = useRef(false);
  const listeningSong = useRef<string | null>(null);
  const listeningStarted = useRef<string | undefined>(undefined);
  const { _ } = useLingui();
  const { query, items } = useSongs();
  const queryClient = useQueryClient();
  const sessionKey = connection ? connection.library ? JSON.stringify(libraryAccount(connection)) : connection.salt : null;
  const [session, setSession] = useState<{ audio: Playlist; salt: string } | null>(null);
  const audio = session && session.salt === sessionKey ? session.audio : null;
  const [status, setStatus] = useState<PlaybackStatus | null>(null);
  const latestStatus = useRef<PlaybackStatus | null>(null);
  const [timeline] = useState(createPlaybackTimeline);
  const [restoredQueue, setRestoredQueue] = useState<NavidromeSong[]>([]);
  const [collectionQueue, setCollectionQueue] = useState(false);
  const [sourcePlaylist, setSourcePlaylistState] = useState<{ id: string; name: string } | null>(null);
  const playlistSource = useRef<{ id: string; name: string } | null>(null);
  function setSourcePlaylist(value: { id: string; name: string } | null) {
    playlistSource.current = value;
    setSourcePlaylistState(value);
  }
  const storage = useRef<Awaited<ReturnType<typeof openPlaybackStorage>>>(null);
  const restorePosition = useRef<number | null>(null);
  const restoring = useRef(false);
  const lastSaved = useRef(0);
  const loadedSong = useRef<NavidromeSong | null>(null);
  const playbackStarted = useRef(false);
  const preparing = useRef(false);
  const desiredPlaying = useRef<boolean | null>(null);
  const [optimisticPlaying, setOptimisticPlaying] = useState<boolean | null>(null);
  function showPlaying(value: boolean | null) {
    desiredPlaying.current = value;
    setOptimisticPlaying(value);
  }
  const [current, setCurrent] = useState<NavidromeSong | null>(null);
  const [recentCollections, setRecentCollections] = useState<RecentCollection[]>([]);
  const [recentlyPlayed, setRecentlyPlayed] = useState<NavidromeSong[]>([]);
  const [pendingSongId, setPendingSongId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [audioUnavailable, setAudioUnavailable] = useState(false);
  const [shuffledIds, setShuffledIds] = useState<string[] | null>(null);
  const [autoplay, setAutoplay] = useState(false);
  const [repeat, setRepeat] = useState<PlayerContextValue['repeat']>('off');
  const [listeningAlong, setListeningAlong] = useState<ListeningFriend | null>(null);
  const [listenAlongError, setListenAlongError] = useState<string | null>(null);
  const [listenAlongRetryable, setListenAlongRetryable] = useState(false);
  const follow = useRef<FollowSession | null>(null);
  const ownership = useRef<Promise<void>>(Promise.resolve());
  const submitted = useRef(new Set<string>());
  const resumeFromFollow = useRef<{ id: string; position: number; repeat: PlayerContextValue['repeat'] } | null>(null);
  const [followTrack, setFollowTrack] = useState<NavidromeSong | null>(null);
  const pending = useRef(false);
  const active = useRef<Playlist | null>(null);
  const libraryQueue = useMemo(() => {
    if (collectionQueue) return restoredQueue;
    if (restoredQueue.some(song => song.queueKey)) return [...restoredQueue, ...items.filter(song => !restoredQueue.some(item => item.id === song.id))];
    return mergeSongs([...restoredQueue, ...items]);
  }, [items, restoredQueue, collectionQueue]);
  const currentSong = useMemo(() => current ? { ...libraryQueue.find(song => queueKey(song) === queueKey(current)), ...current } : null, [libraryQueue, current]);
  const displaySong = useEnrichedSong((listeningAlong ? followTrack : currentSong) ?? undefined);
  const canLoadMore = !collectionQueue && query.hasNextPage;
  const queue = useMemo(() => getPlaybackQueue(
    connection?.library ? libraryQueue.filter(song => (current && queueKey(song) === queueKey(current)) || availableCopies(connection, song).length > 0) : libraryQueue,
    shuffledIds,
  ), [connection, libraryQueue, current, shuffledIds]);

  useEffect(() => {
    if (!connection || !audio || !displaySong || listeningAlong || !status?.isLoaded) return;
    const controller = new AbortController();
    const song = displaySong;
    const update = async () => {
      let artworkUrl: string | undefined;
      for (const candidate of [...new Set([song.coverArt, ...(song.artworkAlternatives ?? [])])]) {
        if (!candidate || controller.signal.aborted) continue;
        const uri = isAppleArtworkRef(candidate)
          ? await resolveAppleArtwork(candidate, 400, controller.signal, true).catch(() => undefined)
          : getArtworkUrl(connection, candidate, 400);
        if (!uri) continue;
        if (uri.startsWith('file:') || await Image.prefetch(uri).catch(() => false)) {
          artworkUrl = uri;
          break;
        }
      }
      if (!controller.signal.aborted && active.current === audio && loadedSong.current && queueKey(loadedSong.current) === queueKey(song)) {
        audio.updateLockScreenMetadata({ title: song.title, artist: song.artist, albumTitle: song.album, artworkUrl });
      }
    };
    void update();
    return () => controller.abort();
  }, [connection, audio, displaySong, listeningAlong, status?.isLoaded]);

  useEffect(() => { nativeQueueGeneration.current++; }, [connection?.salt]);

  useEffect(() => {
    if (connection && audio instanceof MixedPlaylist) audio.updateConnection(connection, downloaded);
  }, [audio, connection, downloaded]);

  useEffect(() => {
    scrobblePlayback.updateAccount(scrobblingEnabled ? did : null);
  }, [did, scrobblePlayback, scrobblingEnabled]);

  function recordCollection(song: NavidromeSong) {
    const source = playlistSource.current;
    const entry: RecentCollection = source ? {
      kind: source.id === 'home:saved-favorites' ? 'favorites' : source.id.startsWith('home:') ? 'mix' : 'playlist',
      id: source.id.replace(/^home:/, ''),
      name: source.name,
      coverArt: song.coverArt,
    } : songCollection(song);
    setRecentCollections(previous => uniqueCollections([entry, ...previous]).slice(0, 80));
  }

  const saveSnapshot = useEffectEvent(() => {
    if (!storage.current || !audio || active.current !== audio) return;
    const snapshot: PlaybackSnapshot = {
      current: currentSong, queue: libraryQueue, collectionQueue, sourcePlaylist, recentlyPlayed, recentCollections, shuffledIds, repeat: follow.current?.repeat ?? repeat, autoplay: follow.current?.autoplay ?? autoplay,
      position: follow.current?.position ?? restorePosition.current ?? timeline.getSnapshot().position,
      volume: timeline.getSnapshot().volume,
    };
    storage.current.save(snapshot);
  });

  useEffect(() => {
    if (audio) saveSnapshot();
  }, [audio, currentSong, libraryQueue, collectionQueue, sourcePlaylist, recentlyPlayed, recentCollections, shuffledIds, repeat, autoplay]);

  const persistPosition = useEffectEvent(() => {
    if (!loadedSong.current) return;
    storage.current?.savePosition(queueKey(loadedSong.current), restorePosition.current ?? timeline.getSnapshot().position);
  });

  const favoriteMutation = useMutation({
    mutationFn: ({ connection, song, favorite }: { connection: NavidromeConnection; id: string; song: NavidromeSong; favorite: boolean }) =>
      setSongFavorite(connection, song, favorite),
    onSuccess: async (_, { connection, id, favorite }) => {
      const queryKey = ['navidrome', connection.salt, 'songs'];
      await queryClient.cancelQueries({ queryKey });
      const starred = favorite ? new Date().toISOString() : undefined;
      if (session?.salt === sessionKey && active.current) {
        setCurrent((song) => song?.id === id ? { ...song, starred } : song);
        setRestoredQueue((songs) => songs.map((song) => song.id === id ? { ...song, starred } : song));
      }
      queryClient.setQueryData<InfiniteData<NavidromeSong[]>>(queryKey, (data) => data && ({
        ...data,
        pages: data.pages.map((page) => Object.assign(page.map(song => song.id === id ? { ...song, starred } : song), { more: (page as NavidromeSong[] & { more?: boolean }).more })),
      }));
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ['navidrome', connection.salt, 'song', id] });
      void queryClient.invalidateQueries({ queryKey: ['navidrome', connection.salt, 'favorites'] });
      void queryClient.invalidateQueries({ queryKey: ['navidrome', connection.salt, 'album'] });
      void queryClient.invalidateQueries({ queryKey: ['navidrome', connection.salt, 'artist'] });
      void queryClient.invalidateQueries({ queryKey: ['navidrome', connection.salt, 'topSongs'] });
    },
    onError: () => Alert.alert(_(msg`Could not update favorite`), _(msg`Check your Navidrome connection and try again.`)),
  });

  useEffect(() => {
    if (!connection) return;
    void retryFavorites(connection).catch(() => {});
    const timer = setInterval(() => void retryFavorites(connection).catch(() => {}), 60000);
    return () => clearInterval(timer);
  }, [connection]);

  const favoriteRemote = useEffectEvent(() => {
    if (!follow.current && connection && currentSong && !favoriteMutation.isPending) {
      favoriteMutation.mutate({ connection, id: currentSong.id, song: currentSong, favorite: !currentSong.starred });
    }
  });
  useEffect(() => appleMusic.subscribe(event => { if (event.type === 'favorite') favoriteRemote(); }), []);
  useEffect(() => {
    void appleMusic.setFavorite(!listeningAlong && !!currentSong, !!currentSong?.starred).catch(() => {});
  }, [currentSong, listeningAlong, status?.playing]);

  useEffect(() => {
    if (!connection?.library || !current?.id) return;
    const controller = new AbortController();
    void resolveRecording(connection, current, true, controller.signal).then(song => {
      if (!controller.signal.aborted) {
        setCurrent(previous => previous?.id === song.id ? { ...song, queueKey: previous.queueKey, starred: previous.starred } : previous);
        setRestoredQueue(previous => previous.map(item => item.id === song.id ? { ...song, queueKey: item.queueKey, starred: item.starred } : item));
      }
    }).catch(() => {});
    return () => controller.abort();
    // Only resolve when the selected recording changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, current?.id]);

  function restoreLoadedPosition(player: Playlist | null, next: PlaybackStatus) {
    if (restorePosition.current !== null) {
      if (next.error) {
        restorePosition.current = null;
        restoring.current = false;
        resumeAfterRestore.current = false;
        setBusy(false);
      } else if (player?.isLoaded && !restoring.current) {
        restoring.current = true;
        const target = restorePosition.current;
        const position = Math.min(target, next.duration > 0 ? next.duration : target);
        const generation = nativeQueueGeneration.current;
        const index = player.currentIndex;
        void player.seekTo(position).catch(() => {}).finally(() => {
          if (active.current !== player || generation !== nativeQueueGeneration.current || player.currentIndex !== index) return;
          restorePosition.current = null;
          restoring.current = false;
          const position = Number.isFinite(player.currentTime) ? Math.max(0, player.currentTime) : 0;
          timeline.update({ position, duration: Number.isFinite(player.duration) ? Math.max(0, player.duration) : 0 });
          if (loadedSong.current) storage.current?.savePosition(queueKey(loadedSong.current), position);
          if (resumeAfterRestore.current) {
            resumeAfterRestore.current = false;
            player.play();
          }
          setBusy(false);
        });
      }
    }
  }

  const handleStatus = useEffectEvent((next: PlaybackStatus) => {
    if (follow.current || preparing.current || !nativeSongs.current.length) return;
    const player = active.current;
    const song = nativeSongs.current[next.currentIndex];
    if (!song || !player) return;
    const enrichedTrack = (track: NavidromeSong) => displaySong && queueKey(displaySong) === queueKey(track) ? displaySong : track;
    scrobblePlayback.updateAccount(scrobblingEnabled ? did : null);
    const changed = !loadedSong.current || queueKey(loadedSong.current) !== queueKey(song) ||
      (latestStatus.current !== null && latestStatus.current.currentIndex !== next.currentIndex) ||
      (!!latestStatus.current?.didJustFinish && !next.didJustFinish && next.currentTime < 1);
    if (changed) {
      if (restorePosition.current !== null) {
        restorePosition.current = null;
        restoring.current = false;
        resumeAfterRestore.current = false;
        setBusy(false);
      }
      // AVQueuePlayer and ExoPlayer transition natively, even if React is asleep.
      if (loadedSong.current) scrobblePlayback.finish(loadedSong.current, (track, timestamp) => {
        return enqueueScrobble(enrichedTrack(track), timestamp, connection ?? undefined);
      });
      loadedSong.current = song;
      scrobblePlayback.reset();
      latestStatus.current = null;
      playbackStarted.current = false;
      completed.current = false;
      listeningStarted.current = undefined;
      setCurrent(song);
      setRecentlyPlayed(previous => [song, ...previous.filter(item => item.id !== song.id)].slice(0, 20));
      recordCollection(song);
      setFailed(false);
      if (connection) player.updateLockScreenMetadata({
        title: song.title, artist: song.artist, albumTitle: song.album,
        artworkUrl: song.coverArt ? getArtworkUrl(connection, song.coverArt, 400) : undefined,
      });
    }
    if (next.didJustFinish) completed.current = true;
    const actuallyPlaying = next.playing && next.isLoaded && !next.isBuffering && !next.error && !next.didJustFinish;
    if (actuallyPlaying) completed.current = false;
    if (actuallyPlaying && !seeking.current && !restoring.current && restorePosition.current === null) {
      const start = Date.now() - Math.max(0, Number.isFinite(next.currentTime) ? next.currentTime : 0) * 1000;
      if (listeningSong.current !== song.id || !listeningStarted.current ||
          Math.abs(start - Date.parse(listeningStarted.current)) > 3000) {
        listeningStarted.current = new Date(start).toISOString();
        listeningSong.current = song.id;
      }
      setListeningStatus(enrichedTrack(song), listeningStarted.current, connection ?? undefined);
    } else if (listeningSong.current && (next.error || next.didJustFinish ||
        (!next.playing && !next.isBuffering && !seeking.current && !restoring.current))) {
      listeningSong.current = null;
      listeningStarted.current = undefined;
      setListeningStatus(null);
    }
    if (restorePosition.current !== null || restoring.current || seeking.current) {
      scrobblePlayback.discontinuity();
    } else if (next.didJustFinish) {
      scrobblePlayback.finish(song, (track, timestamp) => {
        return enqueueScrobble(enrichedTrack(track), timestamp, connection ?? undefined);
      });
      scrobblePlayback.discontinuity();
    } else {
      scrobblePlayback.update(next, song, (song, timestamp) => {
        return enqueueScrobble(enrichedTrack(song), timestamp, connection ?? undefined);
      });
    }
    if (next.error || (next.didJustFinish && playbackStarted.current) || (desiredPlaying.current !== null && next.playing === desiredPlaying.current)) showPlaying(null);
    if (next.playing) playbackStarted.current = true;
    restoreLoadedPosition(player, next);
    if (restorePosition.current === null) {
      const duration = next.duration > 0 ? next.duration : latestStatus.current?.duration || song.duration || 0;
      timeline.update({
        position: completed.current ? duration : Number.isFinite(next.currentTime) ? Math.max(0, next.currentTime) : 0,
        duration: Number.isFinite(duration) ? Math.max(0, duration) : 0,
      });
      if (Date.now() - lastSaved.current >= 5000 || next.didJustFinish || next.playing !== latestStatus.current?.playing) {
        lastSaved.current = Date.now();
        persistPosition();
      }
    }
    if (!collectionQueue && repeat !== 'one' && query.hasNextPage && !query.isFetchingNextPage &&
        nativeSongs.current.length - next.currentIndex <= 10 && !loadingAhead.current) {
      loadingAhead.current = true;
      const generation = nativeQueueGeneration.current;
      void query.fetchNextPage({ cancelRefetch: false }).then(async result => {
        if (!connection || active.current !== player || generation !== nativeQueueGeneration.current ||
            pending.current || preparing.current || !result.data) return;
        const existingIds = new Set(nativeSongs.current.map(item => item.id));
        const songs = new Map(libraryQueue.map(item => [item.id, item]));
        for (const item of result.data.pages.flat()) songs.set(item.id, item);
        const additional = getPlaybackQueue([...songs.values()], shuffledIds).filter(item => !existingIds.has(item.id) && (!connection.library || availableCopies(connection, item).length > 0));
        const sources = await nativeSources(connection, additional);
        if (active.current !== player || generation !== nativeQueueGeneration.current || pending.current || preparing.current) return;
        // The native queue may have advanced during the request; appending does
        // not interrupt playback, and the next render reconciles its ordering.
        preparing.current = true;
        try {
          nativeSongs.current = [...nativeSongs.current, ...additional];
          for (const source of sources) player.add(source);
          player.loop = nativeLoop(repeat, result.hasNextPage);
        } finally {
          preparing.current = false;
        }
      }).catch(() => {}).finally(() => {
        if (active.current === player) loadingAhead.current = false;
      });
    }
    const previous = latestStatus.current;
    latestStatus.current = next;
    if (changed || !previous || previous.playing !== next.playing || previous.isBuffering !== next.isBuffering
      || previous.error !== next.error || previous.didJustFinish !== next.didJustFinish) setStatus(next);
  });

  const clearListening = useEffectEvent(() => setListeningStatus(null));

  useEffect(() => {
    let disposed = false;
    let player: Playlist | undefined;
    let subscription: { remove(): void } | undefined;
    let restoreTimeout: ReturnType<typeof setTimeout> | undefined;
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active') persistPosition();
      else if (active.current) handleStatus(active.current.currentStatus);
    });
    void (async () => {
      await Promise.resolve();
      await ownership.current;
      if (disposed) return;
      setSession(null);
      setStatus(null);
      setCurrent(null);
      setRestoredQueue([]);
      setAutoplay(false);
      setCollectionQueue(false);
      setSourcePlaylist(null);
      setRecentlyPlayed([]);
      setRecentCollections([]);
      setShuffledIds(null);
      setRepeat('off');
      setBusy(false);
      setFailed(false);
      setAudioUnavailable(false);
      setPendingSongId(undefined);
      storage.current = null;
      resumeFromFollow.current = null;
      restorePosition.current = null;
      restoring.current = false;
      pending.current = false;
      loadedSong.current = null;
      nativeSongs.current = [];
      nativeQueueGeneration.current++;
      completed.current = false;
      loadingAhead.current = false;
      resumeAfterRestore.current = false;
      listeningSong.current = null;
      listeningStarted.current = undefined;
      scrobblePlayback.reset();
      seeking.current = false;
      playbackStarted.current = false;
      preparing.current = false;
      showPlaying(null);
      latestStatus.current = null;
      lastSaved.current = 0;
      timeline.update({ position: 0, duration: 0, volume: 1 });
      if (!connection) return;
      try {
        const { createAudioPlaylist, setAudioModeAsync } = await import('expo-audio');
        const savedStorage = await openPlaybackStorage(JSON.stringify(libraryAccount(connection)));
        if (disposed) return;
        if (Platform.OS !== 'web') await setAudioModeAsync({
          playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix',
        });
        if (disposed) return;
        storage.current = savedStorage;
        const saved = savedStorage?.saved;
        if (saved && connection.library) {
          const scope = (song: NavidromeSong) => provider(song.id) ? song : withSource(legacySource(connection), song);
          saved.queue = saved.queue.map(scope);
          saved.recentlyPlayed = saved.recentlyPlayed.map(scope);
          if (saved.current) saved.current = scope(saved.current);
          const id = (value: string) => provider(value) || value.startsWith('home:') ? value : 'lb:' + legacySource(connection) + ':' + value;
          if (saved.sourcePlaylist) saved.sourcePlaylist.id = id(saved.sourcePlaylist.id);
          saved.recentCollections = saved.recentCollections?.map(item => ['song', 'album', 'artist', 'playlist'].includes(item.kind)
            ? { ...item, id: id(item.id), coverArt: item.coverArt ? id(item.coverArt) : undefined } : item);
          saved.shuffledIds = saved.shuffledIds?.map(id => provider(id) ? id : 'lb:' + legacySource(connection) + ':' + id) ?? null;
        }
        player = connection.library ? new MixedPlaylist(connection) : createAudioPlaylist({ sources: [], loop: 'none' });
        active.current = player;
        // Native playback uses the device's media volume, not saved per-player gain.
        player.volume = systemVolumeAvailable ? 1 : saved?.volume ?? 1;
        player.loop = nativeLoop(saved?.repeat ?? 'off', !saved?.collectionQueue);
        timeline.update({ volume: player.volume, position: saved?.position ?? 0 });
        subscription = player.addListener('playlistStatusUpdate', (next: PlaybackStatus) => { if (!disposed && active.current === player) handleStatus(next); });
        if (saved) {
          const restored = saved.current && !saved.queue.some(song => saved.current && queueKey(song) === queueKey(saved.current))
            ? [saved.current, ...saved.queue] : saved.queue;
          setRestoredQueue(restored);
          setCollectionQueue(saved.collectionQueue === true);
          setSourcePlaylist(saved.collectionQueue ? saved.sourcePlaylist ?? null : null);
          setRecentlyPlayed(saved.recentlyPlayed);
          setRecentCollections(saved.recentCollections ?? uniqueCollections(saved.recentlyPlayed.map(songCollection)));
          setShuffledIds(saved.shuffledIds);
          setAutoplay(Platform.OS === 'ios' && saved.autoplay === true);
          setRepeat(saved.repeat);
          if (saved.current) {
            loadedSong.current = saved.current;
            setCurrent(saved.current);
            if (saved.position > 0) {
              restorePosition.current = saved.position;
              setBusy(true);
              restoreTimeout = setTimeout(() => {
                if (!disposed && !restoring.current && restorePosition.current !== null) {
                  restorePosition.current = null;
                  setBusy(false);
                }
              }, 15000);
            }
            const ordered = getPlaybackQueue(
              connection.library ? restored.filter(song => saved.current && queueKey(song) === queueKey(saved.current) || availableCopies(connection, song).length > 0) : restored,
              saved.shuffledIds,
            );
            const sources = await nativeSources(connection, ordered);
            if (disposed) return;
            preparing.current = true;
            nativeSongs.current = ordered;
            for (const source of sources) player.add(source);
            const index = ordered.findIndex(item => saved.current && queueKey(item) === queueKey(saved.current));
            if (index >= 0) player.skipTo(index);
            player.volume = systemVolumeAvailable ? 1 : saved.volume;
            player.loop = nativeLoop(saved.repeat, !saved.collectionQueue);
            activateMediaSession(player, connection, saved.current);
            preparing.current = false;
            handleStatus(player.currentStatus);
          }
        }
        setSession({ audio: player, salt: sessionKey! });
      } catch {
        if (!disposed) {
          setBusy(false);
          setAudioUnavailable(true);
        }
      }
    })();
    return () => {
      disposed = true;
      if (restoreTimeout) clearTimeout(restoreTimeout);
      persistPosition();
      clearListening();
      appState.remove();
      active.current = null;
      subscription?.remove();
      player?.clearLockScreenControls();
      player?.destroy();
    };
  // Reconfigure the active mixed player without dropping the queue when settings change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, timeline, scrobblePlayback]);

  function reportError() {
    showPlaying(null);
    preparing.current = false;
    setFailed(true);
    if (follow.current) {
      setListenAlongError(_(msg`Could not play this song. Waiting for the next track.`));
      return;
    }
    Alert.alert(_(msg`Playback unavailable`), _(msg`Could not play this song. Check your music sources and try again.`));
  }

  async function run(action: () => Promise<void>, id?: string) {
    if (!audio || active.current !== audio || pending.current || restorePosition.current !== null || restoring.current) return;
    pending.current = true;
    setBusy(true);
    setPendingSongId(id);
    setFailed(false);
    try {
      await ownership.current;
      if (follow.current || active.current !== audio) return;
      await action();
    } catch {
      if (active.current === audio && !follow.current) reportError();
    } finally {
      if (active.current === audio) {
        pending.current = false;
        setBusy(false);
        setPendingSongId(undefined);
      }
    }
  }

  async function start(song: NavidromeSong, requestedQueue = queue, hasMore = canLoadMore) {
    const player = active.current;
    if (follow.current || !player || player !== audio || !connection) return;
    const allowed = connection.library
      ? requestedQueue.filter(item => queueKey(item) === queueKey(song) || availableCopies(connection, item).length > 0)
      : requestedQueue;
    const songs = allowed.some(item => queueKey(item) === queueKey(song)) ? allowed : [song, ...allowed];
    const generation = ++nativeQueueGeneration.current;
    const resume = resumeFromFollow.current;
    resumeFromFollow.current = null;
    preparing.current = true;
    showPlaying(true);
    player.pause();
    setListeningStatus(null);
    listeningSong.current = null;
    listeningStarted.current = undefined;
    restorePosition.current = null;
    resumeAfterRestore.current = false;
    completed.current = false;
    latestStatus.current = null;
    loadedSong.current = song;
    scrobblePlayback.reset();
    playbackStarted.current = false;
    timeline.update({ position: 0, duration: 0 });
    storage.current?.savePosition(queueKey(song), resume?.id === queueKey(song) ? resume.position : 0);
    setStatus(null);
    setCurrent(song);
    const sources = await nativeSources(connection, songs);
    if (active.current !== player || generation !== nativeQueueGeneration.current) return;
    const shouldPlay = desiredPlaying.current !== false;
    player.clearLockScreenControls();
    // Build the native queue before starting; the audio engine owns advancement.
    nativeSongs.current = songs;
    player.clear();
    for (const source of sources) player.add(source);
    const index = songs.findIndex(item => queueKey(item) === queueKey(song));
    if (index >= 0) player.skipTo(index);
    player.volume = systemVolumeAvailable ? 1 : timeline.getSnapshot().volume;
    player.loop = nativeLoop(resume?.repeat ?? repeat, hasMore);
    activateMediaSession(player, connection, song);
    preparing.current = false;
    if (resume?.id === queueKey(song) && resume.position > 0) {
      restorePosition.current = resume.position;
      resumeAfterRestore.current = shouldPlay;
      restoreLoadedPosition(player, player.currentStatus);
    } else if (shouldPlay) player.play();
    setRecentlyPlayed(previous => [song, ...previous.filter(item => item.id !== song.id)].slice(0, 20));
    recordCollection(song);
  }

  // Serialize transfer of audio ownership. A Stop queued during start must finish
  // before the next friend or the ordinary queue is allowed to own the output.
  const followConfig = useRef({ connection, downloaded, scrobblingEnabled });
  useEffect(() => {
    followConfig.current = { connection, downloaded, scrobblingEnabled };
    if (follow.current && connection && follow.current.owner === did) {
      const id = follow.current.id;
      const config = followSources(connection, downloaded);
      void orderedFollowCommand(() => nativeFollow?.configure(id, config)).catch(() => {});
    }
  }, [connection, downloaded, did, scrobblingEnabled]);
  useEffect(() => {
    const id = follow.current?.id;
    if (id) void orderedFollowCommand(() => nativeFollow?.setScrobbling(id, !!scrobblingEnabled)).catch(() => {});
  }, [scrobblingEnabled]);

  function stopListeningAlong() {
    const session = follow.current;
    if (!session) return;
    follow.current = null;
    nativeQueueGeneration.current++;
    const release = async () => {
      if (session.started && nativeFollow) {
        // Do not hand over the output until the shared player has actually drained.
        while (true) {
          try {
            if (await nativeFollow.stop(session.id)) break;
          } catch { /* Retry without relinquishing ownership. */ }
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      }
      if (!follow.current) await setIsAudioActiveAsync(true);
    };
    ownership.current = ownership.current.then(release, release);
    void ownership.current.catch(() => setFailed(true));
    if (currentSong) resumeFromFollow.current = { id: queueKey(currentSong), position: session.position, repeat: session.repeat };
    setRepeat(session.repeat);
    setAutoplay(session.autoplay);
    setListeningAlong(null);
    setListenAlongError(null);
    setListeningStatus(null);
    setFollowTrack(null);
    setBusy(false);
    setStatus(null);
    showPlaying(false);
    timeline.update({ position: session.position, duration: currentSong?.duration ?? 0 });
  }

  function listenAlong(friend: ListeningFriend) {
    if (!did || !audio || !connection || active.current !== audio) return;
    const bridge = nativeFollow;
    if (!bridge) {
      Alert.alert(_(msg`Listen Along requires an updated iOS build.`));
      return;
    }
    const previous = follow.current;
    stopListeningAlong();
    const session: FollowSession = {
      id: createSessionID(), friend, owner: did, sequence: -1, started: false,
      repeat: previous?.repeat ?? repeat, autoplay: previous?.autoplay ?? autoplay,
      position: previous?.position ?? resumeFromFollow.current?.position ?? restorePosition.current ?? timeline.getSnapshot().position,
    };
    if (currentSong) storage.current?.savePosition(queueKey(currentSong), session.position);
    follow.current = session;
    nativeQueueGeneration.current++;
    preparing.current = false;
    restoring.current = false;
    restorePosition.current = null;
    resumeAfterRestore.current = false;
    listeningSong.current = null;
    listeningStarted.current = undefined;
    nativeSongs.current = [];
    loadedSong.current = null;
    latestStatus.current = null;
    playbackStarted.current = false;
    scrobblePlayback.reset();
    setListeningStatus(null);
    setStatus(null);
    setFailed(false);
    setListeningAlong(friend);
    setListenAlongError(_(msg`Connecting…`));
    setListenAlongRetryable(false);
    setFollowTrack(null);
    setRepeat('off');
    setAutoplay(false);
    showPlaying(false);
    timeline.update({ position: 0, duration: 0 });
    ownership.current = ownership.current.then(async () => {
      if (follow.current !== session || active.current !== audio) return;
      if (audio instanceof MixedPlaylist) await audio.releaseForListenAlong();
      else {
        audio.pause();
        audio.clearLockScreenControls();
        audio.clear();
      }
      // Expo schedules session deactivation after its last player pauses.
      // Complete that operation before the native owner prepares a track.
      await setIsAudioActiveAsync(false);
      const config = followConfig.current;
      if (follow.current !== session || !config.connection || active.current !== audio) return;
      session.started = true;
      await bridge.start(session.id, digest(session.owner), friend, followSources(config.connection, config.downloaded),
        getEnhanced(), !!config.scrobblingEnabled);
      if (follow.current === session) {
        const latest = followConfig.current;
        await orderedFollowCommand(async () => {
          if (follow.current !== session) return;
          if (latest.connection) await bridge.configure(session.id, followSources(latest.connection, latest.downloaded));
          await bridge.setScrobbling(session.id, !!latest.scrobblingEnabled);
          await bridge.setMode(getEnhanced());
        });
      }
    });
    void ownership.current.catch(() => {
      if (follow.current !== session) return;
      stopListeningAlong();
      Alert.alert(_(msg`Could not start Listen Along.`));
    });
  }

  const submitFollowScrobbles = useEffectEvent((entries: FollowScrobble[], owner: string) => {
    const bridge = nativeFollow;
    if (!did || digest(did) !== owner || !scrobblingEnabled || !bridge) return;
    for (const entry of entries) {
      if (submitted.current.has(entry.id)) continue;
      submitted.current.add(entry.id);
      const queued = enqueueScrobble(entry.track, entry.time, connection ?? undefined, entry.id);
      void (queued ? bridge.acknowledge(owner, entry.id) : Promise.resolve())
        .catch(() => {})
        .finally(() => submitted.current.delete(entry.id));
    }
  });
  const drainFollowScrobbles = useEffectEvent(() => {
    if (!did || !scrobblingEnabled || !nativeFollow) return;
    const owner = digest(did);
    void nativeFollow.pendingScrobbles(owner).then(entries => submitFollowScrobbles(entries, owner)).catch(() => {});
  });

  const receiveFollow = useEffectEvent((next: FollowSnapshot) => {
    const session = follow.current;
    if (!session || session.owner !== did || next.sessionID !== session.id || next.sequence <= session.sequence) { drainFollowScrobbles(); return; }
    session.sequence = next.sequence;
    submitFollowScrobbles(next.scrobbles, digest(session.owner));
    if (next.phase === 'ended') {
      if (next.released) stopListeningAlong();
      return;
    }
    const playing = next.phase === 'playing';
    const changed = next.playID !== session.playID;
    if (changed) {
      session.playID = next.playID;
      session.confirmed = false;
      setFollowTrack(null);
    }
    if (next.status && JSON.stringify(next.status) !== JSON.stringify(session.friend.status)) {
      session.friend = { ...session.friend, status: next.status };
      setListeningAlong(session.friend);
    }
    if (next.track && playing && (!session.confirmed || session.trackID !== next.track.id)) {
      const song = next.track;
      setFollowTrack(song);
      if (!session.confirmed) {
        setRecentlyPlayed(previous => [song, ...previous.filter(item => item.id !== song.id)].slice(0, 20));
        setRecentCollections(previous => uniqueCollections([songCollection(song), ...previous]).slice(0, 80));
      }
      if (session.trackID !== song.id) session.published = undefined;
      session.trackID = song.id;
      session.confirmed = true;
    }
    if (playing && next.track && next.status) {
      const start = Date.now() - Math.max(0, next.position) * 1000;
      if (session.published !== next.playID || !session.publishedStart ||
          Math.abs(start - Date.parse(session.publishedStart)) > 3000) {
        session.published = next.playID;
        session.publishedStart = new Date(start).toISOString();
      }
      setListeningStatus(next.track, session.publishedStart, connection ?? undefined, session.friend.did);
    } else if (session.published !== undefined) {
      session.published = undefined;
      session.publishedStart = undefined;
      setListeningStatus(null);
    }
    showPlaying(playing);
    timeline.update({ position: next.position, duration: next.duration });
    setListenAlongRetryable(next.phase === 'unavailable' || next.phase === 'interrupted');
    setListenAlongError(next.phase === 'unavailable' ? _(msg`Could not play this song. Waiting for the next track.`)
      : next.phase === 'waiting' ? _(msg`Waiting for your friend to play another song.`)
      : next.phase === 'interrupted' ? _(msg`Playback interrupted.`)
      : next.phase === 'retrying' ? _(msg`Retrying…`)
      : next.phase === 'switching' ? _(msg`Trying another source…`)
      : next.phase === 'resolving' ? _(msg`Finding your friend’s track…`)
      : next.phase === 'starting' ? _(msg`Synchronizing playback…`) : null);
  });
  const finishFollow = useEffectEvent(stopListeningAlong);
  useEffect(() => {
    if (follow.current && (!audio || follow.current.owner !== did)) finishFollow();
    drainFollowScrobbles();
  }, [audio, did, scrobblingEnabled]);
  useEffect(() => {
    const bridge = nativeFollow;
    if (!bridge) return;
    const subscription = bridge.addListener('onSnapshot', receiveFollow);
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') {
        drainFollowScrobbles();
        if (follow.current) void bridge.snapshot().then(value => { if (value) receiveFollow(value); }).catch(() => {});
      }
    });
    return () => {
      subscription.remove();
      foreground.remove();
      finishFollow();
    };
  }, []);

  function retryListeningAlong() {
    const id = follow.current?.id;
    if (id) void orderedFollowCommand(() => nativeFollow?.retry(id)).catch(() => {});
  }

  function toggle() {
    if (follow.current) { stopListeningAlong(); return; }
    if (!current || !audio || active.current !== audio) return;
    if (preparing.current) {
      showPlaying(!(desiredPlaying.current ?? false));
      return;
    }
    if (!nativeSongs.current.length || status?.error || failed) {
      void run(() => start(currentSong ?? current), current.id);
      return;
    }
    const playing = desiredPlaying.current ?? audio.playing;
    showPlaying(!playing);
    try {
      if (playing) {
        audio.pause();
        storage.current?.savePosition(queueKey(current), audio.currentTime);
      } else if (completed.current || status?.didJustFinish || (audio.duration > 0 && audio.currentTime >= audio.duration)) {
        void run(() => start(currentSong ?? current), current.id);
      } else audio.play();
    } catch { reportError(); }
  }

  const currentIndex = queue.findIndex(song => current && queueKey(song) === queueKey(current));
  const canSkipNext = currentIndex >= 0 && (currentIndex < queue.length - 1 || canLoadMore || repeat === 'all');
  const upcoming = useMemo(() => currentIndex < 0 ? [] : queue.slice(currentIndex + 1).concat(
    repeat === 'all' && !canLoadMore ? queue.slice(0, currentIndex) : [],
  ), [currentIndex, queue, repeat, canLoadMore]);

  // Prefetch recommendations before the final native item ends.
  useEffect(() => {
    if (listeningAlong || (!sourcePlaylist?.id.startsWith('home:station') && (Platform.OS !== 'ios' || !autoplay)) || repeat !== 'off' || !connection || !currentSong || busy ||
        currentIndex < 0 || canLoadMore || upcoming.length > 3) return;
    const controller = new AbortController();
    const known = new Set(queue.map(song => song.id));
    void getSimilarSongs(connection, currentSong.id, controller.signal).catch(() => []).then(recommendations => {
      if (controller.signal.aborted) return;
      const candidates = [...recommendations, ...items.filter(song => song.artistId && song.artistId === currentSong.artistId), ...(sourcePlaylist?.id === "home:station" ? items : [])];
      const additions = [...new Map(candidates.filter(song => !known.has(song.id)).map(song => [song.id, song])).values()].slice(0, 20);
      if (!additions.length) {
        if (sourcePlaylist?.id === "home:station") setRepeat("all");
        return;
      }
      const next = queue.concat(additions);
      setRestoredQueue(libraryQueue.concat(additions));
      if (shuffledIds) setShuffledIds(next.map(queueKey));
    });
    return () => controller.abort();
  }, [autoplay, repeat, connection, currentSong, busy, currentIndex, canLoadMore, upcoming.length, queue, libraryQueue, items, shuffledIds, sourcePlaylist, listeningAlong]);

  function reorderUpcoming(id: string, offset: number) {
    if (busy || currentIndex < 0 || !Number.isFinite(offset)) return;
    const next = [...queue];
    const from = next.findIndex(song => queueKey(song) === id);
    if (from <= currentIndex) return;
    const to = Math.max(currentIndex + 1, Math.min(next.length - 1, from + Math.round(offset)));
    if (from === to) return;
    const [song] = next.splice(from, 1);
    next.splice(to, 0, song);
    if (shuffledIds) setShuffledIds(next.map(queueKey));
    else setRestoredQueue(next);
  }

  const syncNativeQueue = useEffectEvent(async (requested = queue, hasMore = canLoadMore) => {
    const player = active.current;
    if (follow.current || !player || player !== audio || !connection || !loadedSong.current || pending.current || preparing.current || restoring.current) return;
    const currentId = queueKey(loadedSong.current);
    const previous = nativeSongs.current;
    const index = player.currentIndex;
    const desiredIndex = requested.findIndex(song => queueKey(song) === currentId);
    if (index < 0 || desiredIndex < 0 || (!previous[index] || queueKey(previous[index]) !== currentId)) return;
    const desired = requested.slice(desiredIndex + 1);
    const existing = previous.slice(index + 1);
    const generation = ++nativeQueueGeneration.current;
    let common = 0;
    while (common < desired.length && common < existing.length && queueKey(desired[common]) === queueKey(existing[common])) common++;
    if (common === desired.length && common === existing.length) {
      player.loop = nativeLoop(repeat, hasMore);
      return;
    }
    const additions = desired.slice(common);
    const sources = await nativeSources(connection, additions);
    if (active.current !== player || generation !== nativeQueueGeneration.current || pending.current ||
        preparing.current || player.currentIndex !== index || (!loadedSong.current || queueKey(loadedSong.current) !== currentId)) return;
    const wasCompleted = completed.current;
    // Modify only future songs, preserving the current native item and position.
    preparing.current = true;
    try {
      for (let remove = previous.length - 1; remove >= index + 1 + common; remove--) player.remove(remove);
      nativeSongs.current = previous.slice(0, index + 1 + common).concat(additions);
      for (const source of sources) player.add(source);
      player.loop = nativeLoop(repeat, hasMore);
    } finally {
      preparing.current = false;
    }
    handleStatus(player.currentStatus);
    if (wasCompleted && player.trackCount > index + 1) {
      completed.current = false;
      if (player.currentIndex === index) player.skipTo(index + 1);
      player.play();
    }
  });
  useEffect(() => {
    if (!audio || !currentSong || busy) return;
    void syncNativeQueue();
  }, [audio, currentSong, queue, repeat, canLoadMore, busy]);

  function playCollection(songs: NavidromeSong[], id?: string, shuffle = false, playlist?: { id: string; name: string }) {
    stopListeningAlong();
    const unique = songs.map((song, index) => ({ ...song, queueKey: song.queueKey ?? song.id + ':' + index }));
    if (!unique.length) return;
    const ids = unique.map(queueKey);
    if (shuffle) {
      for (let index = ids.length - 1; index > 0; index--) {
        const swap = Math.floor(Math.random() * (index + 1));
        [ids[index], ids[swap]] = [ids[swap], ids[index]];
      }
    }
    const first = unique.find((song) => id ? song.id === id : queueKey(song) === ids[0]);
    if (!first) return;
    void run(async () => {
      setRestoredQueue(unique);
      setCollectionQueue(true);
      setSourcePlaylist(playlist ?? null);
      if (playlist?.id === "home:station") setRepeat("off");
      setShuffledIds(shuffle ? ids : null);
      await start(first, getPlaybackQueue(unique, shuffle ? ids : null), false);
    }, first.id);
  }

  function enqueueCollection(songs: NavidromeSong[], position: 'next' | 'after') {
    if (follow.current) return;
    if (currentIndex < 0 || busy) return;
    const history = queue.slice(0, currentIndex + 1);
    const incoming: NavidromeSong[] = songs.map((song, index) => ({ ...song, queueKey: song.id + ':' + Date.now() + ':' + index }));
    if (!incoming.length) return;
    const remaining = queue.slice(currentIndex + 1);
    const next = history.concat(position === 'next' ? incoming.concat(remaining) : remaining.concat(incoming));
    setRestoredQueue(next);
    if (shuffledIds) setShuffledIds(next.map((song) => song.id));
    // Preserve library pagination; future pages append after the loaded queue.
    setSourcePlaylist(null);
  }

  function toggleShuffle() {
    if (follow.current) return;
    if (shuffledIds) {
      setShuffledIds(null);
      return;
    }
    const ids = libraryQueue.filter(song => !current || queueKey(song) !== queueKey(current)).map(queueKey);
    for (let index = ids.length - 1; index > 0; index--) {
      const swap = Math.floor(Math.random() * (index + 1));
      [ids[index], ids[swap]] = [ids[swap], ids[index]];
    }
    setShuffledIds(current ? [queueKey(current), ...ids] : ids);
  }

  function cycleRepeat() {
    if (follow.current) return;
    const next = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
    setRepeat(next);
    if (active.current) active.current.loop = nativeLoop(next, canLoadMore);
  }

  function seek(seconds: number) {
    if (follow.current || !current || !audio || !Number.isFinite(seconds)) return;
    const duration = audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const index = audio.currentIndex;
    const generation = nativeQueueGeneration.current;
    void run(async () => {
      seeking.current = true;
      scrobblePlayback.discontinuity();
      try {
        await audio.seekTo(Math.max(0, Math.min(duration, seconds)));
      } finally {
        if (active.current === audio) {
          seeking.current = false;
          scrobblePlayback.discontinuity();
        }
      }
      if (active.current !== audio || audio.currentIndex !== index || generation !== nativeQueueGeneration.current) return;
      timeline.update({ position: audio.currentTime });
      storage.current?.savePosition(queueKey(current), audio.currentTime);
    });
  }

  function skipPreviousTrack() {
    if (follow.current) return;
    if (currentIndex > 0) void run(() => start(queue[currentIndex - 1]));
  }

  function skipPrevious() {
    if (follow.current) return;
    if (!audio || !current) return;
    if (audio.currentTime > 3 || currentIndex === 0) seek(0);
    else skipPreviousTrack();
  }

  function skipNext() {
    if (follow.current) return;
    if (!canSkipNext) return;
    if (!follow.current && nativeSongs.current.length && audio && audio.currentIndex < audio.trackCount - 1) {
      audio.next();
      // Explicit skip starts playback, even when the previous item was paused.
      audio.play();
      return;
    }
    void run(async () => {
      let next: NavidromeSong | undefined = queue[currentIndex + 1];
      let expanded = queue;
      let hasNextPage = canLoadMore;
      while (!next && hasNextPage && active.current === audio) {
        const result = await query.fetchNextPage({ cancelRefetch: false, throwOnError: true });
        const songs = new Map(libraryQueue.map(song => [song.id, song]));
        for (const song of result.data?.pages.flat() ?? []) songs.set(song.id, song);
        expanded = getPlaybackQueue([...songs.values()].filter(song => !connection?.library || (current && queueKey(song) === queueKey(current)) || availableCopies(connection, song).length > 0), shuffledIds);
        next = expanded[expanded.findIndex(song => current && queueKey(song) === queueKey(current)) + 1];
        hasNextPage = result.hasNextPage;
      }
      if (!next && repeat === 'all') next = expanded[0];
      if (next && active.current === audio) await start(next, expanded, hasNextPage);
    });
  }

  const onFinish = useEffectEvent(() => {
    // All already-loaded items advance natively. Fetch or wrap only if a library
    // page was not loaded before reaching the native boundary.
    if (active.current && active.current.currentIndex >= active.current.trackCount - 1 && canLoadMore) skipNext();
    else if (active.current?.currentStatus.didJustFinish) void appleMusic.endPlaybackTransition().catch(() => {});
  });
  useEffect(() => {
    if (status?.didJustFinish && playbackStarted.current && restorePosition.current === null && !restoring.current) onFinish();
  }, [status?.didJustFinish]);

  const onPlaybackError = useEffectEvent(() => {
    if (follow.current) {
      setListenAlongError(_(msg`Could not play this song. Waiting for the next track.`));
      return;
    }
    Alert.alert(_(msg`Playback unavailable`), _(msg`Could not play this song. Check your music sources and try again.`));
  });
  useEffect(() => {
    if (status?.error) onPlaybackError();
  }, [status?.error]);

  const changeVolume = (volume: number) => {
    if (systemVolumeAvailable || !active.current || !Number.isFinite(volume)) return;
    const value = Math.max(0, Math.min(1, volume));
    active.current.volume = value;
    timeline.update({ volume: value });
    // Preferences are saved independently of whether a track is loaded.
    storage.current?.saveVolume(value);
  };

  return (
    <AudioContext.Provider value={{ timeline, changeVolume }}>
      <PlayerContext.Provider value={connection && audio ? {
        listeningAlong,
        listenAlongError,
        listenAlongRetryable,
        listenAlong,
        stopListeningAlong,
        retryListeningAlong,
        song: displaySong ? { ...displaySong, isPlaying: listeningAlong ? !!optimisticPlaying : optimisticPlaying ?? !!status?.playing } : null,
        available: true,
        busy,
        failed: failed || !!status?.error,
        audioUnavailable: false,
        canSkipNext: !listeningAlong && canSkipNext,
        canSkipPrevious: !listeningAlong && currentIndex >= 0,
        canSkipPreviousTrack: !listeningAlong && currentIndex > 0,
        recentlyPlayed,
        recentCollections,
        upcoming: listeningAlong ? [] : upcoming,
        reorderUpcoming,
        reorderableUpcomingCount: Math.max(0, queue.length - currentIndex - 1),
        autoplay,
        toggleAutoplay: () => { if (!follow.current) setAutoplay(value => !value); },
        canLoadMore,
        playCollection,
        playSource: (song, source) => {
          stopListeningAlong();
          void run(async () => {
            const chosen = { ...song, preferredSource: source };
            const next = queue.some(item => item.id === song.id) ? queue.map(item => item.id === song.id ? chosen : item) : [chosen, ...queue];
            setRestoredQueue(next);
            setCollectionQueue(true);
            await start(chosen, next, false);
          }, song.id);
        },
        enqueueCollection,
        sourcePlaylist,
        shuffle: shuffledIds !== null,
        repeat,
        toggleShuffle,
        cycleRepeat,
        favoriteBusy: favoriteMutation.isPending,
        toggleFavorite: (song = (listeningAlong ? followTrack : currentSong) ?? undefined) => {
          if (!connection || !song || favoriteMutation.isPending) return;
          favoriteMutation.mutate({ connection, id: song.id, song, favorite: !song.starred });
        },
        pendingSongId: pendingSongId ?? (status?.isBuffering && !status.error ? current?.id : undefined),
        playSong: (id) => {
          stopListeningAlong();
          if (current && queueKey(current) === id) return toggle();
          const queued = libraryQueue.find(item => queueKey(item) === id || copiesOf(item).some(copy => copy.id === id));
          const song = queued ?? items.find((item) => item.id === id);
          if (song) void run(async () => {
            if (!queued && collectionQueue) {
              setCollectionQueue(false);
              setSourcePlaylist(null);
              setRestoredQueue([]);
              setShuffledIds(null);
            }
            await start(song, !queued && collectionQueue ? items : queue, !queued && collectionQueue ? query.hasNextPage : canLoadMore);
          }, id);
        },
        toggle,
        skipNext,
        skipPrevious,
        skipPreviousTrack,
        seek,
      } : { ...disconnectedPlayer, audioUnavailable: !!connection && audioUnavailable }}>
        {children}
      </PlayerContext.Provider>
    </AudioContext.Provider>
  );
}

// Subscribe only where the timeline is visible, keeping library and tab updates
// independent of the frequent playback-position events.
export function usePlaybackTimeline() {
  const { timeline, changeVolume } = useContext(AudioContext);
  const snapshot = useTimeline(timeline);
  return { ...snapshot, setVolume: changeVolume };
}

export function usePlaybackVolume() {
  const { timeline, changeVolume } = useContext(AudioContext);
  return { volume: useTimelineVolume(timeline), setVolume: changeVolume };
}

export function usePlayer() {
  const player = useContext(PlayerContext);
  if (!player) throw new Error('PlayerProvider is missing');
  return player;
}

