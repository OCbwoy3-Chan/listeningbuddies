import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ActionSheetIOS, ActivityIndicator, Alert, Platform, View } from 'react-native';

import { useConnection } from '@/music/connection-provider';
import { addSongToPlaylist, getPlaylists, getSong, type NavidromeSong } from '@/music/navidrome';
import { usePlayer } from '@/music/player-provider';
import { useDownloadAction } from './download-action';
import { useNavidromeShare } from './navidrome-share';
import { ChoiceSheet } from './choice-sheet';
import TrackMenu, { type TrackAction } from './track-menu';
import { AppButton, AppText } from './ui';

export function collectionHref(kind: 'artist' | 'album' | 'playlist' | 'downloads', id: string, name: string): Href {
  return { pathname: '/(tabs)/library/collection', params: { kind, id, name } } as Href;
}

export function useTrackActions(song: NavidromeSong | null) {
  const { _ } = useLingui();
  const { connection } = useConnection();
  const player = usePlayer();
  const downloads = useDownloadAction();
  const share = useNavidromeShare();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'artists' | 'playlist' | 'info' | null>(null);
  const detail = useQuery({
    queryKey: ['navidrome', connection?.salt, 'song', song?.id],
    queryFn: ({ signal }) => getSong(connection!, song!.id, signal),
    enabled: !!connection && !!song,
    staleTime: 60_000, retry: false,
  });
  const track = { ...song, ...detail.data };
  const artists = track.artists?.filter((item) => item.id && item.name) ?? [];
  if (!artists.length && track.artistId && track.artist) artists.push({ id: track.artistId, name: track.artist });
  const uniqueArtists = [...new Map(artists.map((artist) => [artist.id, artist])).values()];
  const album = track.albumId && track.album ? { id: track.albumId, name: track.album } : null;
  const navigate = (kind: 'artist' | 'album' | 'playlist', id: string, name: string) => {
    // Close only the fullscreen modal, then navigate within the existing tabs.
    if (router.canDismiss()) router.dismiss();
    router.push(collectionHref(kind, id, name));
  };
  const artistChoices: TrackAction[] = uniqueArtists.map((artist) => ({
    label: artist.name, icon: 'person.crop.circle', onPress: () => navigate('artist', artist.id, artist.name),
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
      onPress: () => navigate('playlist', player.sourcePlaylist!.id, player.sourcePlaylist!.name) }] : []),
    ...(album ? [{ label: _(msg`Go to Album`), subtitle: album.name, icon: 'square.stack' as const, onPress: () => navigate('album', album.id, album.name) }] : []),
    ...(artistChoices.length ? [{
      label: _(msg`Go to Artist`), subtitle: track.artist ?? uniqueArtists.map((artist) => artist.name).join(', '), icon: 'mic' as const,
      onPress: () => artistChoices.length === 1 ? artistChoices[0].onPress() : showArtists(_(msg`Artists`), artistChoices),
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
  const groups: TrackAction[][] = [
    [
      ...(downloads.available && song ? [downloads.action([{ ...song, ...detail.data }])] : []),
      { label: song?.starred ? _(msg`Unfavorite`) : _(msg`Favorite`), icon: song?.starred ? 'star.fill' : 'star', disabled: player.favoriteBusy, onPress: player.toggleFavorite },
      ...(song ? [{ label: _(msg`Share`), icon: 'square.and.arrow.up' as const, disabled: !connection, onPress: () => share.open(song.id, song.title) }] : []),
    ],
    destinations,
    [
      { label: _(msg`Add to Playlist`), icon: 'text.badge.plus', onPress: () => setDialog('playlist') },
      { label: _(msg`Song Information`), icon: 'info.circle', onPress: () => setDialog('info') },
    ],
  ];
  const close = () => setDialog(null);
  return {
    artistMenu: song?.artist && destinations.length ? <TrackMenu groups={[destinations]} triggerText={song.artist} /> : null,
    menu: song ? <TrackMenu groups={groups} /> : null,
    dialogs: <>
      {share.dialog}
      <ChoiceSheet visible={dialog === 'artists'} title={_(msg`Artists`)} actions={artistChoices} onClose={close} />
      <ChoiceSheet visible={dialog === 'playlist'} title={_(msg`Add to Playlist`)} onClose={close}>
        {playlists.isPending ? <ActivityIndicator /> : playlists.isError ? <AppButton label={_(msg`Try again`)} onPress={() => void playlists.refetch()} /> :
          playlists.data?.filter((item) => !item.owner || item.owner === connection?.username).map((item) =>
            <AppButton key={item.id} fullWidth label={item.name} disabled={add.isPending} onPress={() => song && add.mutate({ playlistId: item.id, songId: song.id })} />)}
        {playlists.isSuccess && !playlists.data.some((item) => !item.owner || item.owner === connection?.username) && <AppText tone="secondary">{_(msg`No editable playlists`)}</AppText>}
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
