/**
 * This module adds lockr AIM ID support to the User ID module
 * The {@link module:modules/userId} module is required.
 * @module modules/lockrAIMIdSystem
 * @requires module:modules/userId
 */

import { submodule } from '../src/hook.js';
import { ajax } from '../src/ajax.js';
import { logInfo, logWarn } from '../src/utils.js';
import { getStorageManager } from '../src/storageManager.js';
import { MODULE_TYPE_UID } from '../src/activities/modules.js';

/**
 * @typedef {import('../modules/userId/index.js').Submodule} Submodule
 * @typedef {import('../modules/userId/index.js').SubmoduleConfig} SubmoduleConfig
 * @typedef {import('../modules/userId/index.js').ConsentData} ConsentData
 * @typedef {import('../modules/userId/index.js').lockrAIMId} lockrAIMId
 */

const MODULE_NAME = 'lockrAIMId';
const LOG_PRE_FIX = 'lockr-AIM: ';

const AIM_PROD_URL = 'https://identity.loc.kr';

export const lockrAIMCodeVersion = '1.0';

export const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: MODULE_NAME });

function createLogger(logger, prefix) {
  return function (...strings) {
    logger(prefix + ' ', ...strings);
  };
}

const _logInfo = createLogger(logInfo, LOG_PRE_FIX);
const _logWarn = createLogger(logWarn, LOG_PRE_FIX);

/** @type {Submodule} */
export const lockrAIMSubmodule = {
  /**
   * used to link submodule with config
   * @type {string}
   */
  name: MODULE_NAME,

  init() {
    _logInfo('lockrAIM Initialization complete');
  },

  /**
   * performs action to obtain id and return a value.
   * @function
   * @param {SubmoduleConfig} [config]
   * @param {ConsentData|undefined} consentData
   * @returns {{callback: function(function(): void): void}|undefined}
   */
  getId(config, consentData) {
    if (consentData?.gdpr?.gdprApplies === true) {
      _logWarn('lockrAIM is not intended for use where GDPR applies. The lockrAIM module will not run');
      return undefined;
    }

    const gppConsent = consentData?.gpp;
    let gppString = '';
    if (gppConsent) {
      gppString = gppConsent.gppString;
    }
    const mappedConfig = {
      appID: config?.params?.appID,
      email: config?.params?.email,
      baseUrl: AIM_PROD_URL,
    };

    _logInfo('lockr AIM configurations loaded and mapped.', mappedConfig);
    if (!mappedConfig.appID || !mappedConfig.email) {
      return undefined;
    }
    const tokenGenerator = new LockrAIMApiClient(mappedConfig, _logInfo, _logWarn, storage, gppString);
    // started here rather than in the callback so the tokens are written as early as possible
    const request = tokenGenerator.generateToken();
    return {
      // lockr AIM has no ID of its own: it writes tokens for other ID modules to read
      callback(cb) {
        request.then(() => _logInfo('lockr AIM results generated')).finally(() => cb());
      }
    };
  }
};

let refresher = null;
let refreshTimer = null;

export function resetRefresher() {
  clearInterval(refreshTimer);
  refreshTimer = null;
  refresher = null;
}

function cookieExpiry(identityExpires) {
  const expiresMillis = Number(identityExpires);
  if (identityExpires == null || !Number.isFinite(expiresMillis) || expiresMillis <= Date.now()) {
    return undefined;
  }
  return new Date(expiresMillis).toUTCString();
}

class LockrAIMApiClient {
  static expiryDateKeys = [];
  static canRefreshToken = false;

  constructor(opts, logInfo, logWarn, prebidStorageManager, gppString) {
    this._baseUrl = opts.baseUrl;
    this._appID = opts.appID;
    this._email = opts.email;
    this._logInfo = logInfo;
    this._logWarn = logWarn;
    this._gppString = gppString;
    this.prebidStorageManager = prebidStorageManager;
    LockrAIMApiClient.expiryDateKeys = this.prebidStorageManager.getDataFromLocalStorage('lockr_expiry_keys') ? JSON.parse(this.prebidStorageManager.getDataFromLocalStorage('lockr_expiry_keys')) : [];
    this.initializeRefresher();
  }

  /**
   * @returns {Promise<void>} settles once the response has been handled; never rejects
   */
  generateToken(type = 'email', value) {
    const url = this._baseUrl + '/publisher/app/v1/identityLockr/generate-tokens';
    let resolvePromise;
    const promise = new Promise((resolve) => {
      resolvePromise = resolve;
    });
    const requestBody = {
      appID: this._appID,
      data: {
        type: type,
        value: value ?? this._email,
        gppString: this._gppString,
      }
    };
    this._logInfo('Sending the token generation request');
    ajax(url, {
      success: (responseText) => {
        try {
          const response = JSON.parse(responseText);
          LockrAIMApiClient.canRefreshToken = false;
          const token = response.lockrMappingToken;
          this.prebidStorageManager.setDataInLocalStorage('ilui', token);
          response.data.forEach(cookieitem => {
            const settings = cookieitem?.settings;
            this.prebidStorageManager.setDataInLocalStorage(`${cookieitem.key_name}_expiry`, cookieitem.identity_expires);
            if (!LockrAIMApiClient.expiryDateKeys.includes(`${cookieitem.key_name}_expiry`)) {
              LockrAIMApiClient.expiryDateKeys.push(`${cookieitem.key_name}_expiry`);
            }
            this.prebidStorageManager.setDataInLocalStorage('lockr_expiry_keys', JSON.stringify(LockrAIMApiClient.expiryDateKeys));
            if (!settings?.dropLocalStorage) {
              this.prebidStorageManager.setDataInLocalStorage(cookieitem.key_name, cookieitem.advertising_token);
            }
            if (!settings?.dropCookie) {
              const expires = cookieExpiry(cookieitem.identity_expires);
              if (expires) {
                this.prebidStorageManager.setCookie(cookieitem.key_name, cookieitem.advertising_token, expires);
              } else {
                this.prebidStorageManager.setCookie(cookieitem.key_name, cookieitem.advertising_token);
              }
            }
          });
          LockrAIMApiClient.canRefreshToken = true;
        } catch (_err) {
          this._logWarn('Could not process the token response', _err);
          LockrAIMApiClient.canRefreshToken = true;
        }
        resolvePromise();
      },
      error: (error) => {
        this._logWarn('Token request failed', error);
        resolvePromise();
      }
    }, JSON.stringify(requestBody), { method: 'POST', contentType: 'application/json;charset=UTF-8' });
    return promise;
  }

  initializeRefresher() {
    // one interval per page; it refreshes through the most recently created client
    refresher = this;
    if (refreshTimer != null) {
      return;
    }
    refreshTimer = setInterval(() => {
      const client = refresher;
      LockrAIMApiClient.expiryDateKeys.forEach(expiryItem => {
        const currentMillis = new Date().getTime();
        const dateMillis = client.prebidStorageManager.getDataFromLocalStorage(expiryItem);
        if (currentMillis > dateMillis && dateMillis !== null && client.prebidStorageManager.getDataFromLocalStorage('ilui') && LockrAIMApiClient.canRefreshToken) {
          client.generateToken('refresh', client.prebidStorageManager.getDataFromLocalStorage('ilui'));
        }
      });
    }, 1000);
  }
}

// Register submodule for userId
submodule('userId', lockrAIMSubmodule);
