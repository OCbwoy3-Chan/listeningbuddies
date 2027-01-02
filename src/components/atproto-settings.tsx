import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { router, type Href } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState, type PropsWithChildren } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';

import { accountHref } from '@/navigation/routes';
import { useTheme } from '@/alf';
import { useAccount } from '@/auth/account-provider';
import { DEFAULT_ACCOUNT_SETTINGS } from '@/auth/settings';
import { AppButton, AppText } from '@/components/ui';

function SettingsPage({ children }: PropsWithChildren) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { session } = useAccount();

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.groupedBackground }}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
    >
      {session ? children : (
        <View style={styles.empty}>
          <AppText tone="secondary">{_(msg`Sign in to configure your AT Protocol account.`)}</AppText>
          <AppButton label={_(msg`Account`)} onPress={() => router.dismissTo(accountHref)} />
        </View>
      )}
    </ScrollView>
  );
}

function Section({ title, footer, children }: PropsWithChildren<{ title?: string; footer?: string }>) {
  const { palette } = useTheme();
  return (
    <View style={styles.section}>
      {!!title && <AppText accessibilityRole="header" variant="subheadline" tone="secondary" style={styles.sectionLabel}>{title}</AppText>}
      <View style={[styles.group, { backgroundColor: palette.surface }]}>{children}</View>
      {!!footer && <AppText variant="caption" tone="secondary" style={styles.sectionLabel}>{footer}</AppText>}
    </View>
  );
}

function Divider() {
  const { palette } = useTheme();
  return <View style={[styles.divider, { backgroundColor: palette.separator }]} />;
}

function SettingLink({ title, detail, href }: { title: string; detail?: string; href: Href }) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(href)}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
    >
      <View style={styles.fill}>
        <AppText>{title}</AppText>
        {!!detail && <AppText variant="caption" tone="secondary" numberOfLines={1}>{detail}</AppText>}
      </View>
      <SymbolView name={{ ios: 'chevron.forward', android: 'chevron_right', web: 'chevron_right' }} tintColor={palette.textSecondary} size={15} weight="semibold" />
    </Pressable>
  );
}

function ToggleRow({ label, value, disabled, onChange }: { label: string; value: boolean; disabled: boolean; onChange: (value: boolean) => void }) {
  const { palette } = useTheme();
  return (
    <View style={styles.row}>
      <AppText style={styles.fill}>{label}</AppText>
      <Switch accessibilityLabel={label} value={value} disabled={disabled} onValueChange={onChange} trackColor={{ true: palette.accent }} />
    </View>
  );
}

function PermissionRow({ label, granted, grantedLabel }: { label: string; granted: boolean; grantedLabel?: string }) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  return (
    <View style={styles.row}>
      <AppText style={styles.fill}>{label}</AppText>
      <AppText variant="subheadline" tone={granted ? 'accent' : 'secondary'}>{granted ? grantedLabel ?? _(msg`Authorized`) : _(msg`Not authorized`)}</AppText>
      {granted && <SymbolView name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} tintColor={palette.accent} size={20} />}
    </View>
  );
}

export function ATProtocolSettings() {
  const { _ } = useLingui();
  const { tealAppViewUrl, status, profileAuthorized, scrobbleAuthorized, statusAuthorized, authorizePermissions,
    scrobblingRequested, setScrobblingEnabled, pendingScrobbles, scrobbleSyncError, statusSyncError, retryListeningSync } = useAccount();
  const busy = status !== 'idle';

  function changeScrobbling(enabled: boolean) {
    if (!enabled) {
      void setScrobblingEnabled(false);
      return;
    }
    Alert.alert(_(msg`Share your listens?`), _(msg`Your current track, qualifying listens and the account you listen along with are published publicly on your ATProto account. Turning scrobbling off clears pending listens and your listening status.`), [
      { text: _(msg`Cancel`), style: 'cancel' },
      { text: _(msg`Enable`), onPress: () => void setScrobblingEnabled(true) },
    ]);
  }

  return (
    <SettingsPage>
      <Section
        title={_(msg`Listening Activity`)}
        footer={scrobblingRequested && !scrobbleAuthorized
          ? _(msg`Scrobbling is paused until you authorize scrobble creation below.`)
          : scrobblingRequested && !statusAuthorized
            ? _(msg`Allow listening status access below to share the track currently playing.`)
          : _(msg`A track is shared when you listen to half of it or four minutes, whichever comes first.`)}
      >
        <ToggleRow label={_(msg`Scrobble to teal.fm`)} value={scrobblingRequested} disabled={busy} onChange={changeScrobbling} />
        <Divider />
        <SettingLink title={_(msg`Scrobble Metadata`)} href={'/account/scrobble-metadata'} />
        {scrobblingRequested && (pendingScrobbles > 0 || scrobbleSyncError || statusSyncError) && <>
          <Divider />
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <AppText>{_(msg`Pending listens: ${pendingScrobbles}`)}</AppText>
              {!!scrobbleSyncError && <AppText variant="caption" tone="secondary">{_(msg`Scrobble sync error: ${scrobbleSyncError}`)}</AppText>}
              {!!statusSyncError && <AppText variant="caption" tone="secondary">{_(msg`Status sync error: ${statusSyncError}`)}</AppText>}
            </View>
            <AppButton label={_(msg`Retry`)} disabled={busy} onPress={retryListeningSync} />
          </View>
        </>}
      </Section>
      <Section title={_(msg`Services`)}>
        <SettingLink title={_(msg`AppView`)} detail={tealAppViewUrl} href={'/account/app-view'} />
      </Section>
      <Section title={_(msg`Account permissions`)} footer={_(msg`Listening permissions let the app publish qualifying listens and your current track when you enable scrobbling.`)}>
        <PermissionRow label={_(msg`Bluesky profiles`)} granted={profileAuthorized} />
        <Divider />
        <PermissionRow label={_(msg`Create scrobbles`)} granted={scrobbleAuthorized} />
        <Divider />
        <PermissionRow label={_(msg`Share listening status`)} granted={statusAuthorized} />
        <Divider />
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void authorizePermissions()} style={[styles.row, busy && styles.disabled]}>
          <AppText tone="accent">
            {profileAuthorized && scrobbleAuthorized && statusAuthorized ? _(msg`Review permissions`) : _(msg`Authorize permissions`)}
          </AppText>
        </Pressable>
      </Section>
    </SettingsPage>
  );
}

export function AppViewSettings() {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { did, status, tealAppViewUrl, bskyProxy, setAppViews } = useAccount();
  const [draft, setDraft] = useState<{ did: string | null; appView: string; proxy: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const appView = draft && draft.did === did ? draft.appView : tealAppViewUrl;
  const proxy = draft && draft.did === did ? draft.proxy : bskyProxy;
  const busy = saving || status !== 'idle';
  const unchanged = appView === tealAppViewUrl && proxy === bskyProxy;

  async function saveViews(url = appView, service = proxy) {
    setSaving(true);
    try {
      await setAppViews(url, service);
      setDraft(null);
    } catch {
      Alert.alert(_(msg`AppViews`), _(msg`Enter a valid server URL and a Bluesky service DID with its service fragment.`));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsPage>
      <Section title={_(msg`teal.fm`)} footer={_(msg`The app uses this AppView for charts, listening history and music statistics.`)}>
        <View style={styles.field}>
          <AppText variant="subheadline">{_(msg`teal.fm AppView URL`)}</AppText>
          <TextInput
            accessibilityLabel={_(msg`teal.fm AppView URL`)}
            value={appView}
            onChangeText={value => setDraft({ did, appView: value, proxy })}
            placeholder={DEFAULT_ACCOUNT_SETTINGS.tealAppViewUrl}
            placeholderTextColor={palette.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            editable={!busy}
            style={[styles.input, { color: palette.text, backgroundColor: palette.groupedBackground }]}
          />
        </View>
      </Section>
      <Section title={_(msg`Bluesky`)} footer={_(msg`Profile requests use this service proxy through your PDS.`)}>
        <View style={styles.field}>
          <AppText variant="subheadline">{_(msg`Bluesky service proxy`)}</AppText>
          <TextInput
            accessibilityLabel={_(msg`Bluesky service proxy`)}
            value={proxy}
            onChangeText={value => setDraft({ did, appView, proxy: value })}
            placeholder={DEFAULT_ACCOUNT_SETTINGS.bskyProxy}
            placeholderTextColor={palette.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            style={[styles.input, { color: palette.text, backgroundColor: palette.groupedBackground }]}
          />
        </View>
      </Section>
      <AppButton fullWidth label={_(msg`Save`)} disabled={busy || unchanged} onPress={() => void saveViews()} />
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void saveViews(DEFAULT_ACCOUNT_SETTINGS.tealAppViewUrl, DEFAULT_ACCOUNT_SETTINGS.bskyProxy)} style={[styles.centerAction, busy && styles.disabled]}>
        <AppText tone="accent">{_(msg`Restore defaults`)}</AppText>
      </Pressable>
    </SettingsPage>
  );
}

export function ScrobbleMetadataSettings() {
  const { _ } = useLingui();
  const { status, scrobbleMetadata, setScrobbleMetadata } = useAccount();
  const [saving, setSaving] = useState(false);
  const busy = status !== 'idle' || saving;

  async function save(metadata: typeof scrobbleMetadata) {
    setSaving(true);
    try {
      await setScrobbleMetadata(metadata);
    } catch {
      Alert.alert(_(msg`Scrobble Metadata`), _(msg`Could not save your settings. Try again.`));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsPage>
      <Section title={_(msg`Included with every listen`)} footer={_(msg`Track name, artist and listening time identify your listen. MusicBrainz IDs and ISRC are included when verified.`)}>
        <PermissionRow label={_(msg`Track name and artist`)} granted grantedLabel={_(msg`Included`)} />
        <Divider />
        <PermissionRow label={_(msg`Listening time`)} granted grantedLabel={_(msg`Included`)} />
      </Section>
      <Section title={_(msg`Optional metadata`)} footer={_(msg`Choose which additional fields are included in new scrobbles. Listens already queued keep their original metadata.`)}>
        <ToggleRow label={_(msg`Album name`)} value={scrobbleMetadata.album} disabled={busy} onChange={album => void save({ ...scrobbleMetadata, album })} />
        <Divider />
        <ToggleRow label={_(msg`Track duration`)} value={scrobbleMetadata.duration} disabled={busy} onChange={duration => void save({ ...scrobbleMetadata, duration })} />
      </Section>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void save({ album: true, duration: true })} style={[styles.centerAction, busy && styles.disabled]}>
        <AppText tone="accent">{_(msg`Restore defaults`)}</AppText>
      </Pressable>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 24 },
  section: { gap: 8 },
  sectionLabel: { paddingHorizontal: 16 },
  group: { borderRadius: 20, overflow: 'hidden' },
  row: { paddingHorizontal: 16, paddingVertical: 12, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 },
  fill: { flex: 1, minWidth: 0 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  field: { padding: 16, gap: 8 },
  input: { paddingHorizontal: 12, paddingVertical: 12, fontSize: 15, minHeight: 44, borderRadius: 10 },
  centerAction: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  disabled: { opacity: 0.5 },
  empty: { gap: 16 },
});
