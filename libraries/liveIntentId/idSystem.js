/**
 * This module adds LiveIntentId to the User ID module.
 * The {@link module:modules/userId} module is required.
 * @module modules/idSystem
 * @requires module:modules/userId
 */
import { triggerPixel, logError } from '../../src/utils.js';
import { qualifiedAjaxBuilder } from '../../src/ajax.js';
import { gdprDataHandler, uspDataHandler, gppDataHandler } from '../../src/adapterManager.js';
import { submodule } from '../../src/hook.js';
import { LiveConnect } from 'live-connect-js'; // eslint-disable-line prebid/validate-imports
import { getStorageManager } from '../../src/storageManager.js';
import { MODULE_TYPE_UID } from '../../src/activities/modules.js';
import { isActivityAllowed } from '../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from '../../src/activities/activities.js';
import { activityParams } from '../../src/activities/activityParams.js';
import { getHomePage } from '../../src/activities/redactor.js';
import { DEFAULT_AJAX_TIMEOUT, MODULE_NAME, composeResult, eids, GVLID, DEFAULT_DELAY, PRIMARY_IDS, parseRequestedAttributes, makeSourceEventToSend, setUpTreatment } from './shared.js';

/**
 * @typedef {import('../../modules/userId/index.js').Submodule} Submodule
 * @typedef {import('../../modules/userId/index.js').SubmoduleConfig} SubmoduleConfig
 * @typedef {import('../../modules/userId/index.js').IdResponse} IdResponse
 * @typedef {import('../../modules/userId/spec.js').IdProviderSpec} IdProviderSpec
 * @typedef {import('../../modules/liveIntentIdSystem.d.ts').LiveIntentIdSystemModuleName} LiveIntentIdSystemModuleName
 */

const EVENTS_TOPIC = 'pre_lips';

export const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: MODULE_NAME });

const DEFAULT_COLLECTOR_URL = 'https://rp.liadm.com';
// collector query parameters that carry the page URL, the referrer or page content, other than `pu`
const COLLECTOR_PAGE_DETAIL_PARAMS = ['pu_rp', 'pu_rqp', 'refr', 'c'];

/**
 * `url` as it may be sent: when `transmitPageDetail` is denied to this module, a collector event
 * (`<collectorUrl>/j` or `<collectorUrl>/p`) reports the site's home page as the page URL (`pu`),
 * without the referrer, the page URL details or page content. Other URLs are returned unchanged.
 */
export function redactCollectorUrl(url, collectorUrl = DEFAULT_COLLECTOR_URL) {
  if (typeof url !== 'string' || isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, activityParams(MODULE_TYPE_UID, MODULE_NAME))) {
    return url;
  }
  const queryStart = url.indexOf('?');
  const endpoint = queryStart === -1 ? url : url.slice(0, queryStart);
  if (![`${collectorUrl}/j`, `${collectorUrl}/p`].includes(endpoint)) {
    return url;
  }
  // the other parameters are kept exactly as encoded by live-connect
  const params = (queryStart === -1 ? '' : url.slice(queryStart + 1)).split('&').flatMap(param => {
    const [key, value = ''] = param.split(/=(.*)/s);
    if (COLLECTOR_PAGE_DETAIL_PARAMS.includes(key)) return [];
    if (key !== 'pu') return [param];
    let homePage = null;
    try {
      homePage = getHomePage(decodeURIComponent(value));
    } catch (e) {
      // not a decodable URL; sent without a page URL
    }
    return homePage ? [`pu=${encodeURIComponent(homePage)}`] : [];
  });
  return `${endpoint}?${params.join('&')}`;
}

function makeCalls(collectorUrl) {
  return {
    ajaxGet: (url, onSuccess, onError, timeout, headers) => {
      qualifiedAjaxBuilder(MODULE_TYPE_UID, MODULE_NAME, timeout)(
        redactCollectorUrl(url, collectorUrl),
        {
          success: onSuccess,
          error: onError
        },
        undefined,
        {
          method: 'GET',
          withCredentials: true,
          customHeaders: headers
        }
      );
    },
    pixelGet: (url, onload) => triggerPixel(redactCollectorUrl(url, collectorUrl), onload)
  };
}

let eventFired = false;
let liveConnect = null;

/**
 * This function is used in tests.
 */
export function reset() {
  if (window && window.liQ_instances) {
    window.liQ_instances.forEach(i => i.eventBus.off(EVENTS_TOPIC, setEventFiredFlag));
    window.liQ_instances = [];
  }
  liveIntentIdSubmodule.setModuleMode(null);
  eventFired = false;
  liveConnect = null;
}

/**
 * This function is used in tests.
 */
export function setEventFiredFlag() {
  eventFired = true;
}

function parseLiveIntentCollectorConfig(collectConfig) {
  const config = {};
  collectConfig = collectConfig || {};
  collectConfig.appId && (config.appId = collectConfig.appId);
  collectConfig.fpiStorageStrategy && (config.storageStrategy = collectConfig.fpiStorageStrategy);
  collectConfig.fpiExpirationDays && (config.expirationDays = collectConfig.fpiExpirationDays);
  collectConfig.collectorUrl && (config.collectorUrl = collectConfig.collectorUrl);
  config.ajaxTimeout = collectConfig.ajaxTimeout || DEFAULT_AJAX_TIMEOUT;
  return config;
}

/**
 * Create requestedAttributes array to pass to LiveConnect.
 * @function
 * @param {Object} overrides - object with boolean values that will override defaults { 'foo': true, 'bar': false }
 * @returns {Array}
 */

function initializeLiveConnect(configParams) {
  if (liveConnect) {
    return liveConnect;
  }

  configParams = configParams || {};

  const publisherId = configParams.publisherId || 'any';
  const identityResolutionConfig = {
    publisherId: publisherId,
    requestedAttributes: parseRequestedAttributes(configParams.requestedAttributesOverrides),
    extraAttributes: {
      ipv4: configParams.ipv4,
      ipv6: configParams.ipv6
    }
  };
  if (configParams.url) {
    identityResolutionConfig.url = configParams.url;
  };

  identityResolutionConfig.ajaxTimeout = configParams.ajaxTimeout || DEFAULT_AJAX_TIMEOUT;

  const liveConnectConfig = parseLiveIntentCollectorConfig(configParams.liCollectConfig);

  if (!liveConnectConfig.appId && configParams.distributorId) {
    liveConnectConfig.distributorId = configParams.distributorId;
    identityResolutionConfig.source = configParams.distributorId;
  } else {
    identityResolutionConfig.source = configParams.partner || 'prebid';
  }

  liveConnectConfig.wrapperName = 'prebid';
  liveConnectConfig.trackerVersion = '$prebid.version$';
  liveConnectConfig.identityResolutionConfig = identityResolutionConfig;
  liveConnectConfig.identifiersToResolve = configParams.identifiersToResolve || [];
  liveConnectConfig.fireEventDelay = configParams.fireEventDelay;

  const usPrivacyString = uspDataHandler.getConsentData();
  if (usPrivacyString) {
    liveConnectConfig.usPrivacyString = usPrivacyString;
  }
  const gdprConsent = gdprDataHandler.getConsentData();
  if (gdprConsent) {
    liveConnectConfig.gdprApplies = gdprConsent.gdprApplies;
    liveConnectConfig.gdprConsent = gdprConsent.consentString;
  }
  const gppConsent = gppDataHandler.getConsentData();
  if (gppConsent) {
    liveConnectConfig.gppString = gppConsent.gppString;
    liveConnectConfig.gppApplicableSections = gppConsent.applicableSections;
  }
  // The second param is the storage object, LS & Cookie manipulation uses PBJS.
  // The third param is the ajax and pixel object, the AJAX and pixel use PBJS.
  liveConnect = liveIntentIdSubmodule.getInitializer()(liveConnectConfig, storage, makeCalls(liveConnectConfig.collectorUrl ?? DEFAULT_COLLECTOR_URL));

  const sourceEvent = makeSourceEventToSend(configParams);
  if (sourceEvent != null) {
    liveConnect.push(sourceEvent);
  }
  return liveConnect;
}

function tryFireEvent() {
  if (!eventFired && liveConnect) {
    const eventDelay = liveConnect.config.fireEventDelay || DEFAULT_DELAY;
    setTimeout(() => {
      const instances = window.liQ_instances;
      instances.forEach(i => i.eventBus.once(EVENTS_TOPIC, setEventFiredFlag));
      if (!eventFired && liveConnect) {
        liveConnect.fire();
      }
    }, eventDelay);
  }
}

/** @type {IdProviderSpec<LiveIntentIdSystemModuleName>} */
export const liveIntentIdSubmodule = {
  moduleMode: '$$LIVE_INTENT_MODULE_MODE$$',
  /**
   * Used to link submodule with config.
   * @type {LiveIntentIdSystemModuleName}
   */
  name: MODULE_NAME,
  gvlid: GVLID,
  setModuleMode(mode) {
    this.moduleMode = mode;
  },
  getInitializer() {
    return (liveConnectConfig, storage, calls) => LiveConnect(liveConnectConfig, storage, calls, this.moduleMode);
  },

  /**
   * Decode the stored id value for passing to bid requests.
   * Note that lipb object is a wrapper for everything, and
   * internally it could contain more data other than `lipbid`
   * (e.g. `segments`) depending on the `partner` and `publisherId`
   * params.
   * @function
   * @param {{unifiedId:string}} value
   * @param {SubmoduleConfig|undefined} config
   * @returns {{lipb:Object}}
   */
  decode(value, config) {
    const configParams = (config && config.params) || {};
    setUpTreatment(configParams);

    if (!liveConnect) {
      initializeLiveConnect(configParams);
    }
    tryFireEvent();

    return composeResult(value, configParams);
  },

  /**
   * Performs action to obtain id and return a value in the callback's response argument.
   * @function
   * @param {SubmoduleConfig} [config]
   * @returns {IdResponse|undefined}
   */
  getId(config) {
    const configParams = (config && config.params) || {};
    setUpTreatment(configParams);

    const liveConnect = initializeLiveConnect(configParams);
    if (!liveConnect) {
      return;
    }
    tryFireEvent();
    const result = function(callback) {
      liveConnect.resolve(
        response => {
          callback(response);
        },
        error => {
          logError(`${MODULE_NAME}: ID fetch encountered an error: `, error);
          callback();
        }
      );
    };

    return { callback: result };
  },
  primaryIds: PRIMARY_IDS,
  eids
};

submodule('userId', liveIntentIdSubmodule);
