import { parseUntrustedJSON } from '../../src/utils/untrustedJson.js';

export function parseNativeAdm(adm: string): any {
  try {
    return parseUntrustedJSON(adm);
  } catch (e) {
    return parseUntrustedJSON(adm.replace(/\\/g, ''));
  }
}
