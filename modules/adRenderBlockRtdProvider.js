/**
 * This module, adRenderBlockRtdProvider, is an opt-in Real-Time Data submodule that detects when
 * Prebid's creative render is likely to be blocked (ad blocker cosmetic filters, tracking
 * protection, strict modes) and signals it to bidders on the outgoing bid request - or, optionally,
 * short-circuits the auction.
 *
 * It addresses https://github.com/prebid/Prebid.js/issues/10126 : the "half-blocked" case where
 * Prebid loads and bidder requests (and win / nurl) fire, but the render iframe is blocked so the
 * creative never paints. Buyers count a win the publisher's ad server never records -> discrepancy.
 *
 * This is a publisher-opt-in measurement / addressability signal, not evasion. It is off by default,
 * makes no new third-party network calls, and does not read, weaken, or override GPC / TCF / USP /
 * GPP, which remain the authoritative privacy signals.
 *
 * @module modules/adRenderBlockRtdProvider
 */
import { submodule } from '../src/hook.js';
import { mergeDeep, logError, logWarn, logMessage, isPlainObject } from '../src/utils.js';

const REAL_TIME_MODULE = 'realTimeData';
const MODULE_NAME = 'adRenderBlock';

/**
 * EasyList-style identifiers that cosmetic filter lists commonly hide or remove.
 * Used as "bait" - a blocker that hides these is likely to hide Prebid's creative container too.
 */
export const BAIT_CLASSES = [
  'pub_300x250', 'pub_300x250m', 'pub_728x90', 'text-ad', 'textAd', 'text_ad',
  'text_ads', 'text-ads', 'text-ad-links', 'ad-banner', 'adsbox', 'ad-sponsor'
];

/**
 * @typedef {Object} AdRestrictions
 * @property {'device'|'browser'|'extension'|'other'} type who is enforcing the restriction
 * @property {'full'|'partial'} scope whether all or only some ads are restricted
 * @property {string[]} [blocked] entities that cannot show ads (for partial scope)
 * @property {string[]} [allowed] entities that can show ads (for partial scope)
 * @property {string[]} [signals] which detection probes tripped (for restrictions this module raised)
 */

const restrictionsRegistry = [];
let detectionResult;

/**
 * Public, self-notify API (issue #10126 item 3): lets a cooperating browser, extension, or any other
 * party declare that ads are restricted in this environment. The module's own detection also funnels
 * through here so every source produces the same shape.
 * @param {AdRestrictions} restrictions
 * @return {number|undefined} the new size of the registry, or undefined if the input was rejected
 */
export function registerAdRestrictions(restrictions) {
  if (!isPlainObject(restrictions) || typeof restrictions.type !== 'string' || typeof restrictions.scope !== 'string') {
    logWarn(`${MODULE_NAME}: ignoring invalid ad restrictions`, restrictions);
    return;
  }
  restrictionsRegistry.push(restrictions);
  return restrictionsRegistry.length;
}

/**
 * @return {AdRestrictions[]} a copy of all registered restrictions
 */
export function getAdRestrictions() {
  return restrictionsRegistry.slice();
}

/**
 * Test / page-reset helper: clears registered restrictions and the cached detection result.
 */
export function resetAdRenderBlockState() {
  restrictionsRegistry.length = 0;
  detectionResult = undefined;
}

/**
 * DOM "bait" probe: insert an offscreen element carrying filter-list class names and check whether a
 * cosmetic filter zeroed its box or detached it. Reading the layout properties forces a reflow, so
 * this resolves synchronously for blockers that hide via `display:none`.
 * @param {Document} doc
 * @return {boolean} true if the bait appears blocked
 */
export function detectWithBait(doc = document) {
  let bait;
  try {
    const root = doc.body || doc.documentElement;
    if (!root) return false;
    bait = doc.createElement('div');
    bait.className = BAIT_CLASSES.join(' ');
    bait.setAttribute('aria-hidden', 'true');
    // 1px, offscreen, inert: non-intrusive, but a real (un-blocked) box is distinguishable from a
    // blocked one (which collapses to 0 / detaches).
    bait.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;pointer-events:none;';
    root.appendChild(bait);
    // An absolutely-positioned element has a null offsetParent only when it (or an ancestor) is
    // display:none - which is exactly what cosmetic filter lists do. This is the dominant,
    // synchronously-observable blocking technique; network-level blocking is covered by the iframe
    // probe and by the optional decoy discussed in the RFC.
    return bait.offsetParent === null;
  } catch (e) {
    logError(`${MODULE_NAME}: bait probe failed`, e);
    return false;
  } finally {
    if (bait && bait.parentNode) bait.parentNode.removeChild(bait);
  }
}

/**
 * Hidden-iframe probe: build an iframe the way a creative container looks (ad-pattern name/id) and
 * check whether it was removed or collapsed. This mirrors the thing that actually breaks - Prebid's
 * cross-domain render iframe (src/secureCreatives.js) - better than a generic "is a blocker present"
 * check.
 * @param {Document} doc
 * @return {boolean} true if the probe iframe appears blocked
 */
export function detectWithIframe(doc = document) {
  let frame;
  try {
    const root = doc.body || doc.documentElement;
    if (!root) return false;
    frame = doc.createElement('iframe');
    frame.setAttribute('name', 'google_ads_iframe_adrenderblock_probe');
    frame.setAttribute('id', 'ad_iframe');
    frame.setAttribute('width', '1');
    frame.setAttribute('height', '1');
    frame.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;border:0;';
    frame.src = 'about:blank';
    root.appendChild(frame);
    // Blocked either by being hidden (null offsetParent) or detached from the DOM entirely.
    return frame.offsetParent === null || doc.getElementById('ad_iframe') == null;
  } catch (e) {
    logError(`${MODULE_NAME}: iframe probe failed`, e);
    return false;
  } finally {
    if (frame && frame.parentNode) frame.parentNode.removeChild(frame);
  }
}

/**
 * Run the configured probes and summarise them.
 * @param {{methods?: string[]}} [params]
 * @param {Document} [doc]
 * @return {{blocked: boolean, scope: ('full'|'none'), signals: string[]}}
 */
export function detectAdRenderBlock(params = {}, doc = document) {
  // An explicit (even empty) array selects exactly those probes; only an absent param defaults.
  const methods = Array.isArray(params.methods) ? params.methods : ['dom', 'iframe'];
  const signals = [];
  if (methods.includes('dom') && detectWithBait(doc)) signals.push('dom');
  if (methods.includes('iframe') && detectWithIframe(doc)) signals.push('iframe');
  const blocked = signals.length > 0;
  return { blocked, scope: blocked ? 'full' : 'none', signals };
}

function init() {
  // Re-detect on each page / config load.
  resetAdRenderBlockState();
  return true;
}

/**
 * RTD entry point. Runs detection once (cached), records any block through the shared registry, and
 * - action 'flag' (default): appends an ORTB signal to global FPD so every bidder sees it;
 * - action 'cancel': additionally empties the auction's ad units so no SSP is asked to pay for an
 *   impression that cannot render.
 */
export function alterBidRequests(reqBidsConfigObj, callback, config) {
  try {
    const params = (config && config.params) || {};
    if (detectionResult === undefined) {
      detectionResult = detectAdRenderBlock(params);
      if (detectionResult.blocked) {
        registerAdRestrictions({
          type: 'extension',
          scope: detectionResult.scope,
          blocked: [],
          allowed: [],
          signals: detectionResult.signals
        });
      }
    }

    const restricted = getAdRestrictions().some(r => r.scope === 'full' || r.scope === 'partial');
    if (restricted) {
      const scope = detectionResult && detectionResult.blocked ? detectionResult.scope : 'full';
      const signals = (detectionResult && detectionResult.signals) || [];
      const ortb2 = reqBidsConfigObj.ortb2Fragments = reqBidsConfigObj.ortb2Fragments || {};
      ortb2.global = ortb2.global || {};
      mergeDeep(ortb2.global, {
        device: { ext: { adblocked: 1, adrender: { blocked: true, scope, signals } } }
      });

      if ((params.action || 'flag') === 'cancel' && Array.isArray(reqBidsConfigObj.adUnits)) {
        logWarn(`${MODULE_NAME}: ad render appears blocked; cancelling auction (action=cancel)`);
        reqBidsConfigObj.adUnits.length = 0;
      } else {
        logMessage(`${MODULE_NAME}: ad render appears blocked; flagged device.ext.adblocked`);
      }
    }
  } catch (e) {
    logError(`${MODULE_NAME}: error enriching bid request`, e);
  }
  callback();
}

/** @type {import('../modules/rtdModule/index.js').RtdSubmodule} */
export const adRenderBlockSubmodule = {
  name: MODULE_NAME,
  init,
  getBidRequestData: alterBidRequests
};

submodule(REAL_TIME_MODULE, adRenderBlockSubmodule);
