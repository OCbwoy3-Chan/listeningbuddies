import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { View } from 'react-native';

import { atoms as a, useTheme } from '@/alf';
import { useAccountProfile } from '@/auth/profile';

export function AccountAvatar({ size = 40, transparent = false }: { size?: number; transparent?: boolean }) {
  const { palette } = useTheme();
  const { data: profile } = useAccountProfile();
  const [failedAvatar, setFailedAvatar] = useState<string>();
  const avatar = typeof profile?.avatar === 'string' && profile.avatar.startsWith('https://')
    ? profile.avatar : undefined;

  return (
    <View
      style={[a.items_center, a.justify_center, { width: size, height: size, borderRadius: size / 2, backgroundColor: transparent ? 'transparent' : palette.selected, overflow: 'hidden' }]}
      accessibilityElementsHidden
    >
      <SymbolView name={{ ios: 'person.fill', android: 'person', web: 'person' }} size={transparent ? 21 : size * 0.48} tintColor={transparent ? palette.text : palette.accent} />
      {avatar && avatar !== failedAvatar && (
        <Image source={{ uri: avatar }} contentFit="cover" cachePolicy="memory-disk" recyclingKey={avatar} onError={() => setFailedAvatar(avatar)} style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2 }} />
      )}
    </View>
  );
}
