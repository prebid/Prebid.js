/**
 * This module adds IntentIqId to the User ID module
 * The {@link module:modules/userId} module is required
 * @module modules/intentIqIdSystem
 * @requires module:modules/userId
 */

import { isNumber, isPlainObject, isStr, logError, logWarn, politeTriggerPixel } from '../src/utils.js';
import { ajax } from '../src/ajax.js';
import { submodule } from '../src/hook.js';
import { getGlobal } from '../src/prebidGlobal.js';
import { isActivityAllowed } from '../src/activities/rules.js';
import { activityParams } from '../src/activities/activityParams.js';
import { ACTIVITY_TRANSMIT_EIDS } from '../src/activities/activities.js';
import { MODULE_TYPE_UID } from '../src/activities/modules.js';
import { detectBrowser } from '../libraries/intentIqUtils/detectBrowserUtils.ts';
import { appendSPData } from '../libraries/intentIqUtils/urlUtils.ts';
import { getHighEntropyValues } from '../src/fpd/sua.js';
import { appendVrrefAndFui } from '../libraries/intentIqUtils/getRefferer.ts';
import { getCmpData, areCmpValuesEqual, isValidValue } from '../libraries/intentIqUtils/getCmpData.ts';
import {
  AllowedStorageType,
  defineStorageType,
  readData,
  removeDataByKey,
  storeData,
  tryParse
} from '../libraries/intentIqUtils/storageUtils.ts';
import {
  CLIENT_HINTS_KEY,
  FIRST_PARTY_KEY,
  GVLID,
  VERSION, INVALID_ID, SYNC_REFRESH_MILL, META_DATA_CONSTANT, PREBID,
  HOURS_72, CH_KEYS, DEFAULT_PERCENTAGE, WITH_IIQ, PARTNER_CLIENT_ID_TYPE
} from '../libraries/intentIqConstants/intentIqConstants.ts';
import { SYNC_KEY } from '../libraries/intentIqUtils/getSyncKey.ts';
import { getIiqServerAddress, iiqPixelServerAddress } from '../libraries/intentIqUtils/intentIqConfig.ts';
import { handleAdditionalParams } from '../libraries/intentIqUtils/handleAdditionalParams.ts';
import { decryptData, encryptData } from '../libraries/intentIqUtils/cryptionUtils.ts';
import { defineABTestingGroup, IntentIqABConfigSource } from '../libraries/intentIqUtils/defineABTestingGroupUtils.ts';
import { setKeyValueOn } from '../libraries/gptUtils/gptUtils.js';
// the augmentation below only applies where the spec is part of the program; naming a type from it
// in this module's public interface puts it there for anyone who imports this module
import type { UserIdConfig } from './userId/spec.ts';

export type IntentIqIdSystemModuleName = 'intentIqId';

export type IntentIqPartnerClientIdType = typeof PARTNER_CLIENT_ID_TYPE[keyof typeof PARTNER_CLIENT_ID_TYPE];

export type IntentIqThirdPartyId = {
  /** IntentIQ dummy ID of the third-party partner: a number or a string of digits. */
  '3rddpi': number | string;
  /** User ID on that partner. */
  '3rdpcid': string;
};

export type IntentIqIdSystemParams = {
  /**
   * Partner ID assigned by IntentIQ. Required.
   */
  partner: number;

  /**
   * Invoked when the identity lookup completes or times out.
   * Receives the resolved EID payload or an empty string when the browser is
   * blacklisted or the user is opted out.
   */
  callback?: (data: { eids: unknown[] } | string) => void;

  /**
   * Milliseconds to wait for the server response before firing `callback`
   * with whatever data is currently available. Defaults to 500 ms.
   */
  timeoutInMillis?: number;

  /**
   * Comma-separated list of browser names (lowercase) that should be
   * excluded from identity resolution, e.g. `'chrome,safari'`.
   */
  browserBlackList?: string;

  /**
   * Publisher domain name, used to build the referrer URL parameter.
   */
  domainName?: string;

  /**
   * When `true`, first-party data is stored under a partner-specific key so
   * multiple IntentIQ configurations on the same page do not collide.
   */
  siloEnabled?: boolean;

  /**
   * Called whenever the resolved A/B group changes.
   * Receives the new group (`'A'` | `'B'`) and the server termination-cause
   * code when available.
   */
  groupChanged?: (group: 'A' | 'B', terminationCause?: number) => void;

  /**
   * Reference to the GAM `googletag` object for automatic targeting
   * key injection.
   */
  gamObjectReference?: Record<string, unknown>;

  /**
   * GAM targeting key used to pass the A/B group. Defaults to
   * `'iiq_group_<partner>'`; while the default is used, the legacy
   * `'intent_iq_group'` key is set as well.
   */
  gamParameterName?: string;

  /**
   * Percentage of users placed in the WITH_IIQ (group A) cohort.
   * Accepts 0–100; values outside that range are clamped. Defaults to 95.
   * Only used when `ABTestingConfigurationSource` is `'percentage'` or
   * `'IIQServer'` (no prior server termination cause).
   */
  abPercentage?: number;

  /**
   * Determines how the A/B test group is assigned. Defaults to `'IIQServer'`.
   */
  ABTestingConfigurationSource?: IntentIqABConfigSource;

  /**
   * Explicit A/B group override. Only used when
   * `ABTestingConfigurationSource` is `'group'`.
   */
  group?: 'A' | 'B';

  /**
   * Human-readable metadata tag describing the integration source
   * (e.g. `'prebid'`, `'amp'`). Translated to a numeric code internally.
   */
  sourceMetaData?: string;

  /**
   * Numeric metadata code for the integration source when a specific
   * override is required.
   */
  sourceMetaDataExternal?: number;

  /**
   * Freeform key-value pairs appended to every pixel request.
   */
  additionalParams?: Record<string, string | number | boolean>;

  /**
   * Timeout in milliseconds for fetching Client Hints before falling back
   * to an empty string. Defaults to 10 ms.
   */
  chTimeout?: number;

  /**
   * Partner-supplied user identifier. Its meaning is set by `partnerClientIdType`.
   */
  partnerClientId?: string;

  /**
   * Type of `partnerClientId`:
   * - `0` – partner's own first-party user ID (default when omitted)
   * - `1` – IDFV (iOS Identifier for Vendor)
   * - `3` – IDFV sent together with a MAID (`partnerClientMaid`); without one it is sent as type `1`
   * - `4` – MAID / AAID
   */
  partnerClientIdType?: IntentIqPartnerClientIdType;

  /**
   * EID `source` of another User ID module (e.g. `'pubcid.org'` for SharedID) whose ID
   * is sent as `partnerClientId`. Ignored when `partnerClientId` is set. The ID is read
   * when the request to IntentIQ is built; if no EID for that source is available then,
   * or EIDs may not be transmitted to IntentIQ, no partner client ID is sent.
   */
  partnerClientIdSource?: string;

  /**
   * MAID / AAID. Used only with `partnerClientIdType: 3`.
   */
  partnerClientMaid?: string;

  /**
   * User IDs from third-party platforms. Contact IntentIQ for the platform IDs.
   */
  thirdPartyIds?: IntentIqThirdPartyId[];

  /**
   * Partner-supplied Advertiser ID
   */
  pai?: string;
};

declare module './userId/spec' {
  interface UserId {
    intentIqId: string;
  }

  interface ProvidersToId {
    intentIqId: 'intentIqId';
  }

  interface ProviderParams {
    intentIqId: IntentIqIdSystemParams;
  }
}

const MODULE_NAME = 'intentIqId' as const;

export const dep = { getHighEntropyValues };

const encoderCH: Record<string, number> = {
  brands: 0,
  mobile: 1,
  platform: 2,
  architecture: 3,
  bitness: 4,
  model: 5,
  platformVersion: 6,
  wow64: 7,
  fullVersionList: 8
};
let lastFirstPartyData: any;

/**
 * @deprecated the first-party data of the most recent lookup; read `window.iiq_identity_<partner>.firstPartyData` instead.
 */
export { lastFirstPartyData as firstPartyData };

type Counters = { callCount: number; failCount: number; noDataCount: number };

function getEffectiveAbPercentage(abPercentage: unknown): number {
  const n = Number(abPercentage);
  if (!Number.isFinite(n)) return DEFAULT_PERCENTAGE;
  return Math.max(0, Math.min(100, n));
}

/**
 * Generate standard UUID string
 * @return {string}
 */
function generateGUID(): string {
  let d = new Date().getTime();
  const guid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c: string) {
    const r = (d + Math.random() * 16) % 16 | 0;
    d = Math.floor(d / 16);
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
  return guid;
}

function addUniquenessToUrl(url: string): string {
  url += '&tsrnd=' + Math.floor(Math.random() * 1000) + '_' + new Date().getTime();
  return url;
}

function appendFirstPartyData(url: string, firstPartyData: any, partnerData: any): string {
  url += firstPartyData.pid ? '&pid=' + encodeURIComponent(firstPartyData.pid) : '';
  url += firstPartyData.pcid ? '&iiqidtype=2&iiqpcid=' + encodeURIComponent(firstPartyData.pcid) : '';
  url += firstPartyData.pcidDate ? '&iiqpciddate=' + encodeURIComponent(firstPartyData.pcidDate) : '';
  return url;
}

const SUPPORTED_ID_TYPES = new Set<unknown>(Object.values(PARTNER_CLIENT_ID_TYPE));

function toIdString(value: unknown): string {
  const str = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof str !== 'string' || str === '' || str === '0') return '';
  return str;
}

function toDummyId(value: unknown): number | string | null {
  const str = typeof value === 'number' ? String(value) : value;
  if (typeof str !== 'string' || !/^\d+$/.test(str) || /^0+$/.test(str)) return null;
  const num = Number(str);
  // longer digit strings would lose precision as a JSON number; PE accepts them as text
  return Number.isSafeInteger(num) ? num : str;
}

function partnerClientIdFromSource(source: unknown): string {
  if (source == null) return '';
  if (!isStr(source) || source === '') {
    logWarn(`${MODULE_NAME}: partnerClientIdSource must be an EID source string such as 'pubcid.org'; ignoring`, source);
    return '';
  }
  if (!isActivityAllowed(ACTIVITY_TRANSMIT_EIDS, activityParams(MODULE_TYPE_UID, MODULE_NAME))) return '';
  // getUserIdsAsEids leaves out IDs from modules that may not enrich EIDs (consent / activity controls)
  const eids: any[] = (getGlobal() as any).getUserIdsAsEids?.() ?? [];
  return toIdString(eids.find((eid) => eid?.source === source)?.uids?.[0]?.id);
}

function appendPartnersFirstParty(url: string, configParams: any): string {
  const partnerClientId = toIdString(configParams.partnerClientId) || partnerClientIdFromSource(configParams.partnerClientIdSource);
  let idType = configParams.partnerClientIdType ?? PARTNER_CLIENT_ID_TYPE.FIRST_PARTY;
  if (!partnerClientId || !SUPPORTED_ID_TYPES.has(idType)) return url;

  if (idType === PARTNER_CLIENT_ID_TYPE.IDFV_WITH_MAID) {
    const maid = toIdString(configParams.partnerClientMaid);
    if (maid) {
      url += '&did=' + encodeURIComponent(maid);
    } else {
      idType = PARTNER_CLIENT_ID_TYPE.IDFV;
    }
  }
  return url + '&pcid=' + encodeURIComponent(partnerClientId) + '&idtype=' + idType;
}

function appendThirdPartyIds(url: string, thirdPartyIds: unknown): string {
  if (!Array.isArray(thirdPartyIds)) return url;
  const pairs: IntentIqThirdPartyId[] = [];
  const seen = new Set<string>();

  for (const item of thirdPartyIds) {
    const dpi = toDummyId(item?.['3rddpi']);
    const pcid = toIdString(item?.['3rdpcid']);
    if (dpi === null || !pcid) continue;
    const key = dpi + '|' + pcid;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ '3rddpi': dpi, '3rdpcid': pcid });
  }
  return pairs.length ? url + '&3rdpartyPairs=' + encodeURIComponent(JSON.stringify(pairs)) : url;
}

function appendCMPData(url: string, cmpData: any): string {
  url += isValidValue(cmpData.uspString) ? '&us_privacy=' + encodeURIComponent(cmpData.uspString) : '';
  url += isValidValue(cmpData.gppString) ? '&gpp=' + encodeURIComponent(cmpData.gppString) : '';
  if (cmpData.gdprApplies) {
    url += isValidValue(cmpData.gdprString) ? '&gdpr_consent=' + encodeURIComponent(cmpData.gdprString) : '';
    url += '&gdpr=1';
    url += isValidValue(cmpData.tcfApiVersion) ? '&tcfv=' + encodeURIComponent(cmpData.tcfApiVersion) : '';
  } else {
    url += '&gdpr=0';
  }
  return url;
}

function appendCounters(url: string, counters: Counters): string {
  url += '&jaesc=' + encodeURIComponent(counters.callCount);
  url += '&jafc=' + encodeURIComponent(counters.failCount);
  url += '&jaensc=' + encodeURIComponent(counters.noDataCount);
  return url;
}

/**
 * Translate and validate sourceMetaData
 */
export function translateMetadata(data: string): number {
  try {
    const d = data.split('.');
    return (
      ((+d[0] * META_DATA_CONSTANT + +d[1]) * META_DATA_CONSTANT + +d[2]) * META_DATA_CONSTANT +
      +d[3]
    );
  } catch (e) {
    return NaN;
  }
}

/**
 * Add sourceMetaData to URL if valid
 */
function addMetaData(url: string, data: unknown): string {
  if (typeof data !== 'number' || isNaN(data)) {
    return url;
  }
  return url + '&fbp=' + data;
}

function getSourceMetaData(configParams: any): number | string | undefined {
  const external = isNumber(configParams.sourceMetaDataExternal) ? configParams.sourceMetaDataExternal : undefined;
  return external || (isStr(configParams.sourceMetaData) ? translateMetadata(configParams.sourceMetaData) : '');
}

export function initializeGlobalIIQ(partnerId: number): boolean {
  const name = `iiq_identity_${partnerId}`;
  if ((window as any)[name]) return false;
  (window as any)[name] = {};
  return true;
}

export function createPixelUrl(
  firstPartyData: any,
  clientHints: string,
  configParams: any,
  partnerData: any,
  cmpData: any,
  abGroup?: IntentIqIdSystemParams['group']
): string {
  const browser = detectBrowser();

  let url = iiqPixelServerAddress(configParams);
  url += '/profiles_engine/ProfilesEngineServlet?at=20&mi=10&secure=1';
  url += '&dpi=' + configParams.partner;
  url = appendFirstPartyData(url, firstPartyData, partnerData);
  url = appendPartnersFirstParty(url, configParams);
  url = appendThirdPartyIds(url, configParams.thirdPartyIds);
  url = addUniquenessToUrl(url);
  url += VERSION ? '&jsver=' + VERSION : '';
  if (clientHints) url += '&uh=' + encodeURIComponent(clientHints);
  url = appendVrrefAndFui(url, configParams.domainName, activityParams(MODULE_TYPE_UID, MODULE_NAME));
  url = appendCMPData(url, cmpData);
  url = addMetaData(url, getSourceMetaData(configParams));
  url = handleAdditionalParams(browser, url, 0, configParams.additionalParams);
  url = appendSPData(url, partnerData);
  url += '&source=' + PREBID;
  url += abGroup ? '&testGroup=' + encodeURIComponent(abGroup) : '';
  if (isNumber(configParams.abPercentage)) {
    url += '&testPercentage=' + encodeURIComponent(getEffectiveAbPercentage(configParams.abPercentage));
  }
  url += '&isInTestGroup=' + (abGroup === WITH_IIQ);
  return url;
}

function sendSyncRequest(
  allowedStorage: any,
  url: string,
  partner: number,
  firstPartyData: any,
  newUser: boolean,
  firstPartyKey: string
): void {
  const rawLastSyncDate = readData(SYNC_KEY(partner), allowedStorage);
  const parsedLastSyncDate = Number(rawLastSyncDate);
  const lastSyncDate: number | null = Number.isFinite(parsedLastSyncDate) ? parsedLastSyncDate : null;
  const lastSyncElapsedTime = lastSyncDate === null ? null : Date.now() - lastSyncDate;

  if (firstPartyData.isOptedOut) {
    const needToDoSync = (Date.now() - (firstPartyData?.date || firstPartyData?.sCal || Date.now())) > SYNC_REFRESH_MILL;
    if (newUser || needToDoSync) {
      politeTriggerPixel(url);
      if (firstPartyData?.date) {
        firstPartyData.date = Date.now();
        storeData(firstPartyKey, JSON.stringify(firstPartyData), allowedStorage, firstPartyData);
      }
    }
  } else if (lastSyncDate === null || (lastSyncElapsedTime !== null && lastSyncElapsedTime > SYNC_REFRESH_MILL)) {
    storeData(SYNC_KEY(partner), Date.now() + '', allowedStorage);
    politeTriggerPixel(url);
  }
}

/**
 * Configures and updates A/B testing group in Google Ad Manager (GAM).
 *
 * @param {object} gamObjectReference - Reference to the GAM object (`googletag`), expected to have a `cmd` queue and `setConfig()`.
 * @param {string} gamParameterName - The name of the GAM targeting parameter where the group value will be stored.
 * @param {string} userGroup - The A/B testing group assigned to the user (e.g., 'A', 'B', or a custom value).
 */
export function setGamReporting(gamObjectReference: any, gamParameterName: string, userGroup: any, isBlacklisted = false): void {
  if (isBlacklisted) return;
  if (isPlainObject(gamObjectReference) && gamObjectReference.cmd) {
    setKeyValueOn(gamParameterName, userGroup, gamObjectReference);
  }
}

/**
 * Processes raw client hints data into a structured format.
 * @param {object} clientHints - Raw client hints data
 * @return {string} A JSON string of processed client hints or an empty string if no hints
 */
export function handleClientHints(clientHints: any): string {
  const chParams: Record<string, string> = {};
  for (const key in clientHints) {
    if (clientHints.hasOwnProperty(key) && clientHints[key] !== '') {
      if (['brands', 'fullVersionList'].includes(key)) {
        let handledParam = '';
        clientHints[key].forEach((element: any, index: number) => {
          const isNotLast = index < clientHints[key].length - 1;
          handledParam += `"${element.brand}";v="${element.version}"${isNotLast ? ', ' : ''}`;
        });
        chParams[encoderCH[key]] = handledParam;
      } else if (typeof clientHints[key] === 'boolean') {
        chParams[encoderCH[key]] = `?${clientHints[key] ? 1 : 0}`;
      } else {
        chParams[encoderCH[key]] = `"${clientHints[key]}"`;
      }
    }
  }
  return Object.keys(chParams).length ? JSON.stringify(chParams) : '';
}

export function isCMPStringTheSame(fpData: any, cmpData: any): boolean {
  return ['gdprString', 'gppString', 'uspString'].every((field: string) =>
    areCmpValuesEqual(fpData[field], cmpData[field])
  );
}

// eidt is the first time eids became available on the page - later calls are ignored
function setEidsReadTimeOnce(globalName: string): void {
  const globalObj = (window as any)[globalName];
  if (globalObj && typeof globalObj.eidt !== 'number') globalObj.eidt = Date.now();
}

export const intentIqIdSubmodule = {
  /**
   * used to link submodule with config
   * @type {string}
   */
  name: MODULE_NAME,
  gvlid: GVLID,
  /**
   * decode the stored id value for passing to bid requests
   * @function
   * @param {{string}} value
   * @returns {{intentIqId: {string}}|undefined}
   */
  decode(value: string) {
    return value && INVALID_ID !== value ? { 'intentIqId': value } : undefined;
  },

  getId(config: UserIdConfig<IntentIqIdSystemModuleName>) {
    const configParams: Partial<IntentIqIdSystemParams> = config?.params ?? {};

    let decryptedData: any, callbackTimeoutID: ReturnType<typeof setTimeout> | undefined;
    let callbackFired = false;
    let runtimeEids: any = { eids: [] };
    const globalName = typeof configParams.partner === 'number' ? `iiq_identity_${configParams.partner}` : '';
    let firstPartyData: any;
    let partnerData: any;
    let clientHints: string | null | undefined;
    let actualABGroup: IntentIqIdSystemParams['group'] | undefined;
    const counters: Counters = { callCount: 0, failCount: 0, noDataCount: 0 };

    // publish = false when this lookup learned nothing new: an overlapping lookup for this partner may have
    // published newer state since this one started.
    const firePartnerCallback = (data: any = runtimeEids, publish = true): void => {
      if (configParams.callback && !callbackFired) {
        callbackFired = true;
        if (callbackTimeoutID) clearTimeout(callbackTimeoutID);
        if (data?.eids?.length === 1 && typeof data.eids[0] === 'string') data = data.eids[0];
        configParams.callback(data);
      }
      if (publish) updateGlobalObj();
      else if (globalName) (window as any)[globalName].clientHints = clientHints;
    };

    if (typeof configParams.partner !== 'number') {
      logError('User ID - intentIqId submodule requires a valid partner to be defined');
      firePartnerCallback();
      return;
    }

    initializeGlobalIIQ(configParams.partner);

    const gamObjectReference = isPlainObject(configParams.gamObjectReference) ? configParams.gamObjectReference : undefined;
    // TODO: drop 'intent_iq_group' in Prebid 12.0; existing GAM setups still target the old default key
    const gamParameterNames = configParams.gamParameterName
      ? [configParams.gamParameterName]
      : [`iiq_group_${configParams.partner}`, 'intent_iq_group'];
    const setGamGroup = (group: any, isBlacklisted = false): void => {
      gamParameterNames.forEach(name => setGamReporting(gamObjectReference, name, group, isBlacklisted));
    };
    const groupChanged = typeof configParams.groupChanged === 'function' ? configParams.groupChanged : undefined;
    const siloEnabled = typeof configParams.siloEnabled === 'boolean' ? configParams.siloEnabled : false;
    const additionalParams = configParams.additionalParams ? configParams.additionalParams : undefined;
    const chTimeout = Number(configParams?.chTimeout) >= 0 ? Number(configParams.chTimeout) : 10;
    const partnerDataKey = `${FIRST_PARTY_KEY}_${configParams.partner}`;

    const allowedStorage: AllowedStorageType[] = defineStorageType((config as any).enabledStorageTypes);
    partnerData = tryParse(readData(partnerDataKey, allowedStorage) as string) || {};
    // runtime-only (global object); drop stale values written by older versions
    delete partnerData.eidl;
    delete partnerData.wsrvcll;

    let rrttStrtTime = 0;
    let shouldCallServer = false;
    const firstPartyKey = `${FIRST_PARTY_KEY}${siloEnabled ? '_p_' + configParams.partner : ''}`;
    const cmpData = getCmpData();
    const gdprDetected = cmpData.gdprApplies || cmpData.gdprString;
    firstPartyData = tryParse(readData(firstPartyKey, allowedStorage) as string);
    const currentBrowserLowerCase = detectBrowser();
    const browserBlackList = typeof configParams.browserBlackList === 'string' ? configParams.browserBlackList.toLowerCase() : '';
    const isBlacklisted = browserBlackList?.includes(currentBrowserLowerCase);

    if (!isBlacklisted) {
      actualABGroup = defineABTestingGroup(configParams, partnerData?.terminationCause);
      if (groupChanged) groupChanged(actualABGroup, partnerData?.terminationCause);
    } else {
      actualABGroup = undefined;
    }
    let newUser = false;
    let needsStore = false;

    setGamGroup(actualABGroup, isBlacklisted);

    callbackTimeoutID = setTimeout(() => {
      firePartnerCallback(runtimeEids, false);
    }, configParams.timeoutInMillis || 500
    );

    if (!firstPartyData?.pcid) {
      const firstPartyId = generateGUID();
      const newObj = {
        pcid: firstPartyId,
        pcidDate: Date.now(),
        date: Date.now()
      };
      // Preserve existing FPD (gdprString, isOptedOut, sCal, ...) when present —
      // when opted out, pcid/pcidDate are not persisted to device, so the runtime
      // value is regenerated each session without overwriting persisted fields.
      firstPartyData = firstPartyData ? { ...firstPartyData, ...newObj } : newObj;
      newUser = true;
      needsStore = true;
    } else if (!firstPartyData.pcidDate) {
      firstPartyData.pcidDate = Date.now();
      needsStore = true;
    }

    // Must run before any storeData so identifiers are never persisted for new GDPR users
    if (gdprDetected && !('isOptedOut' in firstPartyData)) {
      firstPartyData.isOptedOut = true;
      // Strip identifiers already on device and let the server decide the actual status
      needsStore = true;
      shouldCallServer = true;
    }

    if (needsStore) {
      storeData(firstPartyKey, JSON.stringify(firstPartyData), allowedStorage, firstPartyData);
    }
    lastFirstPartyData = firstPartyData;

    // Read client hints from storage
    clientHints = readData(CLIENT_HINTS_KEY, allowedStorage);

    function fetchAndHandleCH(): Promise<string> {
      return dep.getHighEntropyValues(CH_KEYS)
        .then((raw: any) => {
          if (!raw) {
            clientHints = '';
            removeDataByKey(CLIENT_HINTS_KEY, allowedStorage);
            return '';
          }
          const nextCH = handleClientHints(raw);
          const prevCH = clientHints || '';
          if (nextCH !== prevCH) {
            clientHints = nextCH;
            adoptStoredOptOut();
            storeData(CLIENT_HINTS_KEY, clientHints, allowedStorage, firstPartyData);
          }
          return nextCH;
        })
        .catch((err: any) => {
          logError('CH fetch failed', err);
          if (clientHints !== '') {
            clientHints = '';
            removeDataByKey(CLIENT_HINTS_KEY, allowedStorage);
          }
          return '';
        });
    }

    const chPromise = fetchAndHandleCH();
    chPromise.catch((err: any) => {
      logError('fetchAndHandleCH failed', err);
    });

    function waitOnCH(timeoutMs: number): Promise<any> {
      const timeout = new Promise<string>(resolve => setTimeout(() => resolve(''), timeoutMs));
      return Promise.race([chPromise, timeout]);
    }

    if (typeof partnerData.callCount === 'number') counters.callCount = partnerData.callCount;
    if (typeof partnerData.failCount === 'number') counters.failCount = partnerData.failCount;
    if (typeof partnerData.noDataCounter === 'number') counters.noDataCount = partnerData.noDataCounter;

    let answeredOptOut: boolean | undefined;
    const readStoredFirstPartyData = (): any => tryParse(readData(firstPartyKey, allowedStorage) as string);
    // An overlapping lookup with the same storage key may have stored an opt-out since this one read it;
    // writing this lookup's stale copy would undo it.
    const adoptStoredOptOut = (): boolean => {
      if (answeredOptOut !== undefined || firstPartyData.isOptedOut === true) return false;
      if (readStoredFirstPartyData()?.isOptedOut !== true) return false;
      firstPartyData.isOptedOut = true;
      partnerData.data = runtimeEids = { eids: [] };
      return true;
    };

    const applyCounters = (record: any): void => {
      record.callCount = counters.callCount;
      record.failCount = counters.failCount;
      record.noDataCounter = counters.noDataCount;
    };
    const storeCounters = (): void => {
      adoptStoredOptOut();
      applyCounters(partnerData);
      storeData(partnerDataKey, JSON.stringify(partnerData), allowedStorage, firstPartyData);
    };
    // Only the counters: an overlapping lookup for this partner may have stored newer data since this one read it.
    const storeOnlyCounters = (): void => {
      adoptStoredOptOut();
      applyCounters(partnerData);
      const stored = tryParse(readData(partnerDataKey, allowedStorage) as string) as any;
      const record = isPlainObject(stored) ? stored : partnerData;
      applyCounters(record);
      storeData(partnerDataKey, JSON.stringify(record), allowedStorage, firstPartyData);
    };
    const updateCounters = (): void => {
      if (runtimeEids?.eids?.length) counters.callCount++;
      else counters.noDataCount++;
    };
    const updateCountersAndStore = (): void => {
      updateCounters();
      storeCounters();
    };
    const clearCountersAndStore = (): void => {
      counters.callCount = counters.failCount = counters.noDataCount = 0;
      storeOnlyCounters();
    };

    if (partnerData.data) {
      if (partnerData.data.length) { // encrypted data
        decryptedData = tryParse(decryptData(partnerData.data));
        runtimeEids = decryptedData;
      }
    }

    function updateGlobalObj(): void {
      if (globalName) {
        (window as any)[globalName].partnerData = partnerData;
        (window as any)[globalName].firstPartyData = firstPartyData;
        (window as any)[globalName].clientHints = clientHints;
        (window as any)[globalName].actualABGroup = actualABGroup;
        (window as any)[globalName].abPercentage = getEffectiveAbPercentage(configParams.abPercentage);
        (window as any)[globalName].userProvidedAbPercentage = configParams.abPercentage;
      }
    }

    const pdLength = Object.keys(partnerData).length;
    const hasPartnerData = pdLength && pdLength > 1; // in OptOut case we keep one property inside

    // every string is empty while the CMP is still loading, which is not a consent change
    const hasCmpData = isValidValue(cmpData.uspString) || isValidValue(cmpData.gppString) || isValidValue(cmpData.gdprString);
    if ((hasCmpData && !isCMPStringTheSame(firstPartyData, cmpData)) ||
      !firstPartyData.sCal ||
      (hasPartnerData && (!partnerData.cttl || !partnerData.date || Date.now() - partnerData.date > partnerData.cttl))) {
      firstPartyData.uspString = cmpData.uspString;
      firstPartyData.gppString = cmpData.gppString;
      firstPartyData.gdprString = cmpData.gdprString;
      shouldCallServer = true;
      storeData(firstPartyKey, JSON.stringify(firstPartyData), allowedStorage, firstPartyData);
      storeData(partnerDataKey, JSON.stringify(partnerData), allowedStorage, firstPartyData);
    }
    if (!shouldCallServer) {
      if (!hasPartnerData && !firstPartyData.isOptedOut) {
        shouldCallServer = true;
      } else shouldCallServer = Date.now() > firstPartyData.sCal + HOURS_72;
    }

    if (firstPartyData.isOptedOut) {
      partnerData.data = runtimeEids = { eids: [] };
      if (!isBlacklisted) firePartnerCallback();
    }

    (window as any)[globalName].eidl = runtimeEids?.eids?.length || -1;
    if (runtimeEids?.eids?.length) {
      setEidsReadTimeOnce(globalName);
      if (!isBlacklisted) firePartnerCallback();
    }

    function buildAndSendPixel(ch: string): void {
      const url = createPixelUrl(firstPartyData, ch, configParams, partnerData, cmpData, actualABGroup);
      sendSyncRequest(allowedStorage, url, configParams.partner, firstPartyData, newUser, firstPartyKey);
    }

    // Check if current browser is in blacklist
    if (isBlacklisted) {
      logError('User ID - intentIqId submodule: browser is in blacklist! Data will be not provided.');
      firePartnerCallback('');

      if (clientHints && configParams.partnerClientIdSource != null) {
        // other modules' IDs only become visible once every submodule has initialised
        const storedCH = clientHints;
        Promise.resolve().then(() => buildAndSendPixel(storedCH));
      } else if (clientHints) {
        buildAndSendPixel(clientHints);
      } else {
        waitOnCH(chTimeout)
          .then((ch: any) => buildAndSendPixel(ch || ''));
      }
      return;
    }

    if (!shouldCallServer) {
      firePartnerCallback();
      updateCountersAndStore();
      return { id: runtimeEids.eids };
    }

    updateGlobalObj(); // update global object before server request, to make sure analytical adapter will have it even if the server is "not in time"

    // use protocol relative urls for http or https
    let url = `${getIiqServerAddress(configParams as any)}/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=${configParams.partner}&pt=17&dpn=1`;
    url += configParams.pai ? '&pai=' + encodeURIComponent(configParams.pai) : '';
    url = appendFirstPartyData(url, firstPartyData, partnerData);
    url = appendThirdPartyIds(url, configParams.thirdPartyIds);
    url += (partnerData.cttl) ? '&cttl=' + encodeURIComponent(partnerData.cttl) : '';
    url += (partnerData.rrtt) ? '&rrtt=' + encodeURIComponent(partnerData.rrtt) : '';
    url = appendCMPData(url, cmpData);
    url += '&japs=' + encodeURIComponent(configParams.siloEnabled === true);
    url = appendCounters(url, counters);
    url += VERSION ? '&jsver=' + VERSION : '';
    url += actualABGroup ? '&testGroup=' + encodeURIComponent(actualABGroup) : '';
    url = addMetaData(url, getSourceMetaData(configParams));
    if (isNumber(configParams.abPercentage)) {
      url += '&testPercentage=' + encodeURIComponent(getEffectiveAbPercentage(configParams.abPercentage));
    }
    url = handleAdditionalParams(currentBrowserLowerCase, url, 1, additionalParams);
    url = appendSPData(url, partnerData);
    url += '&source=' + PREBID;
    url += '&ABTestingConfigurationSource=' + configParams.ABTestingConfigurationSource;
    url += '&abtg=' + encodeURIComponent(actualABGroup as string);

    // Add vrref and fui to the URL
    url = appendVrrefAndFui(url, configParams.domainName, activityParams(MODULE_TYPE_UID, MODULE_NAME));

    const storeFirstPartyData = (): void => {
      adoptStoredOptOut();
      (window as any)[globalName].eidl = runtimeEids?.eids?.length || -1;
      storeData(firstPartyKey, JSON.stringify(firstPartyData), allowedStorage, firstPartyData);
      storeData(partnerDataKey, JSON.stringify(partnerData), allowedStorage, firstPartyData);
    };

    // An overlapping lookup's opt-out only reaches this one through storage.
    const isOptedOut = (): boolean => {
      if (answeredOptOut !== undefined) return answeredOptOut;
      const stored = readStoredFirstPartyData();
      return stored && 'isOptedOut' in stored ? !!stored.isOptedOut : !!firstPartyData?.isOptedOut;
    };

    // The user ID callback takes the eids array, not the { eids } wrapper; undefined keeps the id already served.
    const getCachedEids = () => {
      if (isOptedOut()) return [];
      return runtimeEids?.eids?.length ? runtimeEids.eids : undefined;
    };

    // Only a server answer sets sCal: a different stored sCal means another lookup for this partner was answered
    // since this one read storage. Continue from its records so fields this reply leaves out keep their newer values.
    const rebaseOnNewerAnswer = (): void => {
      const storedFpd = readStoredFirstPartyData();
      if (!isPlainObject(storedFpd) || !storedFpd.sCal || storedFpd.sCal === firstPartyData.sCal) return;
      // pcid is never stored while opted out
      firstPartyData = { ...storedFpd, pcid: storedFpd.pcid ?? firstPartyData.pcid, pcidDate: storedFpd.pcidDate ?? firstPartyData.pcidDate };
      const storedPd = tryParse(readData(partnerDataKey, allowedStorage) as string) as any;
      if (!isPlainObject(storedPd)) return;
      partnerData = { ...storedPd, rrtt: partnerData.rrtt };
      delete partnerData.eidl;
      delete partnerData.wsrvcll;
      runtimeEids = (partnerData.data?.length && tryParse(decryptData(partnerData.data))) || { eids: [] };
    };

    const resp = function (callback: (value: any) => void) {
      const callbacks = {
        success: (response: any) => {
          if (rrttStrtTime && rrttStrtTime > 0) {
            (window as any)[globalName].rrtt = partnerData.rrtt = Date.now() - rrttStrtTime;
          }
          const respJson = tryParse(response) as any;
          // If response is a valid json and should save is true
          if (respJson) {
            if (!('isOptedOut' in respJson) && adoptStoredOptOut()) respJson.isOptedOut = true;
            else rebaseOnNewerAnswer();
            partnerData.date = Date.now();
            firstPartyData.sCal = Date.now();
            const defineEmptyDataAndFireCallback = (): void => {
              respJson.data = partnerData.data = runtimeEids = { eids: [] };
              storeFirstPartyData();
              firePartnerCallback();
              callback([]);
            };
            if (callbackTimeoutID) clearTimeout(callbackTimeoutID);
            if ('cttl' in respJson) {
              partnerData.cttl = respJson.cttl;
            } else partnerData.cttl = HOURS_72;

            if ('tc' in respJson) {
              partnerData.terminationCause = respJson.tc;
              actualABGroup = defineABTestingGroup(configParams, respJson.tc,);

              if (gamObjectReference) setGamGroup(actualABGroup);
              if (groupChanged) groupChanged(actualABGroup, partnerData?.terminationCause);
            }
            if ('isOptedOut' in respJson) {
              answeredOptOut = respJson.isOptedOut === true;
              if (respJson.isOptedOut !== firstPartyData.isOptedOut) {
                firstPartyData.isOptedOut = respJson.isOptedOut;
              }
              if (respJson.isOptedOut === true) {
                respJson.data = partnerData.data = runtimeEids = { eids: [] };

                // Remove client hints entirely; partner data is rewritten below with
                // only terminationCause persisted (handled by storeData when opted out).
                removeDataByKey(CLIENT_HINTS_KEY, allowedStorage);

                storeData(firstPartyKey, JSON.stringify(firstPartyData), allowedStorage, firstPartyData);
                storeData(partnerDataKey, JSON.stringify(partnerData), allowedStorage, firstPartyData);
                firePartnerCallback();
                callback([]);
                return;
              }
            }
            if ('pid' in respJson) {
              firstPartyData.pid = respJson.pid;
            }
            if ('dbsaved' in respJson) {
              firstPartyData.dbsaved = respJson.dbsaved;
            }
            if ('ls' in respJson) {
              if (respJson.ls === false) {
                defineEmptyDataAndFireCallback();
                return;
              }
              // If data is empty, means we should save as INVALID_ID
              if (respJson.data === '') {
                respJson.data = INVALID_ID;
              } else {
                // If data is a single string, assume it is an id with source intentiq.com
                if (respJson.data && typeof respJson.data === 'string') {
                  respJson.data = { eids: [respJson.data] };
                }
              }
              partnerData.data = respJson.data;
            }

            if ('ct' in respJson) {
              partnerData.clientType = respJson.ct;
            }

            if ('sid' in respJson) {
              partnerData.siteId = respJson.sid;
            }

            if ('spd' in respJson) {
              // server provided data
              partnerData.spd = respJson.spd;
            }

            if ('abTestUuid' in respJson) {
              if ('ls' in respJson && respJson.ls === true) {
                partnerData.abTestUuid = respJson.abTestUuid;
              }
            }

            if ('gpr' in respJson) {
              // GAM prediction reporting
              partnerData.gpr = respJson.gpr;
            } else {
              delete partnerData.gpr; // remove prediction flag in case server doesn't provide it
            }

            if (respJson.data?.eids) {
              runtimeEids = respJson.data;
              if (runtimeEids.eids.length) setEidsReadTimeOnce(globalName);
              callback(respJson.data.eids);
              firePartnerCallback();
              const encryptedData = encryptData(JSON.stringify(respJson.data));
              partnerData.data = encryptedData;
            } else {
              callback(getCachedEids());
              firePartnerCallback();
            }
            updateCountersAndStore();
            storeFirstPartyData();
          } else {
            callback(getCachedEids());
            firePartnerCallback(runtimeEids, false);
          }
        },
        error: (error: any, xhr?: any) => {
          if (xhr?.timedOut) {
            (window as any)[globalName].rrtt = -1;
          } else if (rrttStrtTime && rrttStrtTime > 0) {
            (window as any)[globalName].rrtt = Date.now() - rrttStrtTime;
          }
          logError(MODULE_NAME + ': ID fetch encountered an error', error);
          counters.failCount++;
          updateCounters();
          storeOnlyCounters();
          callback(getCachedEids());
        }
      };

      (window as any)[globalName].wsrvcll = true;
      clearCountersAndStore();

      rrttStrtTime = Date.now();

      // not in getId: other modules' IDs only become visible once every submodule has initialised
      url = appendPartnersFirstParty(url, configParams);

      const sendAjax = (uh: string) => {
        if (uh) url += '&uh=' + encodeURIComponent(uh);
        ajax(url, callbacks, undefined, { method: 'GET', withCredentials: true });
      };

      if (clientHints) {
        // CH found in LS: send immediately; background fetch will refresh/clear later
        sendAjax(clientHints);
      } else {
        // No CH in LS: wait up to chTimeout, then send
        waitOnCH(chTimeout).then((ch: any) => {
          // Send with received CH or without it
          sendAjax(ch || '');
        });
      }
    };
    const respObj: any = { callback: resp };

    if (runtimeEids?.eids?.length) respObj.id = runtimeEids.eids;
    return respObj;
  },
  eids: {
    [MODULE_NAME]: {
      source: 'intentiq.com',
      atype: 1 as any,
      getSource: function (data: any) {
        return data.source;
      },
      getValue: function (data: any) {
        if (data?.uids?.length) {
          return data.uids[0].id;
        }
        return null;
      },
      getUidExt: function (data: any) {
        if (data?.uids?.length) {
          return data.uids[0].ext;
        }
        return null;
      }
    },
  }
};

submodule('userId', intentIqIdSubmodule);
