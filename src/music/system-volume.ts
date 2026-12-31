import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { Platform, type NativeSyntheticEvent, type ViewProps } from 'react-native';

type SystemVolumeProps = ViewProps & { label: string; accentColor: string; onVolumeActivity?: (event: NativeSyntheticEvent<{ phase: string }>) => void };

export const systemVolumeAvailable = (Platform.OS === 'ios' || Platform.OS === 'android')
  && !!requireOptionalNativeModule('SystemVolume');

export const SystemVolumeSlider = systemVolumeAvailable
  ? requireNativeView<SystemVolumeProps>('SystemVolume', 'SystemVolumeView')
  : null;
