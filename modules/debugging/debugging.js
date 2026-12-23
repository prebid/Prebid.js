import { makebidInterceptor } from './bidInterceptor.js';
import { makePbsInterceptor } from './pbsInterceptor.js';
import { addHooks, removeHooks } from './legacy.js';
import { configureFpdValidation, startAuctionFpdValidationHook } from './fpdValidation.js';
import { bidderCapacityHook, configureCapacityDiagnostics, pbsCapacityHook } from './capacityDiagnostics.js';

/**
 * @typedef {import('./debuggingModule.d.ts').DebugModuleConfiguration} DebugModuleConfiguration
 */

const interceptorHooks = [];
let bidInterceptor;
let enabled = false;

/**
 * @param {DebugModuleConfiguration} debugConfig Configuration of the debug module
 */
function enableDebugging(debugConfig, { fromSession = false, config, hook, logger }) {
  config.setConfig({ debug: true });
  bidInterceptor.updateConfig(debugConfig);
  resetHooks(true);
  // also enable "legacy" overrides
  removeHooks({ hook });
  addHooks(debugConfig, { hook, logger });
  if (!enabled) {
    enabled = true;
    logger.logMessage(`Debug overrides enabled${fromSession ? ' from session' : ''}`);
  }
}

export function disableDebugging({ hook, logger }) {
  bidInterceptor.updateConfig(({}));
  resetHooks(false);
  // also disable "legacy" overrides
  removeHooks({ hook });
  if (enabled) {
    enabled = false;
    logger.logMessage('Debug overrides disabled');
  }
}

// eslint-disable-next-line no-restricted-properties
function saveDebuggingConfig(debugConfig, { sessionStorage = window.sessionStorage, DEBUG_KEY, utils } = {}) {
  const { deepClone } = utils;
  if (!debugConfig.enabled) {
    try {
      sessionStorage.removeItem(DEBUG_KEY);
    } catch (e) {
    }
  } else {
    if (debugConfig.intercept) {
      debugConfig = deepClone(debugConfig);
      debugConfig.intercept = bidInterceptor.serializeConfig(debugConfig.intercept);
    }
    try {
      sessionStorage.setItem(DEBUG_KEY, JSON.stringify(debugConfig));
    } catch (e) {
    }
  }
}

// eslint-disable-next-line no-restricted-properties
export function getConfig(debugging, { getStorage = () => window.sessionStorage, DEBUG_KEY, config, hook, logger, utils } = {}) {
  if (debugging == null) return;
  let sessionStorage;
  try {
    sessionStorage = getStorage();
  } catch (e) {
    logger.logError(`sessionStorage is not available: debugging configuration will not persist on page reload`, e);
  }
  if (sessionStorage != null) {
    saveDebuggingConfig(debugging, { sessionStorage, DEBUG_KEY, utils });
  }
  if (!debugging.enabled) {
    disableDebugging({ hook, logger });
  } else {
    enableDebugging(debugging, { config, hook, logger });
  }
}

export function sessionLoader({ DEBUG_KEY, storage, config, hook, logger }) {
  let overrides;
  try {
    // eslint-disable-next-line no-restricted-properties
    storage = storage || window.sessionStorage;
    overrides = JSON.parse(storage.getItem(DEBUG_KEY));
  } catch (e) {
  }
  if (overrides) {
    enableDebugging(overrides, { fromSession: true, config, hook, logger });
  }
}

function resetHooks(enable) {
  interceptorHooks.forEach(([getHookFn, interceptor]) => {
    getHookFn().getHooks({ hook: interceptor }).remove();
  });
  if (enable) {
    interceptorHooks.forEach(([getHookFn, interceptor]) => {
      getHookFn().before(interceptor);
    });
  }
}

function registerBidInterceptor(getHookFn, interceptor) {
  const interceptBids = (...args) => bidInterceptor.intercept(...args);
  interceptorHooks.push([getHookFn, function (next, ...args) {
    interceptor(next, interceptBids, ...args);
  }]);
}

export function makeBidderBidInterceptor({ utils }) {
  const { delayExecution } = utils;
  return function bidderBidInterceptor(next, interceptBids, spec, bids, bidRequest, ajax, wrapCallback, cbs) {
    const done = delayExecution(cbs.onCompletion, 2);
    ({ bids, bidRequest } = interceptBids({
      bids,
      bidRequest,
      addBid: wrapCallback(cbs.onBid),
      done
    }));
    if (bids.length === 0) {
      cbs.onResponse?.({}); // trigger onResponse so that the bidder may be marked as "timely" if necessary
      done();
    } else {
      next(spec, bids, bidRequest, ajax, wrapCallback, { ...cbs, onCompletion: done });
    }
  };
}

export function install({ DEBUG_KEY, config, hook, createBid, logger, utils, BANNER, NATIVE, VIDEO, Renderer, getPubcidOptout = () => false }) {
  configureFpdValidation({ getOptout: getPubcidOptout, utils, logger });
  const BidInterceptor = makebidInterceptor({ utils, BANNER, NATIVE, VIDEO, Renderer });
  bidInterceptor = new BidInterceptor({ logger });
  const pbsBidInterceptor = makePbsInterceptor({ createBid, utils });
  registerBidInterceptor(() => hook.get('processBidderRequests'), makeBidderBidInterceptor({ utils }));
  registerBidInterceptor(() => hook.get('processPBSRequest'), pbsBidInterceptor);
  hook.get('startAuction').before(startAuctionFpdValidationHook);
  configureCapacityDiagnostics({ logger });
  interceptorHooks.push(
    [() => hook.get('processBidderRequests'), bidderCapacityHook],
    [() => hook.get('processPBSRequest'), pbsCapacityHook],
  );
  sessionLoader({ DEBUG_KEY, config, hook, logger });
  config.getConfig('debugging', ({ debugging }) => getConfig(debugging, { DEBUG_KEY, config, hook, logger, utils }), { init: true });
}
