import { Stack } from 'expo-router';
import { useTheme } from '@/alf';

export const unstable_settings = { initialRouteName: 'index' };

export default function FriendsLayout() {
  const { palette } = useTheme();
  return <Stack screenOptions={{ contentStyle: { backgroundColor: palette.background }, headerTintColor: palette.text, headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal', title: '' }}>
    <Stack.Screen name="index" options={{ headerShown: false }} />
  </Stack>;
}
