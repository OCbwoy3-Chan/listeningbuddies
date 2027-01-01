import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { Alert } from 'react-native';

import { useTheme } from '@/alf';
import { useAccount } from '@/auth/account-provider';

export const unstable_settings = { initialRouteName: 'index' };

export default function AccountLayout() {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const { error } = useAccount();

  useEffect(() => {
    if (!error) return;
    const message = error === 'restore' ? _(msg`Could not restore your saved session. Try again.`)
      : error === 'signIn' ? _(msg`Could not sign in. Check your handle and try again.`)
      : error === 'authorize' ? _(msg`Could not authorize access. Check that your PDS supports the requested permissions and try again.`)
      : error === 'settings' ? _(msg`Could not save your settings. Try again.`)
      : _(msg`Could not sign out. Try again.`);
    Alert.alert(_(msg`Account`), message);
  }, [error, _]);

  return (
    <Stack screenOptions={{
      contentStyle: { backgroundColor: palette.groupedBackground },
      headerStyle: { backgroundColor: palette.groupedBackground },
      headerTintColor: palette.text,
      headerShadowVisible: false,
      headerBackButtonDisplayMode: 'minimal',
    }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: 'Account' }} />
      <Stack.Screen name="music-sources" options={{ title: _(msg`Music Sources`) }} />
      <Stack.Screen name="at-protocol" options={{ title: _(msg`AT Protocol`) }} />
      <Stack.Screen name="app-view" options={{ title: _(msg`AppView`) }} />
      <Stack.Screen name="scrobble-metadata" options={{ title: _(msg`Scrobble Metadata`) }} />
    </Stack>
  );
}
