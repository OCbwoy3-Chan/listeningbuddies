import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ActionSheetIOS, ActivityIndicator, Alert, Platform, View } from 'react-native';

import { useConnection } from '@/music/connection-provider';
import { appleMusic } from '@/music/apple-music';
import { availableCopies, editablePlaylist, provider, sourceName } from '@/music/sources';
import { resolveRecording } from '@/music/recordings';
import { addSongToPlaylist, getPlaylists, getSong, type NavidromeSong } from '@/music/navidrome';
import { songPin, useLibraryPins } from '@/music/library-pins';
import { pinToggleAction } from './library/pin-actions';
import { usePlayer } from '@/music/player-provider';
import { getArtistCredits } from '@/music/artist-credits';
import { useDownloadAction } from './download-action';
import { useTealShare } from './teal-share';
import { ChoiceSheet } from './choice-sheet';
import TrackMenu, { type TrackAction } from './track-menu';
import { AppButton, AppText } from './ui';

export function collectionHref(kind: 'artist' | 'album' | 'playlist' | 'downloads' | 'favorites' | 'song', id: string, name: string, highlightSong?: string): Href {
  return { pathname: '/(tabs)/library/collection', params: { kind, id, name, ...(highlightSong ? { highlightSong } : {}) } } as Href;
}

export function useSourceActions() {
  const { connection, apple } = useConnection();
  const player = usePlayer();
  const client = useQueryClient();
  return (song: NavidromeSong): TrackAction[] => {
    if (!connection?.library) return [];
    return [
      { label: 'Play from…', icon: 'music.note', onPress: () => {
        void resolveRecording(connection, song).then(resolved => {
          const copies = availableCopies(connection, resolved);
          ActionSheetIOS.showActionSheetWithOptions({
            options: [...copies.map(copy => sourceName(connection, copy.id)), 'Cancel'],
            cancelButtonIndex: copies.length,
          }, index => {
            if (copies[index]) player.playSource(resolved, provider(copies[index].id));
          });
        }).catch(() => Alert.alert('Could not find playback sources'));
      }},
      ...(apple && connection.library.appleCatalog && !song.libraryId ? [{ label: 'Add to Apple Music Library', icon: 'plus' as const, onPress: () => {
        void resolveRecording(connection, song).then(async resolved => {
          if (!resolved.catalogId) throw new Error('No matching Apple Music recording');
          await appleMusic.addToLibrary(resolved.catalogId);
          await client.invalidateQueries({ queryKey: ['navidrome'] });
        }).catch(() => Alert.alert('Could not add song to Apple Music'));
      }}] : []),
    ];
  };
}

export function useTrackActions(song: NavidromeSong | null) {
  const { _ } = useLingui();
  const { connection } = useConnection();
  const player = usePlayer();
  const sourceActions = useSourceActions();
  const pinStore = useLibraryPins();
  const downloads = useDownloadAction();
  const share = useTealShare();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'artists' | 'playlist' | 'info' | null>(null);
  const detail = useQuery({
    queryKey: ['navidrome', connection?.salt, 'song', song?.id],
    queryFn: ({ signal }) => getSong(connection!, song!.id, signal),
    enabled: !!connection && !!song,
    staleTime: 60_000, retry: false,
  });
  const track = { ...song, ...detail.data };
  const artists = getArtistCredits(track);
  const artistText = track.artist || artists.map((artist) => artist.name).join(', ');
  const album = track.albumId && track.album ? { id: track.albumId, name: track.album } : null;
  const navigate = (kind: 'artist' | 'album' | 'playlist', id: string, name: string) => {
    const destination = collectionHref(kind, id, name, kind === 'album' ? song?.id : undefined);
    if (router.canDismiss()) router.dismissTo(destination, { withAnchor: true });
    else router.push(destination);
  };
  const artistChoices: TrackAction[] = artists.map((artist) => ({
    label: artist.name, icon: 'person.crop.circle', onPress: () => navigate('artist', artist.id ?? '', artist.name),
  }));
  function showArtists(title: string, actions: TrackAction[]) {
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({
        title, options: [...actions.map((action) => action.label), _(msg`Cancel`)], cancelButtonIndex: actions.length,
      }, (index) => actions[index]?.onPress());
    } else setDialog('artists');
  }
  const destinations: TrackAction[] = [
    ...(player.sourcePlaylist ? [{ label: _(msg`Go to Playlist`), subtitle: player.sourcePlaylist.name, icon: 'music.note.list' as const,
      onPress: () => {
        const source = player.sourcePlaylist!;
        if (!source.id.startsWith('home:')) return navigate('playlist', source.id, source.name);
        const destination = source.id === 'home:saved-favorites'
          ? collectionHref('favorites', 'favorites', source.name)
          : { pathname: '/(tabs)/(home)/mix', params: { id: source.id.slice(5) } } as Href;
        if (router.canDismiss()) router.dismissTo(destination, { withAnchor: true });
        else router.push(destination);
      } }] : []),
    ...(album ? [{ label: _(msg`Go to Album`), subtitle: album.name, icon: 'square.stack' as const, onPress: () => navigate('album', album.id, album.name) }] : []),
    ...(artistChoices.length ? [{
      label: _(msg`Go to Artist`), subtitle: artistText, icon: 'mic' as const,
      onPress: () => showArtists(_(msg`Artists`), artistChoices),
    }] : []),
  ];
  const playlists = useQuery({
    queryKey: ['navidrome', connection?.salt, 'playlists'],
    queryFn: ({ signal }) => getPlaylists(connection!, signal),
    enabled: !!connection && dialog === 'playlist', retry: false,
  });
  const add = useMutation({
    mutationFn: ({ playlistId, songId }: { playlistId: string; songId: string }) => addSongToPlaylist(connection!, playlistId, songId),
    onSuccess: () => {
      setDialog(null);
      void queryClient.invalidateQueries({ queryKey: ['navidrome', connection?.salt, 'playlists'] });
      void queryClient.invalidateQueries({ queryKey: ['navidrome', connection?.salt, 'playlist'] });
      Alert.alert(_(msg`Added to playlist`));
    },
    onError: () => Alert.alert(_(msg`Could not add song to playlist`)),
  });
  const quickActions: TrackAction[] = [
    { label: song?.starred ? _(msg`Unfavorite`) : _(msg`Favorite`), icon: song?.starred ? 'star.fill' : 'star', disabled: player.favoriteBusy, onPress: () => song && player.toggleFavorite(song) },
    ...(song ? [{ label: _(msg`Share`), icon: 'square.and.arrow.up' as const, disabled: !artistText, onPress: () => share.open('track', artistText, song.title) }] : []),
  ];
  const libraryActions: TrackAction[] = [
    ...(song ? [pinToggleAction(pinStore, songPin(song)), ...sourceActions(song)] : []),
    { label: _(msg`Add to Playlist`), icon: 'text.badge.plus', onPress: () => setDialog('playlist') },
  ];
  const informationActions: TrackAction[] = [
    { label: _(msg`Song Information`), icon: 'info.circle', onPress: () => setDialog('info') },
  ];
  const downloadActions = downloads.available && song ? [downloads.action([{ ...song, ...detail.data }])] : [];
  const groups = [quickActions, libraryActions, destinations, informationActions, downloadActions];
  const close = () => setDialog(null);
  return {
    groups, quickActions, libraryActions, destinations, informationActions, downloadActions,
    previewItem: song ? songPin({ ...song, ...detail.data }) : null,
    artistMenu: artistText && destinations.length ? <TrackMenu groups={[destinations]} triggerText={artistText} title={artistText} /> : null,
    menu: song ? <TrackMenu groups={groups} /> : null,
    dialogs: <>
      {share.dialog}
      <ChoiceSheet visible={dialog === 'artists'} title={_(msg`Artists`)} actions={artistChoices} onClose={close} />
      <ChoiceSheet visible={dialog === 'playlist'} title={_(msg`Add to Playlist`)} onClose={close}>
        {playlists.isPending ? <ActivityIndicator /> : playlists.isError ? <AppButton label={_(msg`Try again`)} onPress={() => void playlists.refetch()} /> :
          playlists.data?.filter((item) => editablePlaylist(connection, item)).map((item) =>
            <AppButton key={item.id} fullWidth label={item.name} disabled={add.isPending} onPress={() => song && add.mutate({ playlistId: item.id, songId: song.id })} />)}
        {playlists.isSuccess && !playlists.data.some((item) => editablePlaylist(connection, item)) && <AppText tone="secondary">{_(msg`No editable playlists`)}</AppText>}
      </ChoiceSheet>
      <ChoiceSheet visible={dialog === 'info'} title={_(msg`Song Information`)} onClose={close}>
        <View style={{ gap: 12, padding: 8 }}>
          <AppText variant="title">{song?.title}</AppText>
          <AppText tone="secondary">{song?.artist}</AppText>
          {!!track.album && <AppText>{track.album}</AppText>}
          {!!track.year && <AppText>{track.year}</AppText>}
          {!!track.duration && <AppText>{Math.floor(track.duration / 60)}:{String(track.duration % 60).padStart(2, '0')}</AppText>}
          {!!track.suffix && <AppText>{track.suffix.toUpperCase()}</AppText>}
        </View>
      </ChoiceSheet>
    </>,
  };
}

