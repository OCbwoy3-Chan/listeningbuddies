import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { useIsFocused } from 'expo-router';
import type { PropsWithChildren } from 'react';
import { Platform, type ViewProps } from 'react-native';
import { atoms as a } from '@/alf';

const NativeTabScroll = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26
  && requireOptionalNativeModule<{ supportsScrollView?: boolean }>('TabScroll')?.supportsScrollView
  ? requireNativeView<ViewProps & { focused: boolean }>('TabScroll')
  : null;

export function TabScroll({ children }: PropsWithChildren) {
  const focused = useIsFocused();
  if (!NativeTabScroll) return <>{children}</>;
  return (
    <NativeTabScroll focused={focused} style={a.flex_1} collapsable={false}>
      {children}
    </NativeTabScroll>
  );
}
