/**
 * This module adds support for Yahoo ConnectID to the user ID module system.
 * The {@link module:modules/userId} module is required
 * @module modules/connectIdSystem
 * @requires module:modules/userId
 */

import { ajax } from '../src/ajax.js';
import { submodule } from '../src/hook.js';

import { getRefererInfo } from '../src/refererDetection.js';
import { activityParams } from '../src/activities/activityParams.js';
import { getStorageManager, STORAGE_TYPE_COOKIES, STORAGE_TYPE_LOCALSTORAGE } from '../src/storageManager.js';
import { formatQS, isNumber, isPlainObject, logError, parseUrl } from '../src/utils.js';
import { MODULE_TYPE_UID } from '../src/activities/modules.js';

/**
 * @typedef {import('../modules/userId/index.js').Submodule} Submodule
 * @typedef {import('../modules/userId/index.js').SubmoduleConfig} SubmoduleConfig
 * @typedef {import('../modules/userId/index.js').ConsentData} ConsentData
 * @typedef {import('../modules/userId/index.js').IdResponse} IdResponse
 * @typedef {import('../modules/userId/spec.ts').IdHandle} IdHandle
 * @typedef {import('./connectIdSystem.d.ts').ConnectIdParams} ConnectIdParams
 */

const MODULE_NAME = 'connectId';
const STORAGE_EXPIRY_DAYS = 365;
const STORAGE_DURATION = 60 * 60 * 24 * 1000 * STORAGE_EXPIRY_DAYS;
const ID_EXPIRY_DAYS = 14;
const VALID_ID_DURATION = 60 * 60 * 24 * 1000 * ID_EXPIRY_DAYS;
const PUID_EXPIRY_DAYS = 30;
const PUID_EXPIRY = 60 * 60 * 24 * 1000 * PUID_EXPIRY_DAYS;
const VENDOR_ID = 25;
const PLACEHOLDER = '__PIXEL_ID__';
const UPS_ENDPOINT = `https://ups.analytics.yahoo.com/ups/${PLACEHOLDER}/fed`;
const LAST_USED_KEY = `${MODULE_NAME}_lastUsed`;
const OVERRIDE_OPT_OUT_KEY = 'connectIdOptOut';
const INPUT_PARAM_KEYS = ['pixelId', 'he', 'puid'];
const O_AND_O_DOMAINS = [
  'yahoo.com',
  'aol.com',
  'aol.ca',
  'aol.de',
  'aol.co.uk',
  'engadget.com',
  'techcrunch.com',
  'autoblog.com',
];
export const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: MODULE_NAME });

/**
 * Returns the ID object without `lastUsed`, which is stored under its own key so that the stored ID object only
 * changes when the ID is fetched.
 * @param {Object} obj
 * @returns {Object}
 */
function withoutLastUsed(obj) {
  if (!isPlainObject(obj)) {
    return obj;
  }
  const { lastUsed, ...idObj } = obj;
  return idObj;
}

/**
 * With `storage.serverSet`, a first-party server sets the ConnectID cookie for longer than script can (Safari caps
 * script-set cookies at 7 days), so rewriting an unchanged value from script would shorten its expiry.
 * @param {string} value - The cookie value to be written
 * @param {Object} storageConfig - Storage configuration
 * @returns {boolean} true if the cookie already holds `value` and should not be written again
 */
function keepServerSetCookie(value, storageConfig) {
  if (storageConfig.serverSet !== true) {
    return false;
  }
  try {
    return storage.getCookie(MODULE_NAME) === value;
  } catch (e) {
    // e.g. a cookie that isn't valid URI encoding: writing the new value repairs it
    return false;
  }
}

/**
 * Stores the ConnectID object, and the time it was last used, in browser storage according to storage configuration
 * @function
 * @param {Object} obj - The ID object to store
 * @param {number} lastUsed - When the ID was last used, stored under its own key
 * @param {Object} [storageConfig={}] - Storage configuration
 * @param {string} [storageConfig.type] - Storage type: 'cookie', 'html5', or 'cookie&html5'
 * @param {boolean} [storageConfig.serverSet] - Don't rewrite a cookie that already holds the ID object
 */
function storeObject(obj, lastUsed, storageConfig = {}) {
  const expires = Date.now() + STORAGE_DURATION;
  const storageType = storageConfig.type || '';
  const value = JSON.stringify(withoutLastUsed(obj));

  const useCookie = !storageType || storageType.includes(STORAGE_TYPE_COOKIES);
  const useLocalStorage = !storageType || storageType.includes(STORAGE_TYPE_LOCALSTORAGE);

  if (useCookie && storage.cookiesAreEnabled()) {
    if (!keepServerSetCookie(value, storageConfig)) {
      setEtldPlusOneCookie(MODULE_NAME, value, new Date(expires), getSiteHostname());
    }
    setEtldPlusOneCookie(LAST_USED_KEY, String(lastUsed), new Date(expires), getSiteHostname());
  }
  if (useLocalStorage && storage.localStorageIsEnabled()) {
    storage.setDataInLocalStorage(MODULE_NAME, value);
    storage.setDataInLocalStorage(LAST_USED_KEY, String(lastUsed));
  }
}

/**
 * Returns when the ID was last used: the latest of the `connectId_lastUsed` cookie and localStorage values and the
 * `lastUsed` field of an ID object that still holds one.
 * @param {Object} storedId - The stored ID object
 * @returns {number|undefined}
 */
function getLastUsed(storedId) {
  const values = [storedId.lastUsed];
  if (storage.cookiesAreEnabled()) {
    values.push(Number(storage.getCookie(LAST_USED_KEY)));
  }
  if (storage.localStorageIsEnabled()) {
    values.push(Number(storage.getDataFromLocalStorage(LAST_USED_KEY)));
  }
  const timestamps = values.filter(value => isNumber(value) && value > 0);
  return timestamps.length ? Math.max(...timestamps) : undefined;
}

/**
 * Attempts to store a cookie on eTLD + 1
 *
 * @function
 * @param {String} key
 * @param {String} value
 * @param {Date} expirationDate
 * @param {String} hostname
 */
function setEtldPlusOneCookie(key, value, expirationDate, hostname) {
  const subDomains = hostname.split('.');
  for (let i = 0; i < subDomains.length; ++i) {
    const domain = subDomains.slice(subDomains.length - i - 1, subDomains.length).join('.');
    try {
      storage.setCookie(key, value, expirationDate.toUTCString(), null, '.' + domain);
      const storedCookie = storage.getCookie(key);
      if (storedCookie && storedCookie === value) {
        break;
      }
    } catch (error) {}
  }
}

function getIdFromCookie() {
  if (storage.cookiesAreEnabled()) {
    try {
      return JSON.parse(storage.getCookie(MODULE_NAME));
    } catch {}
  }
  return null;
}

function getIdFromLocalStorage() {
  if (storage.localStorageIsEnabled()) {
    let storedIdData = storage.getDataFromLocalStorage(MODULE_NAME);
    if (storedIdData) {
      try {
        storedIdData = JSON.parse(storedIdData);
      } catch (e) {
        try {
          // the User ID module URI-encodes the values it stores, when its `storage.name` is `connectId`
          storedIdData = JSON.parse(decodeURIComponent(storedIdData));
        } catch (e) {
          logError(`${MODULE_NAME} module: error while reading the local storage data.`);
        }
      }
      if (isPlainObject(storedIdData) && storedIdData.__expires &&
          storedIdData.__expires <= Date.now()) {
        storage.removeDataFromLocalStorage(MODULE_NAME);
        return null;
      }
      return storedIdData;
    }
  }
  return null;
}

/**
 * Syncs ID from localStorage to cookie if storage configuration allows
 * @function
 * @param {Object} [storageConfig={}] - Storage configuration
 * @param {string} [storageConfig.type] - Storage type: 'cookie', 'html5', or 'cookie&html5'
 */
function syncLocalStorageToCookie(storageConfig = {}) {
  const storageType = storageConfig.type || '';
  const useCookie = !storageType || storageType.includes(STORAGE_TYPE_COOKIES);

  if (!useCookie || !storage.cookiesAreEnabled()) {
    return;
  }
  const value = withoutLastUsed(getIdFromLocalStorage());
  const newCookieExpireTime = Date.now() + STORAGE_DURATION;
  setEtldPlusOneCookie(MODULE_NAME, JSON.stringify(value), new Date(newCookieExpireTime), getSiteHostname());
}

function isStale(storedIdData) {
  if (isOAndOTraffic()) {
    return true;
  } else if (isPlainObject(storedIdData) && storedIdData.lastSynced) {
    const validTTL = storedIdData.ttl || VALID_ID_DURATION;
    return storedIdData.lastSynced + validTTL <= Date.now();
  }
  return false;
}

/**
 * Retrieves stored ConnectID from cookie or localStorage
 * @function
 * @param {Object} [storageConfig={}] - Storage configuration
 * @param {string} [storageConfig.type] - Storage type: 'cookie', 'html5', or 'cookie&html5'
 * @returns {Object|null} The stored ID object or null if not found
 */
function getStoredId(storageConfig = {}) {
  let storedId = getIdFromCookie();
  if (!storedId) {
    storedId = getIdFromLocalStorage();
    if (storedId && !isStale(storedId)) {
      syncLocalStorageToCookie(storageConfig);
    }
  }
  return storedId;
}

function getSiteHostname() {
  const pageInfo = parseUrl(getRefererInfo(activityParams(MODULE_TYPE_UID, MODULE_NAME)).page);
  return pageInfo.hostname;
}

function isOAndOTraffic() {
  let referer = getRefererInfo(activityParams(MODULE_TYPE_UID, MODULE_NAME)).ref;

  if (referer) {
    referer = parseUrl(referer).hostname;
    const subDomains = referer.split('.');
    referer = subDomains.slice(subDomains.length - 2, subDomains.length).join('.');
  }
  return O_AND_O_DOMAINS.indexOf(referer) >= 0;
}

/** @type {Submodule} */
export const connectIdSubmodule = {
  /**
   * used to link submodule with config
   * @type {string}
   */
  name: MODULE_NAME,
  /**
   * @type {Number}
   */
  gvlid: VENDOR_ID,
  /**
   * decode the stored id value for passing to bid requests
   * @function
   * @returns {{connectId: string} | undefined}
   */
  decode(value) {
    if (connectIdSubmodule.userHasOptedOut()) {
      return undefined;
    }
    return (isPlainObject(value) && (value.connectId || value.connectid))
      ? { connectId: value.connectId || value.connectid } : undefined;
  },
  /**
   * Gets the Yahoo ConnectID
   * @function
   * @param {SubmoduleConfig} [config]
   * @param {ConsentData} [consentData]
   * @param {*} [storedId]
   * @param {IdHandle} [handle]
   * @returns {IdResponse|undefined}
   */
  getId(config, consentData, storedId, handle) {
    if (connectIdSubmodule.userHasOptedOut()) {
      return;
    }
    const params = config.params || {};
    const storageConfig = config.storage || {};
    if (!params ||
        (typeof params.pixelId === 'undefined' && typeof params.endpoint === 'undefined')) {
      logError(`${MODULE_NAME} module: configuration requires the 'pixelId'.`);
      return;
    }
    // With serverSet the User ID module keeps no copy of the ID (nor its consent record), so it calls getId on every
    // page view, as it does without `storage`, and the module's own refresh checks apply.
    const manageStorage = storageConfig.serverSet === true;
    if (manageStorage) {
      handle?.manage();
    }

    storedId = getStoredId(storageConfig);

    let shouldResync = isStale(storedId);

    if (storedId) {
      if (isPlainObject(storedId)) {
        const lastUsed = getLastUsed(storedId);
        storedId = withoutLastUsed(storedId);
        if (storedId.puid && lastUsed && !params.puid && (lastUsed + PUID_EXPIRY) <= Date.now()) {
          delete storedId.puid;
          shouldResync = true;
        }
      }
      if ((params.he && params.he !== storedId.he) ||
        (params.puid && params.puid !== storedId.puid)) {
        shouldResync = true;
      }
      if (!shouldResync) {
        storeObject(storedId, Date.now(), storageConfig);
        return { id: storedId };
      }
    }

    const uspString = consentData.usp || '';
    const data = {
      v: '1',
      '1p': [1, '1', true].includes(params['1p']) ? '1' : '0',
      gdpr: connectIdSubmodule.isEUConsentRequired(consentData?.gdpr) ? '1' : '0',
      gdpr_consent: connectIdSubmodule.isEUConsentRequired(consentData?.gdpr) ? consentData.gdpr.consentString : '',
      us_privacy: uspString
    };

    const gppConsent = consentData.gpp;
    if (gppConsent) {
      data.gpp = `${gppConsent.gppString ? gppConsent.gppString : ''}`;
      if (Array.isArray(gppConsent.applicableSections)) {
        data.gpp_sid = gppConsent.applicableSections.join(',');
      }
    }

    const topmostLocation = getRefererInfo(activityParams(MODULE_TYPE_UID, MODULE_NAME)).topmostLocation;
    if (typeof topmostLocation === 'string') {
      data.url = topmostLocation.split('?')[0];
    }

    INPUT_PARAM_KEYS.forEach(key => {
      if (typeof params[key] !== 'undefined') {
        data[key] = params[key];
      }
    });

    const hashedEmail = params.he || storedId?.he;
    if (hashedEmail) {
      data.he = hashedEmail;
    }
    if (!data.puid && storedId?.puid) {
      data.puid = storedId.puid;
    }

    // a managed ID that the callback reports as empty is cleared, so report the stored ID when the fetch fails
    const fallbackId = manageStorage && shouldResync && storedId ? storedId : undefined;
    const resp = function (callback) {
      const callbacks = {
        success: response => {
          let responseObj;
          let fetched = false;
          if (response) {
            try {
              responseObj = JSON.parse(response);
              if (isPlainObject(responseObj) && Object.keys(responseObj).length > 0 &&
                 (!!responseObj.connectId || !!responseObj.connectid)) {
                responseObj.he = params.he;
                responseObj.puid = params.puid || responseObj.puid;
                responseObj.lastSynced = Date.now();
                if (isNumber(responseObj.ttl)) {
                  let validTTLMiliseconds = responseObj.ttl * 60 * 60 * 1000;
                  if (validTTLMiliseconds > VALID_ID_DURATION) {
                    validTTLMiliseconds = VALID_ID_DURATION;
                  }
                  responseObj.ttl = validTTLMiliseconds;
                }
                storeObject(responseObj, Date.now(), storageConfig);
                fetched = true;
              } else {
                logError(`${MODULE_NAME} module: UPS response returned an invalid payload ${response}`);
              }
            } catch (error) {
              logError(error);
            }
          }
          callback(fetched || !manageStorage ? responseObj : fallbackId);
        },
        error: error => {
          logError(`${MODULE_NAME} module: ID fetch encountered an error`, error);
          callback(fallbackId);
        }
      };
      const endpoint = UPS_ENDPOINT.replace(PLACEHOLDER, params.pixelId);
      const url = `${params.endpoint || endpoint}?${formatQS(data)}`;
      connectIdSubmodule.getAjaxFn()(url, callbacks, null, { method: 'GET', withCredentials: true });
    };
    const result = { callback: resp };
    if (shouldResync && storedId) {
      result.id = storedId;
    }

    return result;
  },

  /**
   * Invoked instead of getId when the User ID module holds a current copy of the ID, which it does not keep with
   * `storage.serverSet`. With `storage.serverSet`, removes that copy, without a request, so that getId runs on the
   * next page view.
   * @function
   * @param {SubmoduleConfig} config
   * @param {ConsentData} consentData
   * @param {*} storedId - The User ID module's copy of the ID
   * @param {IdHandle} [handle]
   * @returns {IdResponse|undefined}
   */
  extendId(config, consentData, storedId, handle) {
    if (config.storage?.serverSet === true && handle) {
      handle.remove();
      return { id: storedId };
    }
  },

  /**
   * Utility function that returns a boolean flag indicating if the opportunity
   * is subject to GDPR
   * @returns {Boolean}
   */
  isEUConsentRequired(consentData) {
    return !!(consentData?.gdprApplies);
  },

  /**
   * Utility function that returns a boolean flag indicating if the user
   * has opted out via the Yahoo easy-opt-out mechanism.
   * @returns {Boolean}
   */
  userHasOptedOut() {
    try {
      if (storage.localStorageIsEnabled()) {
        return storage.getDataFromLocalStorage(OVERRIDE_OPT_OUT_KEY) === '1';
      } else {
        return true;
      }
    } catch {
      return false;
    }
  },

  /**
   * Return the function used to perform XHR calls.
   * Utilised for each of testing.
   * @returns {Function}
   */
  getAjaxFn() {
    return ajax;
  },
  eids: {
    'connectId': {
      source: 'yahoo.com',
      atype: 3
    },
  }
};

submodule('userId', connectIdSubmodule);
