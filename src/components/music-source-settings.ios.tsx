import { Button, Host, HStack, List, Menu, Section, Spacer, Text, Toggle, VStack } from '@expo/ui/swift-ui';
import { disabled, environment, font, foregroundStyle, labelsHidden, listStyle, tint } from '@expo/ui/swift-ui/modifiers';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Alert, Linking } from 'react-native';

import { atoms as a, useTheme } from '@/alf';
import { useConnection } from '@/music/connection-provider';
import { clearMusicCaches, musicCacheBytes } from '@/music/music-cache';
import { normalizeServer, type NavidromeConnection } from '@/music/navidrome';
import { sourceId } from '@/music/sources';

function move<T>(items: T[], indices: number[], destination: number) {
  const moved = indices.map(index => items[index]);
  const remaining = items.filter((_, index) => !indices.includes(index));
  remaining.splice(destination - indices.filter(index => index < destination).length, 0, ...moved);
  return remaining;
}

function Details({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <VStack alignment="leading">
      <Text>{title}</Text>
      <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundStyle('secondary')]}>{subtitle}</Text>
    </VStack>
  );
}

export function MusicSourceSettings() {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { servers, appleEnabled, appleStatus, disabledSources, priority, enrichment, loading, busy,
    connect, reconnect, disconnect, setAppleEnabled, setSourceEnabled, setPriority, setEnrichment } = useConnection();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [cacheBytes, setCacheBytes] = useState<number>();
  const [clearing, setClearing] = useState(false);
  const locked = loading || busy || clearing;
  const serverTitle = _(msg`Select a Navidrome server`);
  const signInTitle = _(msg`Sign in to Navidrome`);

  useEffect(() => {
    let active = true;
    void musicCacheBytes().then(bytes => { if (active) setCacheBytes(bytes); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  function selectServer(existing?: NavidromeConnection, address = existing?.server ?? '') {
    Alert.prompt(serverTitle, _(msg`Enter your server address, for example https://music.example.com.`), [
      { text: _(msg`Cancel`), style: 'cancel' },
      { text: _(msg`Continue`), onPress: value => {
        try {
          const server = normalizeServer(value ?? '');
          promptCredentials(server, existing?.username ?? '', existing);
        } catch {
          Alert.alert(serverTitle, _(msg`Enter a valid Navidrome server URL, including http:// or https://.`), [
            { text: _(msg`Cancel`), style: 'cancel' },
            { text: _(msg`Try again`), onPress: () => selectServer(existing, value) },
          ]);
        }
      } },
    ], 'plain-text', address, 'url');
  }

  function promptCredentials(server: string, username = '', existing?: NavidromeConnection) {
    Alert.prompt(signInTitle, server, [
      { text: _(msg`Cancel`), style: 'cancel' },
      { text: _(msg`Sign In`), onPress: (value: unknown) => {
        if (value && typeof value === 'object' && 'login' in value && 'password' in value
          && typeof value.login === 'string' && typeof value.password === 'string') {
          void signIn(server, value.login, value.password, existing);
        }
      } },
    ], 'login-password', username);
  }

  async function signIn(server: string, username: string, password: string, existing?: NavidromeConnection) {
    let message: string;
    if (!username.trim() || !password) message = _(msg`Enter your Navidrome username and password.`);
    else {
      try {
        await connect(server, username, password, existing ? sourceId(existing) : undefined);
        return;
      } catch {
        message = _(msg`Could not connect to Navidrome. Check your server address and credentials.`);
      }
    }
    Alert.alert(signInTitle, message, [
      { text: _(msg`Cancel`), style: 'cancel' },
      { text: _(msg`Change Server`), onPress: () => selectServer(existing, server) },
      { text: _(msg`Try again`), onPress: () => promptCredentials(server, username, existing) },
    ]);
  }

  async function reconnectAccount(server: NavidromeConnection) {
    try {
      await reconnect(sourceId(server));
      Alert.alert('Navidrome', _(msg`Connected successfully.`));
    } catch {
      Alert.alert('Navidrome', _(msg`Could not connect to Navidrome. Check your server address and credentials.`), [
        { text: _(msg`Cancel`), style: 'cancel' },
        { text: _(msg`Sign In`), onPress: () => promptCredentials(server.server, server.username, server) },
      ]);
    }
  }

  function disconnectAccount(server: NavidromeConnection) {
    Alert.alert(_(msg`Disconnect`), `${server.username}\n${server.server}`, [
      { text: _(msg`Cancel`), style: 'cancel' },
      { text: _(msg`Disconnect`), style: 'destructive', onPress: () => {
        void disconnect(sourceId(server)).catch(() => Alert.alert('Navidrome', _(msg`Could not disconnect from Navidrome. Try again.`)));
      } },
    ]);
  }

  async function authorizeApple() {
    try {
      await setAppleEnabled(true);
    } catch {
      Alert.alert('Apple Music', _(msg`Could not save your settings. Try again.`));
    }
  }

  function saveOrder<T>(items: T[], indices: number[], destination: number, save: (next: T[]) => Promise<void>) {
    void save(move(items, indices, destination)).catch(() => Alert.alert(_(msg`Could not save your settings. Try again.`)));
  }

  async function clearCaches() {
    setClearing(true);
    try {
      await queryClient.cancelQueries();
      await clearMusicCaches();
      await queryClient.invalidateQueries();
      setCacheBytes(await musicCacheBytes());
    } catch {
      Alert.alert(_(msg`Clear Caches`), _(msg`Could not clear caches. Try again.`));
    } finally {
      setClearing(false);
    }
  }

  const sourceEnabled = (id: string) => !disabledSources.includes(id);
  const changeSource = (id: string, enabled: boolean) => {
    void setSourceEnabled(id, enabled).catch(() => Alert.alert(_(msg`Could not save your settings. Try again.`)));
  };
  const appleDetail = (() => {
    if (appleEnabled && !sourceEnabled('apple')) return _(msg`Disabled`);
    switch (appleStatus?.state) {
      case 'ready': return _(msg`Authorized`);
      case 'libraryOnly': return _(msg`iTunes search`);
      case 'subscriptionUnavailable': return _(msg`Playback subscription unavailable`);
      case 'permissionDenied': return _(msg`Apple Music access denied`);
      case 'permissionRestricted': return _(msg`Apple Music access restricted`);
      case 'notDetermined': return _(msg`Authorization required`);
      case 'networkError': return _(msg`Could not reach Apple Music`);
      case 'apiError': return appleStatus.stage === 'subscription'
        ? _(msg`Could not check Apple Music subscription`)
        : _(msg`Apple Music API authorization or service error`);
      case 'unavailable': return _(msg`Apple Music requires a supported iOS development build`);
      default: return appleEnabled ? _(msg`Checking Apple Music…`) : _(msg`Not connected`);
    }
  })();
  function showAppleDiagnostics() {
    const details = [appleDetail];
    if (appleStatus?.bundleId) details.push(`${_(msg`Installed bundle identifier`)}: ${appleStatus.bundleId}`);
    if (appleStatus?.subscriptionAvailable === false && appleStatus.state !== 'subscriptionUnavailable') {
      details.push(_(msg`Playback subscription unavailable`));
    }
    if (appleStatus?.diagnostic) details.push(appleStatus.diagnostic);
    if (appleStatus?.libraryDiagnostic) details.push(appleStatus.libraryDiagnostic);
    if (appleStatus?.state === 'libraryOnly') details.push(_(msg`iTunes search is available without a MusicKit developer token. Playback depends on your Apple Music access and may stop in the background.`));
    if (appleStatus?.state === 'apiError' && appleStatus.stage !== 'subscription') {
      details.push(_(msg`Verify that MusicKit is enabled for the installed app’s bundle identifier in the Apple Developer portal. Sideloading can change this identifier.`));
    }
    Alert.alert('Apple Music', details.join('\n\n'));
  }
  const playbackRows = priority.map(id => {
    const server = servers.find(item => sourceId(item) === id);
    return { id, title: server ? server.username : 'Apple Music', subtitle: server ? sourceEnabled(id) ? server.server : server.server + ' · ' + _(msg`Disabled`) : appleDetail };
  });
  const cacheSize = cacheBytes === undefined ? '' : cacheBytes < 1_000_000
    ? `${Math.round(cacheBytes / 1000)} KB` : `${(cacheBytes / 1_000_000).toFixed(1)} MB`;

  return (
    <Host style={a.flex_1}>
      <List modifiers={[listStyle('insetGrouped'), tint(palette.accent), environment('editMode', editing ? 'active' : 'inactive'), disabled(locked)]}>
        <Section title={_(msg`Music Sources`)} footer={<Text>{_(msg`Turn sources off to temporarily hide their music. Accounts and downloads are kept.`)}</Text>}>
          {servers.map(server => {
            const id = sourceId(server);
            return (
              <HStack key={id}>
                <Menu label={<Details title={server.username} subtitle={server.server} />}>
                  <Button label={_(msg`Reconnect`)} systemImage="arrow.clockwise" onPress={() => void reconnectAccount(server)} />
                  <Button label={_(msg`Sign In`)} systemImage="person.crop.circle" onPress={() => promptCredentials(server.server, server.username, server)} />
                  <Button label={_(msg`Change Server`)} systemImage="pencil" onPress={() => selectServer(server)} />
                  <Button label={_(msg`Disconnect`)} role="destructive" systemImage="xmark.circle" onPress={() => disconnectAccount(server)} />
                </Menu>
                <Spacer />
                <Toggle label={_(msg`Enable ${server.username} at ${server.server}`)} modifiers={[labelsHidden()]}
                  isOn={sourceEnabled(id)} onIsOnChange={enabled => changeSource(id, enabled)} />
              </HStack>
            );
          })}
          <Button label={_(msg`Add Navidrome Account`)} systemImage="plus.circle" onPress={() => selectServer()} />
          <HStack>
            <Menu label={<Details title="Apple Music" subtitle={appleDetail} />}>
              <Button label={appleEnabled ? _(msg`Reconnect`) : _(msg`Connect`)} systemImage="music.note" onPress={() => void authorizeApple()} />
              {appleStatus && <Button label={_(msg`Diagnostics`)} systemImage="info.circle" onPress={showAppleDiagnostics} />}
              {appleStatus?.state === 'permissionDenied' && <Button label={_(msg`Open Settings`)} systemImage="gear" onPress={() => void Linking.openSettings()} />}
              {appleEnabled && <Button label={_(msg`Disconnect`)} role="destructive" systemImage="xmark.circle" onPress={() => {
                void setAppleEnabled(false).catch(() => Alert.alert(_(msg`Could not save your settings. Try again.`)));
              }} />}
            </Menu>
            <Spacer />
            <Toggle label={_(msg`Enable Apple Music`)} modifiers={[labelsHidden()]}
              isOn={appleEnabled && sourceEnabled('apple')} onIsOnChange={enabled => {
                if (appleEnabled) changeSource('apple', enabled);
                else if (enabled) void authorizeApple();
              }} />
          </HStack>
        </Section>
        <Section title={_(msg`Playback Priority`)} footer={<Text>{_(msg`Downloaded music from enabled sources plays first. Drag sources into the order you prefer.`)}</Text>}>
          <HStack>
            <Text>{_(msg`Downloaded Music`)}</Text>
            <Spacer />
            <Text modifiers={[foregroundStyle('secondary')]}>{_(msg`Always first`)}</Text>
          </HStack>
          <List.ForEach data={playbackRows} keyExtractor={row => row.id} recycling={false}
            onMove={(indices, destination) => saveOrder(priority, indices, destination, setPriority)}>
            {({ item }) => <Details title={item.title} subtitle={item.subtitle} />}
          </List.ForEach>
        </Section>
        <Section title={_(msg`Metadata Priority`)} footer={<Text>{_(msg`Track tags take precedence. Drag sources into the order you prefer for filling in missing metadata.`)}</Text>}>
          <List.ForEach data={enrichment} keyExtractor={item => item} recycling={false}
            onMove={(indices, destination) => saveOrder(enrichment, indices, destination, setEnrichment)}>
            {({ item }) => <Text>{({ apple: 'Apple Music', musicbrainz: 'MusicBrainz', coverartarchive: 'Cover Art Archive', itunes: 'iTunes' })[item]}</Text>}
          </List.ForEach>
          <Button label={editing ? _(msg`Done`) : _(msg`Edit Priority`)} onPress={() => setEditing(value => !value)} />
        </Section>
        <Section title={_(msg`Storage`)} footer={<Text>{_(msg`The displayed cache size is an estimate. Clearing caches removes temporary music files, artwork and metadata. Your downloaded songs are kept.`)}</Text>}>
          <Button role="destructive" onPress={() => Alert.alert(_(msg`Clear Caches`), _(msg`Remove cached artwork and metadata?`), [
            { text: _(msg`Cancel`), style: 'cancel' },
            { text: _(msg`Clear Caches`), style: 'destructive', onPress: () => void clearCaches() },
          ])}>
            <HStack>
              <Text>{clearing ? _(msg`Clearing…`) : _(msg`Clear Caches`)}</Text>
              <Spacer />
              <Text modifiers={[foregroundStyle('secondary')]}>{cacheSize}</Text>
            </HStack>
          </Button>
        </Section>
      </List>
    </Host>
  );
}
