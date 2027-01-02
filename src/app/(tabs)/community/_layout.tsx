import { Stack } from 'expo-router';
import { useTheme } from '@/alf';

export const unstable_settings = { initialRouteName: 'index' };

export default function CommunityLayout() {
  const { palette } = useTheme();
  return (
    <Stack screenOptions={{ contentStyle: { backgroundColor: palette.background }, headerTintColor: palette.text, headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal', title: '' }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: 'Community' }} />
      <Stack.Screen name="profile" options={{ title: '', headerBackButtonDisplayMode: 'minimal' }} />
      <Stack.Screen name="song" options={{ title: '', headerBackButtonDisplayMode: 'minimal' }} />
      <Stack.Screen name="artist" options={{ title: '', headerBackButtonDisplayMode: 'minimal' }} />
      <Stack.Screen name="album" options={{ title: '', headerBackButtonDisplayMode: 'minimal' }} />
    </Stack>
  );
}
