// eslint-disable-next-line prebid/validate-imports
import { getCapacityRecommendation, getNextHopProtocol, resolveUrl } from '../../libraries/capacityUtils/capacityUtils.js';
import type { Logger } from '../../src/utils/logging.ts';

type PerformanceLike = Parameters<typeof getNextHopProtocol>[1];

let logger: Pick<Logger, 'logWarn' | 'logInfo'>;
let getPerformance: () => PerformanceLike = () => window.performance;
let defer: (fn: () => void) => void = (fn) => setTimeout(fn, 0);
const checked = new Set<string>();

export function configureCapacityDiagnostics({ logger: log, performance, schedule }: {
  logger?: Pick<Logger, 'logWarn' | 'logInfo'>;
  performance?: () => PerformanceLike;
  schedule?: (fn: () => void) => void;
} = {}) {
  if (log) logger = log;
  if (performance) getPerformance = performance;
  if (schedule) defer = schedule;
}

export function resetCapacityDiagnostics() {
  checked.clear();
}

type Source = {
  key: string;
  label: string;
  flag: string;
  alwaysHasCapacity: boolean | undefined;
};

/**
 * Log, once per source, when `alwaysHasCapacity` disagrees with the protocol `url` answered over.
 * An unknown protocol logs nothing and leaves the source to be checked on its next request.
 */
export function checkCapacityFlag({ key, label, flag, alwaysHasCapacity }: Source, url: string, since?: number) {
  if (checked.has(key)) return;
  const protocol = getNextHopProtocol(url, getPerformance(), since);
  if (protocol == null) return;
  checked.add(key);
  const origin = resolveUrl(url)?.origin ?? url;
  switch (getCapacityRecommendation(protocol, alwaysHasCapacity)) {
    case 'remove':
      logger?.logWarn(`${label} sets ${flag}, but ${origin} answered over ${protocol}. Browsers limit HTTP/1.x connections per origin and queue the rest, so it should not set ${flag}.`);
      break;
    case 'add':
      logger?.logInfo(`${label}: ${origin} answered over ${protocol}, so it could set ${flag}: true to skip the maxRequestsPerOrigin throttle.`);
      break;
  }
}

function afterResponse(callback, onDone: () => void) {
  const wrap = (fn) => typeof fn === 'function'
    ? function (...args) {
      onDone();
      return fn.apply(this, args);
    }
    : fn;
  if (typeof callback === 'function') return wrap(callback);
  if (callback != null && typeof callback === 'object') {
    return { ...callback, success: wrap(callback.success), error: wrap(callback.error) };
  }
  return callback;
}

/**
 * Wrap `ajax` so that each response schedules a capacity check against the URL it was sent to.
 * The resource timing entry is read after the response callback runs, and errors are swallowed:
 * this is a diagnostic and must never affect the request or the auction.
 */
export function withCapacityCheck(ajax, getSource: () => Source) {
  if (typeof ajax !== 'function') return ajax;
  return function (url, callback, ...rest) {
    let since;
    try {
      since = getPerformance()?.now?.();
    } catch (e) {
    }
    let done = false;
    const onDone = () => {
      if (done) return;
      done = true;
      defer(() => {
        try {
          checkCapacityFlag(getSource(), url, since);
        } catch (e) {
        }
      });
    };
    return ajax.call(this, url, afterResponse(callback, onDone), ...rest);
  };
}

export function bidderCapacityHook(next, spec, bids, bidderRequest, ajax, ...rest) {
  const bidderCode = bidderRequest?.bidderCode ?? spec?.code;
  next.call(this, spec, bids, bidderRequest, withCapacityCheck(ajax, () => ({
    key: `bidder:${bidderCode}`,
    label: `Bidder '${bidderCode}'`,
    flag: 'alwaysHasCapacity',
    alwaysHasCapacity: bidderRequest?.alwaysHasCapacity,
  })), ...rest);
}

export function pbsCapacityHook(next, s2sBidRequest, bidRequests, ajax, ...rest) {
  const s2sConfig = s2sBidRequest?.s2sConfig ?? {};
  const endpoint = s2sConfig.endpoint?.p1Consent ?? s2sConfig.endpoint?.noP1Consent ?? s2sConfig.endpoint;
  const name = s2sConfig.name ?? endpoint;
  next.call(this, s2sBidRequest, bidRequests, withCapacityCheck(ajax, () => ({
    key: `s2s:${name}`,
    label: `Prebid Server '${name}'`,
    flag: 's2sConfig.alwaysHasCapacity',
    alwaysHasCapacity: s2sConfig.alwaysHasCapacity,
  })), ...rest);
}
