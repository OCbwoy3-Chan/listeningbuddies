import { createMMKV, type MMKV } from 'react-native-mmkv';
import { setNativeMode } from './listen-along-activity';

let settings: MMKV | undefined;
const storage = () => settings ??= createMMKV({ id: 'listeningbuddies.listen-along' });
const enhancedKey = 'enhanced';

export function getEnhanced(): boolean {
  try {
    return storage().getBoolean(enhancedKey) ?? true;
  } catch {
    // A storage read failure cannot prove that the user opted in.
    return false;
  }
}

export async function setEnhanced(enhanced: boolean) {
  storage().set(enhancedKey, enhanced);
  await setNativeMode(enhanced);
}
