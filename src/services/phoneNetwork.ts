import native from '../../modules/holewatch-native';
import { readPhoneNetworkFrom, type PhoneNetworkResult } from '../utils/phoneNetwork';

/** The phone's DNS servers, Private DNS setting and own addresses. */
export function readPhoneNetwork(): Promise<PhoneNetworkResult> {
  return readPhoneNetworkFrom(native);
}
