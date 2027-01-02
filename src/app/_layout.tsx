import { I18nProvider } from '@lingui/react';
import { Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Text } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useReducedMotion } from 'react-native-reanimated';

import { useTheme } from '@/alf';
import { AccountProvider } from '@/auth/account-provider';
import { AccountProfileCache } from '@/auth/profile';
import { i18n, useSystemLanguage } from '@/i18n';
import { ConnectionProvider } from '@/music/connection-provider';
import { DownloadsProvider } from '@/music/downloads-provider';
import { LibraryPinsProvider } from '@/music/library-pins';
import { PlayerProvider } from '@/music/player-provider';
import { useRegisterNavigation } from '@/navigation/routes';
import { QueryProvider } from '@/query/provider';

export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  useRegisterNavigation();
  useSystemLanguage();
  const theme = useTheme();
  const reducedMotion = useReducedMotion();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <I18nProvider i18n={i18n} defaultComponent={Text}>
        <QueryProvider>
          <ThemeProvider value={theme.navigation}>
            <StatusBar style="auto" />
            <AccountProvider>
              <AccountProfileCache />
              <ConnectionProvider>
                <DownloadsProvider>
                  <PlayerProvider>
                    <LibraryPinsProvider>
                    <Stack screenOptions={{ headerShown: false, headerBackButtonDisplayMode: 'minimal' }}>
                      <Stack.Screen name="(tabs)" />
                      <Stack.Screen name="account" options={{ presentation: 'modal' }} />
                      <Stack.Screen name="player" options={{ presentation: 'transparentModal', animation: reducedMotion ? 'fade' : 'slide_from_bottom', gestureEnabled: false, contentStyle: { backgroundColor: 'transparent' } }} />
                    </Stack>
                  </LibraryPinsProvider>
                  </PlayerProvider>
                </DownloadsProvider>
              </ConnectionProvider>
            </AccountProvider>
          </ThemeProvider>
        </QueryProvider>
      </I18nProvider>
    </GestureHandlerRootView>
  );
}


