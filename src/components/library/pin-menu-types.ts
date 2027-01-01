import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type { PinItem } from '@/music/library-pins';
export type PinMenuProps = { item: PinItem; pinned?: boolean; children: (artwork: (node: ReactNode) => ReactNode) => ReactNode; onPress?: () => void; disabled?: boolean; style?: StyleProp<ViewStyle>; search?: boolean };

