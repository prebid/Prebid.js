import { logError, logInfo } from '../../src/utils.js';
import { SUPPORTED_TYPES, FIRST_PARTY_KEY } from '../intentIqConstants/intentIqConstants.js';
import { getStorageManager, type StorageManager } from '../../src/storageManager.js';
import { MODULE_TYPE_UID } from '../../src/activities/modules.js';

const MODULE_NAME = 'intentIqId';
const PCID_EXPIRY = 365;

export type AllowedStorageType = 'html5' | 'cookie';

interface FirstPartyData {
  isOptedOut?: boolean;
  pcid?: string;
  pcidDate?: number;
  pid?: string;
  abTestUuid?: string;
  terminationCause?: number;
  [key: string]: unknown;
}

export const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: MODULE_NAME });
const idModuleStorage = storage;

/**
 * First-party data key: `_iiq_fdata`, or `_iiq_fdata_p_<partnerId>` when siloEnabled.
 */
export function getFirstPartyKey(partner: number | string, siloEnabled?: boolean): string {
  return `${FIRST_PARTY_KEY}${siloEnabled ? '_p_' + partner : ''}`;
}

/**
 * Generate standard UUID string
 */
export function generateGUID(): string {
  let d = new Date().getTime();
  const guid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c: string) {
    const r = (d + Math.random() * 16) % 16 | 0;
    d = Math.floor(d / 16);
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
  return guid;
}

/**
 * Detects partner-data keys of the form `_iiq_fdata_<partnerId>`.
 * @param {string} key
 * @returns {boolean}
 */
export function isPartnerDataKey(key: string): boolean {
  if (typeof key !== 'string') return false;
  const parts = key.split('_fdata_');
  if (parts.length < 2) return false;
  const partnerId = parts[1];
  return !!partnerId && !Number.isNaN(Number(partnerId));
}

/**
 * Detects first-party keys: `_iiq_fdata`, or `_iiq_fdata_p_<partnerId>` when siloEnabled.
 * @param {string} key
 * @returns {boolean}
 */
export function isFirstPartyKey(key: string): boolean {
  if (key === FIRST_PARTY_KEY) return true;
  if (typeof key !== 'string' || !key.startsWith(`${FIRST_PARTY_KEY}_p_`)) return false;
  const partnerId = key.slice(`${FIRST_PARTY_KEY}_p_`.length);
  return !!partnerId && !Number.isNaN(Number(partnerId));
}

/**
 * Read data from local storage or cookie based on allowed storage types.
 * @param {string} key - The key to read data from.
 * @param {Array} allowedStorage - Array of allowed storage types ('html5' or 'cookie').
 * @param storage - Storage manager to use; defaults to the ID module's.
 * @return {string|null} - The retrieved data or null if an error occurs.
 */
export function readData(
  key: string,
  allowedStorage: AllowedStorageType[],
  storage: StorageManager = idModuleStorage
): string | null {
  try {
    if (storage.hasLocalStorage() && allowedStorage.includes('html5')) {
      return storage.getDataFromLocalStorage(key);
    }
    if (storage.cookiesAreEnabled() && allowedStorage.includes('cookie')) {
      return storage.getCookie(key);
    }
  } catch (error) {
    logError(`${MODULE_NAME}: Error reading data`, error);
  }
  return null;
}

/**
 * Store Intent IQ data in cookie, local storage or both of them
 * expiration date: 365 days
 * @param {string} key - The key under which the data will be stored.
 * @param {string} value - The value to be stored (e.g., IntentIQ ID).
 * @param {Array} allowedStorage - An array of allowed storage types: 'html5' for Local Storage and/or 'cookie' for Cookies.
 * @param {Object} firstPartyData - Contains user consent data; when isOptedOut is true only a stripped subset is persisted to device.
 * @param storage - Storage manager to use; defaults to the ID module's.
 */
export function storeData(
  key: string,
  value: string,
  allowedStorage: AllowedStorageType[],
  firstPartyData?: FirstPartyData,
  storage: StorageManager = idModuleStorage
): void {
  try {
    if (firstPartyData?.isOptedOut) {
      // Limit what reaches device storage when the user is opted out.
      // - FIRST_PARTY_KEY (incl. siloed _iiq_fdata_p_<partnerId>): drop identifiers (pcid, pcidDate, pid, abTestUuid). Keep gdprString/isOptedOut/sCal etc.
      // - Partner data (_iiq_fdata_<partnerId>): persist only terminationCause.
      // - Anything else: do not persist.
      if (isFirstPartyKey(key)) {
        const parsed =
          typeof value === 'string'
            ? tryParse<FirstPartyData>(value)
            : (value && typeof value === 'object'
                ? { ...(value as FirstPartyData) }
                : null);

        if (parsed) {
          delete parsed.pcid;
          delete parsed.pcidDate;
          delete parsed.pid;
          delete parsed.abTestUuid;
          value = JSON.stringify(parsed);
        }
      } else if (isPartnerDataKey(key)) {
        const parsed =
          typeof value === 'string'
            ? tryParse<FirstPartyData>(value)
            : (value && typeof value === 'object'
                ? (value as FirstPartyData)
                : null);

        value = JSON.stringify({
          terminationCause: parsed ? parsed.terminationCause : undefined
        });
      } else {
        return;
      }
    }

    logInfo(MODULE_NAME + ': storing data: key=' + key + ' value=' + value);

    if (value) {
      if (storage.hasLocalStorage() && allowedStorage.includes('html5')) {
        storage.setDataInLocalStorage(key, value);
      }

      if (storage.cookiesAreEnabled() && allowedStorage.includes('cookie')) {
        const expiresStr = new Date(
          Date.now() + (PCID_EXPIRY * (60 * 60 * 24 * 1000))
        ).toUTCString();

        storage.setCookie(key, value, expiresStr, 'LAX');
      }
    }
  } catch (error) {
    logError(error);
  }
}

/**
 * Remove Intent IQ data from cookie or local storage
 * @param key
 */
export function removeDataByKey(
  key: string,
  allowedStorage: AllowedStorageType[]
): void {
  try {
    if (storage.hasLocalStorage() && allowedStorage.includes('html5')) {
      storage.removeDataFromLocalStorage(key);
    }

    if (storage.cookiesAreEnabled() && allowedStorage.includes('cookie')) {
      const expiredDate = new Date(0).toUTCString();
      storage.setCookie(key, '', expiredDate, 'LAX');
    }
  } catch (error) {
    logError(error);
  }
}

/**
 * Determines the allowed storage types based on provided parameters.
 * If no valid storage types are provided, it defaults to 'html5'.
 *
 * @param {Array<string>} params - An array containing storage type preferences, e.g., ['html5', 'cookie'].
 * @return {Array<string>} - Returns an array with allowed storage types. Defaults to ['html5'] if no valid options are provided.
 */
export function defineStorageType(
  params?: string[]
): AllowedStorageType[] {
  if (!params || !Array.isArray(params)) return ['html5']; // use locale storage be default

  const filteredArr = params.filter(
    (item): item is AllowedStorageType => SUPPORTED_TYPES.includes(item)
  );

  return filteredArr.length ? filteredArr : ['html5'];
}

/**
 * Parse json if possible, else return null
 * @param data
 */
export function tryParse<T = unknown>(data: string): T | null {
  try {
    return JSON.parse(data) as T;
  } catch (err) {
    logError(err);
    return null;
  }
}
