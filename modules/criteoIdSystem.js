/**
 * This module adds Criteo Real Time User Sync to the User ID module
 * The {@link module:modules/userId} module is required
 * @module modules/criteoIdSystem
 * @requires module:modules/userId
 */

import { timestamp, parseUrl, triggerPixel, logError, safeJSONParse, isPlainObject } from '../src/utils.js';
import { ajax } from '../src/ajax.js';
import { getRefererInfo } from '../src/refererDetection.js';
import { activityParams } from '../src/activities/activityParams.js';
import { submodule } from '../src/hook.js';
import { getStorageManager } from '../src/storageManager.js';
import { MODULE_TYPE_UID } from '../src/activities/modules.js';
import { gdprDataHandler, uspDataHandler, gppDataHandler } from '../src/adapterManager.js';
import { keepServerSetCookie } from '../libraries/serverSetUtils/index.js';

/**
 * @typedef {import('../modules/userId/index.js').Submodule} Submodule
 * @typedef {import('../modules/userId/index.js').SubmoduleConfig} SubmoduleConfig
 * @typedef {import('../modules/userId/index.js').ConsentData} ConsentData
 * @typedef {import('../modules/userId/spec.js').IdProviderSpec} IdProviderSpec
 * @typedef {import('../modules/userId/spec.js').IdHandle} IdHandle
 * @typedef {import('./criteoIdSystem.d.ts').CriteoIdSystemModuleName} CriteoIdSystemModuleName
 */

const gvlid = 91;
/**
 * @typedef CriteoIdSystemModuleName
 */
const bidderCode = 'criteo';
export const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: bidderCode });

const bididStorageKey = 'cto_bidid';
const bundleStorageKey = 'cto_bundle';
const dnaBundleStorageKey = 'cto_dna_bundle';
const cookiesMaxAge = 13 * 30 * 24 * 60 * 60 * 1000;

const STORAGE_TYPE_LOCALSTORAGE = 'html5';
const STORAGE_TYPE_COOKIES = 'cookie';

const pastDateString = new Date(0).toString();

function normalizeBidId(value) {
  let bidId = value;
  let previousBidId;

  do {
    previousBidId = bidId;

    if (bidId && typeof bidId === 'object' && typeof bidId.criteoId === 'string') {
      bidId = bidId.criteoId;
    } else if (typeof bidId === 'string' && bidId.trim().charAt(0) === '{') {
      try {
        const parsedBidId = JSON.parse(bidId);
        if (parsedBidId && typeof parsedBidId.criteoId === 'string') {
          bidId = parsedBidId.criteoId;
        } else {
          return bidId;
        }
      } catch (error) {
        break;
      }
    } else {
      break;
    }
  } while (bidId !== previousBidId);

  return typeof bidId === 'string' && bidId ? bidId : undefined;
}

function extractProtocolHost(url, returnOnlyHost = false) {
  const parsedUrl = parseUrl(url, { noDecodeWholeURL: true });
  return returnOnlyHost
    ? `${parsedUrl.hostname}`
    : `${parsedUrl.protocol}://${parsedUrl.hostname}${parsedUrl.port ? ':' + parsedUrl.port : ''}/`;
}

function getFromStorage(submoduleConfig, key) {
  if (submoduleConfig?.storage?.type === STORAGE_TYPE_LOCALSTORAGE) {
    return storage.getDataFromLocalStorage(key);
  } else if (submoduleConfig?.storage?.type === STORAGE_TYPE_COOKIES) {
    return storage.getCookie(key);
  }

  return storage.getCookie(key) || storage.getDataFromLocalStorage(key);
}

function isServerSet(submoduleConfig) {
  return submoduleConfig?.storage?.serverSet === true;
}

/**
 * Whether the User ID module's copy of the ID is separate from the module's own keys, so that removing it leaves them
 * alone.
 */
function removesCoreCopy(submoduleConfig) {
  return ![bididStorageKey, bundleStorageKey, dnaBundleStorageKey].includes(submoduleConfig?.storage?.name);
}

function saveOnStorage(submoduleConfig, key, value, hostname) {
  if (key && value) {
    // counted from this write, not from when the module was loaded
    const expirationString = new Date(timestamp() + cookiesMaxAge).toString();
    const writeCookie = () => {
      if (!keepServerSetCookie(storage, submoduleConfig?.storage, key, value)) {
        setCookieOnAllDomains(key, value, expirationString, hostname, true);
      }
    };
    if (submoduleConfig?.storage?.type === STORAGE_TYPE_LOCALSTORAGE) {
      storage.setDataInLocalStorage(key, value);
    } else if (submoduleConfig?.storage?.type === STORAGE_TYPE_COOKIES) {
      writeCookie();
    } else {
      storage.setDataInLocalStorage(key, value);
      writeCookie();
    }
  }
}

function setCookieOnAllDomains(key, value, expiration, hostname, stopOnSuccess) {
  const subDomains = hostname.split('.');
  for (let i = 0; i < subDomains.length; ++i) {
    // Try to write the cookie on this subdomain (we want it to be stored only on the TLD+1)
    const domain = subDomains.slice(subDomains.length - i - 1, subDomains.length).join('.');

    try {
      storage.setCookie(key, value, expiration, null, '.' + domain);

      if (stopOnSuccess) {
        // Try to read the cookie to check if we wrote it
        const ck = storage.getCookie(key);
        if (ck && ck === value) {
          break;
        }
      }
    } catch (error) {

    }
  }
}

function deleteFromAllStorages(key, hostname) {
  setCookieOnAllDomains(key, '', pastDateString, hostname, true);
  storage.removeDataFromLocalStorage(key);
}

function getCriteoDataFromStorage(submoduleConfig) {
  return {
    bundle: getFromStorage(submoduleConfig, bundleStorageKey),
    dnaBundle: getFromStorage(submoduleConfig, dnaBundleStorageKey),
    bidId: normalizeBidId(getFromStorage(submoduleConfig, bididStorageKey)),
  };
}

function buildCriteoUsersyncUrl(topUrl, domain, bundle, dnaBundle, areCookiesWriteable, isLocalStorageWritable, isPublishertagPresent) {
  let url = 'https://gum.criteo.com/sid/json?origin=prebid' +
    `${topUrl ? '&topUrl=' + encodeURIComponent(topUrl) : ''}` +
    `${domain ? '&domain=' + encodeURIComponent(domain) : ''}` +
    `${bundle ? '&bundle=' + encodeURIComponent(bundle) : ''}` +
    `${dnaBundle ? '&info=' + encodeURIComponent(dnaBundle) : ''}` +
    `${areCookiesWriteable ? '&cw=1' : ''}` +
    `${isPublishertagPresent ? '&pbt=1' : ''}` +
    `${isLocalStorageWritable ? '&lsw=1' : ''}`;

  const usPrivacyString = uspDataHandler.getConsentData();
  if (usPrivacyString) {
    url = url + `&us_privacy=${encodeURIComponent(usPrivacyString)}`;
  }

  const gdprConsent = gdprDataHandler.getConsentData();
  if (gdprConsent) {
    url = url + `${gdprConsent.consentString ? '&gdprString=' + encodeURIComponent(gdprConsent.consentString) : ''}`;
    url = url + `&gdpr=${gdprConsent.gdprApplies === true ? 1 : 0}`;
  }

  const gppConsent = gppDataHandler.getConsentData();
  if (gppConsent) {
    url = url + `${gppConsent.gppString ? '&gpp=' + encodeURIComponent(gppConsent.gppString) : ''}`;
    url = url + `${gppConsent.applicableSections ? '&gpp_sid=' + encodeURIComponent(gppConsent.applicableSections) : ''}`;
  }

  return url;
}

function callSyncPixel(submoduleConfig, domain, pixel) {
  if (pixel.writeBundleInStorage && pixel.bundlePropertyName && pixel.storageKeyName) {
    ajax(
      pixel.pixelUrl,
      {
        success: response => {
          if (response) {
            const jsonResponse = safeJSONParse(response);
            if (!isPlainObject(jsonResponse)) {
              logError(`criteoIdSystem: invalid sync pixel response`);
              return;
            }
            if (jsonResponse[pixel.bundlePropertyName]) {
              saveOnStorage(submoduleConfig, pixel.storageKeyName, jsonResponse[pixel.bundlePropertyName], domain);
            }
          }
        },
        error: error => {
          logError(`criteoIdSystem: unable to sync user id`, error);
        }
      },
      undefined,
      { method: 'GET', withCredentials: true }
    );
  } else {
    triggerPixel(pixel.pixelUrl);
  }
}

function callCriteoUserSync(submoduleConfig, parsedCriteoData, callback) {
  // with serverSet the module manages storage, so an empty result would clear the ID: keep the stored one instead
  const keptBidId = isServerSet(submoduleConfig) ? parsedCriteoData.bidId : undefined;
  // as in saveOnStorage: "html5" is localStorage only, "cookie" is cookies only, anything else (no storage,
  // "cookie&html5", "html5&cookie") is both
  const cw = submoduleConfig?.storage?.type !== STORAGE_TYPE_LOCALSTORAGE && storage.cookiesAreEnabled();
  const lsw = submoduleConfig?.storage?.type !== STORAGE_TYPE_COOKIES && storage.localStorageIsEnabled();
  const refererInfo = getRefererInfo(activityParams(MODULE_TYPE_UID, bidderCode));
  const topUrl = extractProtocolHost(refererInfo.page);
  // TODO: should domain really be extracted from the current frame?
  // empty when the frame has no URL to read a hostname from (e.g. a redacted about:blank or srcdoc frame)
  const domain = refererInfo.frameLocation ? extractProtocolHost(refererInfo.frameLocation, true) : '';
  const isPublishertagPresent = typeof criteo_pubtag !== 'undefined'; // eslint-disable-line camelcase

  const url = buildCriteoUsersyncUrl(
    topUrl,
    domain,
    parsedCriteoData.bundle,
    parsedCriteoData.dnaBundle,
    cw,
    lsw,
    isPublishertagPresent
  );

  const callbacks = {
    success: response => {
      const jsonResponse = safeJSONParse(response);
      if (!isPlainObject(jsonResponse)) {
        // An unreadable reply says nothing about the user: keep stored IDs and resolve without one.
        logError(`criteoIdSystem: invalid user sync response`);
        callback(keptBidId);
        return;
      }

      if (jsonResponse.pixels) {
        jsonResponse.pixels.forEach(pixel => callSyncPixel(submoduleConfig, domain, pixel));
      }

      if (jsonResponse.acwsUrl) {
        const urlsToCall = typeof jsonResponse.acwsUrl === 'string' ? [jsonResponse.acwsUrl] : jsonResponse.acwsUrl;
        urlsToCall.forEach(url => triggerPixel(url));
      } else if (jsonResponse.bundle) {
        saveOnStorage(submoduleConfig, bundleStorageKey, jsonResponse.bundle, domain);
      }

      if (jsonResponse.bidId) {
        saveOnStorage(submoduleConfig, bididStorageKey, jsonResponse.bidId, domain);
        callback(jsonResponse.bidId);
      } else {
        deleteFromAllStorages(bididStorageKey, domain);
        callback();
      }
    },
    error: error => {
      logError(`criteoIdSystem: unable to sync user id`, error);
      callback(keptBidId);
    }
  };

  ajax(url, callbacks, undefined, { method: 'GET', contentType: 'application/json', withCredentials: true });
}

/** @type {IdProviderSpec<CriteoIdSystemModuleName>} */
export const criteoIdSubmodule = {
  /**
   * used to link submodule with config
   * @type {CriteoIdSystemModuleName}
   */
  name: bidderCode,
  gvlid: gvlid,
  /**
   * decode the stored id value for passing to bid requests
   * @function
   * @returns {{criteoId: string} | undefined}
   */
  decode(bidId) {
    const normalizedBidId = normalizeBidId(bidId);
    return normalizedBidId ? { criteoId: normalizedBidId } : undefined;
  },
  /**
   * get the Criteo Id from local storages and initiate a new user sync
   * @function
   * @param {SubmoduleConfig} [submoduleConfig]
   * @param {ConsentData} [consentData]
   * @param {*} [storedId]
   * @param {IdHandle} [handle]
   * @returns {{id: string | undefined, callback: function}}
   */
  getId(submoduleConfig, consentData, storedId, handle) {
    // With serverSet (which needs a `storage` block) the User ID module keeps no copy of the ID, so it calls getId on
    // every page view, as it does without `storage`. A copy it stored before serverSet was enabled is removed, unless
    // it is stored under one of the module's own keys.
    if (isServerSet(submoduleConfig) && handle) {
      if (removesCoreCopy(submoduleConfig) && handle.get() != null) {
        handle.remove();
      } else {
        handle.manage();
      }
    }
    const localData = getCriteoDataFromStorage(submoduleConfig);

    const result = (callback) => callCriteoUserSync(submoduleConfig, localData, callback);

    return {
      id: localData.bidId,
      callback: result
    };
  },
  /**
   * Invoked instead of getId when the User ID module holds a current copy of the ID, which it does not keep with
   * `storage.serverSet`. With `storage.serverSet`, removes that copy, without a request, so that getId runs on the
   * next page view.
   * @function
   * @param {SubmoduleConfig} submoduleConfig
   * @param {ConsentData} consentData
   * @param {*} storedId - The User ID module's copy of the ID
   * @param {IdHandle} [handle]
   * @returns {{id: string} | undefined}
   */
  extendId(submoduleConfig, consentData, storedId, handle) {
    if (isServerSet(submoduleConfig) && removesCoreCopy(submoduleConfig) && handle) {
      handle.remove();
      return { id: storedId };
    }
  },
  eids: {
    'criteoId': {
      source: 'criteo.com',
      atype: 1
    },
  }
};

submodule('userId', criteoIdSubmodule);
