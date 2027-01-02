import { Stack } from 'expo-router';
import { Platform } from 'react-native';
import { useTheme } from '@/alf';

export const unstable_settings = { initialRouteName: 'index' };

export default function LibraryLayout() {
  const { palette } = useTheme();
  return (
    <Stack screenOptions={{ contentStyle: { backgroundColor: palette.background }, headerTintColor: palette.text, headerBackButtonDisplayMode: 'minimal', title: '' }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: 'Library' }} />
      <Stack.Screen name="collection" options={{
        headerShown: true,
        headerTransparent: Platform.OS === 'ios',
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        headerTitle: '',
      }} />
    </Stack>
  );
}
