import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Alert, Platform, PlatformColor, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { atoms as a, useTheme } from '@/alf';
import appIcon from '@/assets/images/icon.png';
import { useAccount } from '@/auth/account-provider';
import { useAccountProfile } from '@/auth/profile';
import { AccountAvatar } from '@/components/account-avatar';
import { AccountRow } from '@/components/account-row';
import { ListenAlongSettings } from '@/components/listen-along-settings';
import { NavidromeSettings } from '@/components/navidrome-settings';
import { AppText, GlassIconButton } from '@/components/ui';
import { profileHref } from '@/navigation/routes';
import { Trans } from '@lingui/react/macro';

export default function AccountScreen() {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { did, session, status, signIn, signOut, restore } = useAccount();
  const { data: profile } = useAccountProfile();
  const [handle, setHandle] = useState('');
  const [showSignIn, setShowSignIn] = useState(false);
  const busy = status !== 'idle';
  const title = profile?.displayName || profile?.handle || (did ? _(msg`Account`) : _(msg`Not logged in`));
  const subtitle = profile?.handle ? `@${profile.handle}` : did ?? '';

  function close() {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/(home)');
  }

  function openAccount() {
    if (busy) return;
    if (did) {
      if (!session) {
        void restore();
        return;
      }
      router.dismissTo(profileHref(session.did), { withAnchor: true });
      return;
    }

    if (Platform.OS !== 'ios') {
      setShowSignIn(true);
      return;
    }

    Alert.prompt(
      _(msg`Sign in with AT Protocol`),
      _(msg`Enter your handle, for example kris.kralsei.stream.`),
      [
        { text: _(msg`Cancel`), style: 'cancel' },
        {
          text: _(msg`Sign In`),
          style: 'default',
          onPress: (value) => {
            const handle = (value ?? '').trim().replace(/^@+/, '').trim();
            if (handle) void signIn(handle);
          },
        },
      ],
      'plain-text',
      '',
      'url',
    );
  }

  return (
    <>
      <SafeAreaView style={[styles.screen, { backgroundColor: palette.groupedBackground }]}>
        <View style={styles.header}>
          <View style={styles.headerTitle}>
            <Image source={appIcon} style={styles.appIcon} contentFit="cover" />
            <AppText accessibilityRole="header" variant="headline" style={styles.title}>
              <Trans>
                Listening Buddies
              </Trans>
            </AppText>
          </View>
          <GlassIconButton accessibilityLabel={_(msg`Close account`)} onPress={close}>
            <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={18} weight="semibold" tintColor={palette.text} />
          </GlassIconButton>
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <AccountRow icon={<AccountAvatar size={56} />} title={title} subtitle={subtitle} busy={busy} onPress={openAccount} />
          <AppText variant="caption" style={[styles.footer, styles.mutedText]}>
            <Trans>
              Connect your ATProto account to browse community listening activity.
            </Trans>
          </AppText>
          {!did && showSignIn && (
            <View style={[styles.card, styles.section, { backgroundColor: palette.surface }]}>
              <View style={styles.field}>
                <AppText variant="subheadline">{_(msg`ATProto handle`)}</AppText>
                <TextInput
                  accessibilityLabel={_(msg`ATProto handle`)}
                  value={handle}
                  onChangeText={setHandle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  editable={!busy}
                  returnKeyType="go"
                  onSubmitEditing={() => void signIn(handle)}
                  style={[styles.input, { color: palette.text, backgroundColor: palette.groupedBackground }]}
                />
              </View>
              <Pressable accessibilityRole="button" disabled={busy || !handle.trim()} onPress={() => void signIn(handle)} style={styles.settingRow}>
                <AppText variant="body" tone="accent">{_(msg`Sign In`)}</AppText>
              </Pressable>
            </View>
          )}

          {session && (
            <View style={styles.section}>
              <AccountRow
                icon={<SymbolView name={{ ios: 'person.crop.circle.badge.checkmark', android: 'account_circle', web: 'account_circle' }} size={28} tintColor={palette.accent} />}
                title={_(msg`AT Protocol`)}
                subtitle={_(msg`AppView, scrobbling and permissions`)}
                onPress={() => router.push('/account/at-protocol')}
              />
            </View>
          )}
          {did && (
            <View style={[styles.card, styles.signOutCard, { backgroundColor: palette.surface }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => void signOut()}
                style={({ pressed }) => [styles.signOutRow, pressed && styles.pressed]}
              >
                <AppText variant="body" style={{ color: PlatformColor('systemRed') }}>{_(msg`Sign Out`)}</AppText>
              </Pressable>
            </View>
          )}
          {Platform.OS === 'ios' ? (
            <View style={a.mt_xl}>
              <AccountRow
                icon={<SymbolView name={{ ios: 'music.note.list' }} size={28} tintColor={palette.accent} />}
                title={_(msg`Music Sources`)}
                subtitle={_(msg`Navidrome, Apple Music and playback priority`)}
                onPress={() => router.push('/account/music-sources')}
              />
            </View>
          ) : <NavidromeSettings />}
          <ListenAlongSettings />
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14 },
  headerTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  appIcon: { width: 28, height: 28, borderRadius: 14 },
  title: { flexShrink: 1, fontSize: 20, lineHeight: 25, fontWeight: '700' },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', shadowColor: '#000000', shadowOpacity: 0.1, shadowRadius: 5, shadowOffset: { width: 0, height: 2 } },
  content: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 24 },
  card: { borderRadius: 24, overflow: 'hidden' },
  mutedText: { color: PlatformColor('secondaryLabel') },
  footer: { paddingHorizontal: 16, paddingTop: 8, lineHeight: 17 },
  signOutCard: { marginTop: 24 },
  signOutRow: { paddingHorizontal: 16, paddingVertical: 16, minHeight: 50, justifyContent: 'center' },
  pressed: { opacity: 0.55 },
  section: { marginTop: 24 },
  settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, minHeight: 52, gap: 12 },
  field: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  input: { paddingHorizontal: 12, paddingVertical: 12, fontSize: 15, minHeight: 44, borderRadius: 10 },
});
