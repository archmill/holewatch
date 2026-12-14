/**
 * HoleWatch's own native module (Android only). Use it through
 * `src/services/phoneNetwork.ts`, which checks what it returns.
 */
import { requireOptionalNativeModule } from 'expo';

export interface HolewatchNativeModule {
  getNetworkInfo(): Promise<unknown>;
}

/** Null where the module isn't built in: iOS, web and Expo Go. */
export default requireOptionalNativeModule<HolewatchNativeModule>('HolewatchNative');
