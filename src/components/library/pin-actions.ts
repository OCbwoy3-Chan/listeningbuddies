import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useConnection } from '@/music/connection-provider';
import { usePlayer } from '@/music/player-provider';
import { defaultTap, pinKey, useLibraryPins, type PinItem, type TapAction } from '@/music/library-pins';
import { favoriteSongsKey, resolvePinSongs } from '@/music/collection-playback';
import { getFavoriteSongs, type NavidromeAlbum, type NavidromePlaylist, type NavidromeSong } from '@/music/navidrome';
import type { TrackAction } from '../track-menu';
import { useRootNavigationState, type Href } from 'expo-router';
import { detailHref } from '@/navigation/routes';

export function pinHref(item: PinItem, _search = false, highlightSong?: string): Href {
  const album = item.kind === 'song' && item.albumId;
  return detailHref('collection', { kind: album ? 'album' : item.kind, id: album || item.id, name: album ? item.album || item.name : item.name, coverArt: item.coverArt || '', ...(album || highlightSong ? { highlightSong: album ? item.id : highlightSong! } : {}) });
}
export function openLabel(item: PinItem) { return item.kind === 'song' ? item.albumId ? 'Go to Album' : 'Go to Song' : item.kind === 'album' ? 'Go to Album' : item.kind === 'artist' ? 'Go to Artist' : 'Go to Playlist'; }
export function pinToggleAction(store: ReturnType<typeof useLibraryPins>, item: PinItem): TrackAction {
  const pinned = store.pins.some(pin => pinKey(pin) === pinKey(item));
  const full = !pinned && store.pins.length >= 6;
  const kind = item.kind === 'favorites' ? 'Playlist' : item.kind[0].toUpperCase() + item.kind.slice(1);
  return { label: `${pinned ? 'Unpin' : 'Pin'} ${kind}`, icon: pinned ? 'pin.slash' : 'pin', disabled: !store.ready || full, subtitle: full ? 'Unpin an item to free a slot' : undefined, onPress: () => store.toggle(item, !pinned) };
}
export function usePinActions(item: PinItem) {
  useRootNavigationState();
  const store = useLibraryPins();
  const { connection } = useConnection();
  const player = usePlayer();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const active = useRef({ connection, player });
  useLayoutEffect(() => { active.current = { connection, player }; }, [connection, player]);
  const pin = store.pins.find(pin => pinKey(pin) === pinKey(item));
  const tapAction = pin?.tapAction ?? defaultTap(item);
  async function playback(action: 'play' | 'shuffle' | 'next') {
    if (!connection || busy || !player.available || player.busy) return;
    setBusy(true);
    try {
      const songs = await resolvePinSongs(client, connection, item);
      if (active.current.connection?.salt !== connection.salt) return;
      if (!songs.length) { Alert.alert('No songs available'); return; }
      const latest = active.current.player;
      if (!latest.available || latest.busy) return;
      if (action === 'next') latest.enqueueCollection(songs, 'next');
      else latest.playCollection(songs, undefined, action === 'shuffle', item.kind === 'playlist' ? { id: item.id, name: item.name } : item.kind === 'favorites' ? { id: 'home:saved-favorites', name: item.name } : undefined);
    } catch { Alert.alert('Could not load music', 'Check your connection and try again.'); }
    finally { setBusy(false); }
  }
  const favoriteSongs = useQuery({ queryKey: favoriteSongsKey(connection), queryFn: ({ signal }) => getFavoriteSongs(connection!, signal), enabled: !!connection && item.kind === 'favorites' });
  const key = ['navidrome', connection?.salt];
  const cachedSongs = item.kind === 'favorites' ? favoriteSongs.data : item.kind === 'album' ? client.getQueryData<NavidromeAlbum>([...key, 'album', item.id])?.song : item.kind === 'playlist' ? client.getQueryData<NavidromePlaylist>([...key, 'playlist', item.id])?.entry : item.kind === 'artist' ? client.getQueryData<NavidromeSong[]>([...key, 'topSongs', item.id]) : undefined;
  const disabled = !connection || busy || !player.available || player.busy || cachedSongs?.length === 0;
  const playActions: TrackAction[] = [{ label: 'Play', icon: 'play.fill', disabled, onPress: () => void playback('play') }, ...(item.kind !== 'song' ? [{ label: 'Shuffle', icon: 'shuffle' as const, disabled, onPress: () => void playback('shuffle') }] : []), { label: 'Play Next', icon: 'text.line.first.and.arrowtriangle.forward', disabled: disabled || !player.song, onPress: () => void playback('next') }];
  const options: { value: TapAction; label: string; icon: TrackAction['icon'] }[] = [{ value: 'open', label: openLabel(item), icon: 'arrow.right' }, { value: 'play', label: 'Play', icon: 'play.fill' }, ...(item.kind !== 'song' ? [{ value: 'shuffle' as const, label: 'Shuffle', icon: 'shuffle' as const }] : [])];
  const selected = item.kind === 'song' ? player.song?.id === item.id : item.kind === 'album' ? player.song?.albumId === item.id : item.kind === 'playlist' ? player.sourcePlaylist?.id === item.id : false;
  return { pin, tapAction, selected, href: (search?: boolean) => pinHref(item, search, selected && item.kind === 'album' ? player.song?.id : undefined), playback, playActions, options, toggle: pinToggleAction(store, item), setTap: (value: TapAction) => store.setTap(item, value) };
}



