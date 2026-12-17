/**
 * This module adds Optimera as a Real-Time Data provider to Prebid.
 * It fetches targeting scores from Optimera’s service and injects them into:
 * - ORTB2 impression-level objects (`ortb2Imp.ext.data.optimera`)
 * - Legacy key-value targeting returned via `getTargetingData`
 *
 * @module modules/optimeraRtdProvider
 * @requires module:modules/realTimeData
 */

/**
 * @typedef {import('./optimeraRtdProvider.d.ts').OptimeraRtdParams} ModuleParams
 */

import { logInfo, logError, logWarn, mergeDeep } from '../src/utils.js';
import { submodule } from '../src/hook.js';
import { ajaxBuilder } from '../src/ajax.js';
import { loadExternalScript } from '../src/adloader.js';
import { MODULE_TYPE_RTD } from '../src/activities/modules.js';
import { activityParams } from '../src/activities/activityParams.js';
import { getRefererInfo } from '../src/refererDetection.js';

/**
 * @typedef {import('../modules/rtdModule/index.js').RtdSubmodule} RtdSubmodule
 */

// Exposed so tests can stub the ajax dependency.
export const dep = {
  ajaxBuilder,
};

/** @type {ModuleParams} */
let _moduleParams = {};

// Default key name used in legacy targeting
/** @type {string} */
export let optimeraKeyName = 'hb_deal_optimera';

/** @type {Object<string, string>} */
export const scoresBaseURL = {
  v0: 'https://dyv1bugovvq1g.cloudfront.net/',
};

/** @type {string} */
export let scoresURL;

/** @type {string} */
export let clientID;

/** @type {string} */
export let device = 'default';

/** @type {string} */
export let apiVersion = 'v0';

/** @type {string} */
export let transmitWithBidRequests = 'allow';

/** Base URL for the optional Optimera oPS script. @type {string} */
export const opsBaseURL = 'https://d15kdpgjg3unno.cloudfront.net/oPS.js';

/** Whether the oPS script should be requested. @type {boolean} */
export let callOPS = false;

/** @type {Object<string, any>} */
export let optimeraTargeting = {};

const SUBMODULE_NAME = 'optimeraRTD';

/** @type {RtdSubmodule} */
export const optimeraSubmodule = {
  name: SUBMODULE_NAME,
  init: init,
  getBidRequestData: fetchScores,
  getTargetingData: returnTargetingData,
};

/**
 * Initializes the module with publisher-provided params.
 * @param {{params: ModuleParams}} moduleConfig
 * @returns {boolean}
 */
export function init(moduleConfig) {
  _moduleParams = moduleConfig.params;
  if (_moduleParams && _moduleParams.clientID) {
    clientID = _moduleParams.clientID;
    if (_moduleParams.optimeraKeyName) optimeraKeyName = _moduleParams.optimeraKeyName;
    if (_moduleParams.device) device = _moduleParams.device;
    if (_moduleParams.apiVersion) {
      if (_moduleParams.apiVersion === 'v1') {
        logWarn('Optimera RTD apiVersion "v1" is no longer supported and has been removed. Falling back to "v0".');
        apiVersion = 'v0';
      } else {
        apiVersion = (_moduleParams.apiVersion === 'v0') ? _moduleParams.apiVersion : 'v0';
      }
    }
    if (_moduleParams.transmitWithBidRequests) {
      transmitWithBidRequests = _moduleParams.transmitWithBidRequests;
    }
    callOPS = _moduleParams.callOPS === true || _moduleParams.callOPS === 'true';
    if (callOPS) {
      loadOPS();
    }
    return true;
  }
  logError('Optimera clientID is missing in the Optimera RTD configuration.');
  return false;
}

/**
 * Requests the optional Optimera oPS script and appends it to the document body.
 * Only called when the `callOPS` param is set to true.
 * @returns {HTMLScriptElement|undefined}
 */
export function loadOPS() {
  if (!clientID) {
    logError('Client ID is not set for the Optimera RTDM. Please set the client id properly or contact Optimera for assistance.');
    return;
  }
  const opsURL = `${opsBaseURL}?cid=${encodeURIComponent(clientID)}`;
  const script = loadExternalScript(opsURL, MODULE_TYPE_RTD, 'optimeraRTD', undefined, undefined, {
    id: 'optimera-ops',
    'data-cid': clientID,
  });
  // loadExternalScript inserts the tag into the head; the oPS script is meant to
  // live on the body, so move it there once the body is available.
  if (script) {
    if (document.body) {
      document.body.appendChild(script);
    } else {
      document.addEventListener('DOMContentLoaded', () => document.body?.appendChild(script), { once: true });
    }
  }
  return script;
}

/**
 * Builds the URL for the score file based on config and location.
 */
export function setScoresURL() {
  // the host and path of the frame Prebid runs in; you may prefer refererInfo.page || refererInfo.topmostLocation (the page)
  let optimeraHost, optimeraPathName;
  try {
    ({ host: optimeraHost, pathname: optimeraPathName } = new URL(getRefererInfo(activityParams(MODULE_TYPE_RTD, SUBMODULE_NAME)).frameLocation));
  } catch (e) {
    // no frame URL to look up scores for (e.g. an about:blank frame with page detail reduced)
    return false;
  }
  const baseUrl = scoresBaseURL[apiVersion] || scoresBaseURL.v0;

  const encoded = encodeURIComponent(`${optimeraHost}${optimeraPathName}`)
    .replaceAll('%2F', '/')
    .replaceAll('%20', '+');
  const newScoresURL = `${baseUrl}${clientID}/${encoded}.js`;

  if (scoresURL !== newScoresURL) {
    scoresURL = newScoresURL;
    return true;
  } else {
    return false;
  }
}

/**
 * Called by Prebid before auction. Fetches Optimera scores and injects into ORTB2.
 * @param {object} reqBidsConfigObj
 * @param {function} callback
 * @param {object} config
 * @param {object} userConsent
 */
export function fetchScores(reqBidsConfigObj, callback, config, userConsent) {
  // If setScoresURL returns false, no need to re-fetch the score file
  if (!setScoresURL()) {
    callback();
    return;
  }
  // Else, fetch the score file
  const ajax = dep.ajaxBuilder();
  ajax(scoresURL, {
    success: (res, req) => {
      if (req.status === 200) {
        try {
          setScores(res);
          if (transmitWithBidRequests === 'allow') {
            injectOrtbScores(reqBidsConfigObj);
          }
          callback();
        } catch (err) {
          logError('Unable to parse Optimera Score File.', err);
          callback();
        }
      } else if (req.status === 403) {
        logError('Unable to fetch the Optimera Score File - 403');
        callback();
      }
    },
    error: () => {
      logError('Unable to fetch the Optimera Score File.');
      callback();
    }
  });
}

/**
 * Parses Optimera score file and updates global and window-scoped values.
 * @param {string} result
 */
export function setScores(result) {
  let scores = {};
  try {
    scores = JSON.parse(result);
    let pagelevel;
    if (scores.pagelevel) {
      pagelevel = scores.pagelevel;
    }
    if (device !== 'default' && scores.device && scores.device[device]) {
      scores = scores.device[device];
    }
    logInfo(scores);
    // Store globally for debug/legacy/measurement script access
    window.optimera = window.optimera || {};
    window.optimera.data = window.optimera.data || {};
    window.optimera.insights = window.optimera.insights || {};
    window.optimera.pagelevel = window.optimera.pagelevel || [];
    Object.keys(scores).forEach((key) => {
      if (key !== 'insights') {
        window.optimera.data[key] = scores[key];
      }
    });
    if (scores.insights) {
      window.optimera.insights = scores.insights;
    }
    if (pagelevel !== undefined) {
      window.optimera.pagelevel = pagelevel;
    }
  } catch (e) {
    logError('Optimera score file could not be parsed.');
  }

  optimeraTargeting = scores;
}

/**
 * Injects ORTB2 slot-level targeting into adUnits[].ortb2Imp.ext.data.optimera
 * @param {object} reqBidsConfigObj
 */
export function injectOrtbScores(reqBidsConfigObj) {
  reqBidsConfigObj.adUnits.forEach((adUnit) => {
    const auCode = adUnit.code;
    adUnit.ortb2Imp = adUnit.ortb2Imp || {};
    adUnit.ortb2Imp.ext = adUnit.ortb2Imp.ext || {};
    adUnit.ortb2Imp.ext.data = adUnit.ortb2Imp.ext.data || {};
    // Example structure of optimeraTargeting[auCode] and assorted comma separated scoring data:
    // optimeraTargeting['some-div']:
    // {
    //   Z,
    //   A1,
    //   L_123,
    //   0.10,
    // }
    if (auCode && optimeraTargeting[auCode]) {
      mergeDeep(adUnit.ortb2Imp.ext.data, {
        optimera: optimeraTargeting[auCode]
      });
    }
  });
}

/**
 * Provides legacy KVP-based targeting using hb_deal_optimera or a custom key
 * @param {Array<string>} adUnits
 * @returns {Object<string, Object<string, Array<string>>>}
 */
export function returnTargetingData(adUnits) {
  const targeting = {};
  try {
    adUnits.forEach((adUnit) => {
      if (optimeraTargeting[adUnit]) {
        targeting[adUnit] = {};
        targeting[adUnit][optimeraKeyName] = [optimeraTargeting[adUnit]];
      }
    });
  } catch (err) {
    logError('Optimera RTD targeting error', err);
  }
  return targeting;
}

// Register the RTD module with Prebid core
submodule('realTimeData', optimeraSubmodule);
