import { Stack } from 'expo-router';
import { useTheme } from '@/alf';

export const unstable_settings = { initialRouteName: 'index' };

export default function HomeLayout() {
  const { palette } = useTheme();
  return <Stack screenOptions={{ contentStyle: { backgroundColor: palette.background }, headerTintColor: palette.text, headerBackButtonDisplayMode: 'minimal', title: '' }}>
    <Stack.Screen name="index" options={{ headerShown: false }} />
    <Stack.Screen name="recent" options={{ title: 'Recently Played' }} />
    <Stack.Screen name="mix" options={{ title: 'Made for You' }} />
    <Stack.Screen name="collection" options={{ title: '', headerShadowVisible: false }} />
  </Stack>;
}
