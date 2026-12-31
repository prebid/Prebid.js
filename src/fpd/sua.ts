import { isEmptyStr, isStr, isEmpty } from '../utils.js';
import { PbPromise } from '../utils/promise.js';
import type { UserAgent, BrandVersion } from 'iab-openrtb/v26';

export interface UADataBrandVersion {
  brand: string;
  version: string;
}

export interface UADataValues {
  brands?: UADataBrandVersion[];
  mobile?: boolean;
  platform?: string;
  architecture?: string;
  bitness?: string;
  model?: string;
  platformVersion?: string;
  fullVersionList?: UADataBrandVersion[];
}

export interface NavigatorUAData extends UADataValues {
  getHighEntropyValues(hints: string[]): Promise<UADataValues>;
}

export const SUA_SOURCE_UNKNOWN = 0;
export const SUA_SOURCE_LOW_ENTROPY = 1;
export const SUA_SOURCE_HIGH_ENTROPY = 2;
export const SUA_SOURCE_UA_HEADER = 3;

// "high entropy" (i.e. privacy-sensitive) fields that can be requested from the navigator.
export const HIGH_ENTROPY_HINTS = [
  'architecture',
  'bitness',
  'model',
  'platformVersion',
  'fullVersionList'
];

export const LOW_ENTROPY_HINTS = [
  'brands',
  'mobile',
  'platform'
];

/**
 * Returns low entropy UA client hints encoded as an ortb2.6 device.sua object; or null if no UA client hints are available.
 */
export const getLowEntropySUA = lowEntropySUAAccessor();

/**
 * Returns a promise to the raw result of `navigator.userAgentData.getHighEntropyValues(hints)`, or null if not available.
 *
 * @param {Array[String]} hints hints to request, defaults to all (HIGH_ENTROPY_HINTS).
 */
export const getHighEntropyValues = highEntropyValuesAccessor();

/**
 * Returns a promise to high entropy UA client hints encoded as an ortb2.6 device.sua object, or null if no UA client hints are available.
 *
 * Note that the return value is a promise because the underlying browser API returns a promise; this
 * seems to plan for additional controls (such as alerts / permission request prompts to the user); it's unclear
 * at the moment if this means that asking for more hints would result in slower / more expensive calls.
 *
 * @param {Array[String]} hints hints to request, defaults to all (HIGH_ENTROPY_HINTS).
 */
export const getHighEntropySUA = suaFromValuesAccessor(getHighEntropyValues);

export function lowEntropySUAAccessor(uaData: UADataValues | undefined = window.navigator?.userAgentData): () => UserAgent | null {
  const sua = (uaData && LOW_ENTROPY_HINTS.some(h => typeof uaData[h] !== 'undefined')) ? Object.freeze(uaDataToSUA(SUA_SOURCE_LOW_ENTROPY, uaData)) : null;
  return function () {
    return sua;
  };
}

function cacheByHints<R>(fn: (hints: string[]) => R): (hints?: string[]) => R {
  const cache: Record<string, R> = {};
  const keys = new WeakMap<string[], string>();
  return function (hints = HIGH_ENTROPY_HINTS) {
    if (!keys.has(hints)) {
      const sorted = Array.from(hints);
      sorted.sort();
      keys.set(hints, sorted.join('|'));
    }
    const key = keys.get(hints);
    if (!cache.hasOwnProperty(key)) {
      cache[key] = fn(hints);
    }
    return cache[key];
  };
}

export function highEntropyValuesAccessor(uaData: Pick<NavigatorUAData, 'getHighEntropyValues'> | undefined = window.navigator?.userAgentData): (hints?: string[]) => Promise<Readonly<UADataValues> | null> {
  return cacheByHints(hints => {
    try {
      return uaData.getHighEntropyValues(hints)
        .then(result => isEmpty(result) ? null : Object.freeze(result))
        .catch(() => null);
    } catch (e) {
      return PbPromise.resolve(null);
    }
  });
}

function suaFromValuesAccessor(getValues: (hints: string[]) => Promise<UADataValues | null>) {
  return cacheByHints(hints => getValues(hints).then(values => values == null ? null : Object.freeze(uaDataToSUA(SUA_SOURCE_HIGH_ENTROPY, values))));
}

export function highEntropySUAAccessor(uaData?: Pick<NavigatorUAData, 'getHighEntropyValues'>) {
  return suaFromValuesAccessor(highEntropyValuesAccessor(uaData));
}

/**
 * Convert a User Agent client hints object to an ORTB 2.6 device.sua fragment
 * https://iabtechlab.com/wp-content/uploads/2022/04/OpenRTB-2-6_FINAL.pdf
 *
 * @param source source of the UAData object (0 to 3)
 * @param uaData https://developer.mozilla.org/en-US/docs/Web/API/NavigatorUAData/
 * @return {{}}
 */
export function uaDataToSUA(source: UserAgent['source'], uaData: UADataValues): UserAgent {
  function toBrandVersion(brand: string, version?: string): BrandVersion {
    const bv: BrandVersion = { brand };
    if (isStr(version) && !isEmptyStr(version)) {
      bv.version = version.split('.');
    }
    return bv;
  }

  const sua: UserAgent = { source };
  if (uaData.platform) {
    sua.platform = toBrandVersion(uaData.platform, uaData.platformVersion);
  }
  if (uaData.fullVersionList || uaData.brands) {
    sua.browsers = (uaData.fullVersionList || uaData.brands).map(({ brand, version }) => toBrandVersion(brand, version));
  }
  if (typeof uaData['mobile'] !== 'undefined') {
    sua.mobile = uaData.mobile ? 1 : 0;
  }
  ['model', 'bitness', 'architecture'].forEach(prop => {
    const value = uaData[prop];
    if (isStr(value)) {
      sua[prop] = value;
    }
  });
  return sua;
}
