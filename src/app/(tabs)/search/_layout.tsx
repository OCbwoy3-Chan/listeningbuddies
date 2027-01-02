import { Stack } from 'expo-router';
import { useTheme } from '@/alf';
import { Platform } from 'react-native';

export const unstable_settings = { initialRouteName: 'index' };

export default function SearchLayout() {
  const { palette } = useTheme();
  return <Stack screenOptions={{ contentStyle: { backgroundColor: palette.background }, headerTintColor: palette.text, headerBackButtonDisplayMode: 'minimal', title: '' }}>
    <Stack.Screen name="index" options={{ headerShown: false, title: 'Search' }} />
    <Stack.Screen name="collection" options={{ headerShown: true, headerTransparent: Platform.OS === 'ios', headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal', headerTitle: '' }} />
    <Stack.Screen name="browse" options={{ headerShown: true }} />
  </Stack>;
}
