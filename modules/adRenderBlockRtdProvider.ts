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
import { createIframe, mergeDeep, logError, logWarn, logMessage, isPlainObject } from '../src/utils.js';
import { getElementDimensions } from '../libraries/boundingClientRect/boundingClientRect.js';
import { getElementStyle } from '../libraries/elementStyle/elementStyle.js';
import type { RtdProviderSpec, RTDProviderConfig } from './rtdModule/spec.ts';
import { addApiMethod, type StartAuctionOptions } from '../src/prebid.ts';

const REAL_TIME_MODULE = 'realTimeData';
const MODULE_NAME = 'adRenderBlock';

/** A detection probe. */
export type DetectionMethod = 'dom' | 'iframe';

/** What to do when a block is detected. */
export type AdRenderBlockAction = 'flag' | 'cancel';

/** Publisher configuration for this module (`dataProviders[].params`). */
export interface AdRenderBlockParams {
  /**
   * `'flag'` (default) appends the ORTB signal; `'cancel'` also empties the auction's ad units.
   */
  action?: AdRenderBlockAction;
  /**
   * Which probes to run. Defaults to `['dom', 'iframe']`. An explicit (even empty) array selects
   * exactly those probes.
   */
  methods?: DetectionMethod[];
  /**
   * Maximum time budget, in milliseconds, for detection. Reserved for asynchronous probes; the
   * current probes are synchronous. Honour `realTimeData.auctionDelay` + `waitForIt` to hold the
   * auction until detection resolves.
   */
  timeout?: number;
}

declare module './rtdModule/spec' {
  interface ProviderConfig {
    adRenderBlock: {
      params?: AdRenderBlockParams;
    };
  }
}

/** Describes current ad restrictions and who is enforcing them (issue #10126 item 3). */
export interface AdRestrictions {
  /** who is enforcing the restriction */
  type: 'device' | 'browser' | 'extension' | 'other';
  /** whether all or only some ads are restricted */
  scope: 'full' | 'partial';
  /** entities that cannot show ads (for partial scope) */
  blocked?: string[];
  /** entities that can show ads (for partial scope) */
  allowed?: string[];
  /** which detection probes tripped (for restrictions this module raised) */
  signals?: DetectionMethod[];
}

declare module '../src/prebidGlobal.ts' {
  interface PrebidJS {
    /** Self-notify API: declare that ads are restricted in this environment (see adRenderBlockRtdProvider). */
    registerAdRestrictions: typeof registerAdRestrictions;
    /** @return a copy of all ad restrictions registered so far. */
    getAdRestrictions: typeof getAdRestrictions;
  }
}

/** Summary of a detection run. */
export interface DetectionResult {
  blocked: boolean;
  scope: 'full' | 'none';
  signals: DetectionMethod[];
}

/**
 * EasyList-style identifiers that cosmetic filter lists commonly hide or remove.
 * Used as "bait" - a blocker that hides these is likely to hide Prebid's creative container too.
 */
export const BAIT_CLASSES: string[] = [
  'pub_300x250', 'pub_300x250m', 'pub_728x90', 'text-ad', 'textAd', 'text_ad',
  'text_ads', 'text-ads', 'text-ad-links', 'ad-banner', 'adsbox', 'ad-sponsor'
];

/** Who put an entry in the registry: the module's own probes, or an external caller. */
type RestrictionSource = 'detected' | 'registered';

const restrictionsRegistry: Array<{ source: RestrictionSource; restrictions: AdRestrictions }> = [];
let detectionResult: DetectionResult | undefined;

function addRestrictions(restrictions: AdRestrictions, source: RestrictionSource): number | undefined {
  if (!isPlainObject(restrictions) || typeof restrictions.type !== 'string' || typeof restrictions.scope !== 'string') {
    logWarn(`${MODULE_NAME}: ignoring invalid ad restrictions`, restrictions);
    return;
  }
  restrictionsRegistry.push({ source, restrictions });
  return restrictionsRegistry.length;
}

/**
 * Public, self-notify API (issue #10126 item 3): lets a cooperating browser, extension, or any other
 * party declare that ads are restricted in this environment. The module's own detection also funnels
 * into the same registry so every source produces the same shape. Restrictions registered here may
 * arrive before `setConfig` (e.g. from a content script at document_start) and survive the module's
 * `init`, which only resets the module's own detection.
 * @return the new size of the registry, or undefined if the input was rejected
 */
export function registerAdRestrictions(restrictions: AdRestrictions): number | undefined {
  return addRestrictions(restrictions, 'registered');
}

/** @return a copy of all restrictions, both registered and detected */
export function getAdRestrictions(): AdRestrictions[] {
  return restrictionsRegistry.map(entry => entry.restrictions);
}

/**
 * Clears what the module owns - the cached detection result and the restriction its own detection
 * recorded. Externally registered restrictions are kept.
 */
function resetDetection(): void {
  for (let i = restrictionsRegistry.length - 1; i >= 0; i--) {
    if (restrictionsRegistry[i].source === 'detected') restrictionsRegistry.splice(i, 1);
  }
  detectionResult = undefined;
}

/** Test / page-reset helper: clears all restrictions (registered and detected) and the cached detection result. */
export function resetAdRenderBlockState(): void {
  restrictionsRegistry.length = 0;
  detectionResult = undefined;
}

const PROBE_STYLE = 'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;pointer-events:none;';

function isHiddenOrCollapsed(el: HTMLElement): boolean {
  if (el.offsetParent === null) return true;
  const { width, height } = getElementDimensions(el);
  if (width === 0 || height === 0) return true;
  return getElementStyle(el).visibility === 'hidden';
}

/**
 * Control check: a neutral element (no ad-like names) placed exactly like the probes must render.
 * If it does not - no <body> yet, or the page itself is hiding <body> (e.g. during a loading
 * transition) - the probes cannot tell blocked from unblocked, and detection is inconclusive.
 * @return true if layout is usable for detection
 */
export function isLayoutUsable(doc: Document = document): boolean {
  let control: HTMLDivElement | undefined;
  try {
    const root = doc.body;
    if (!root) return false;
    control = doc.createElement('div');
    control.setAttribute('aria-hidden', 'true');
    control.style.cssText = PROBE_STYLE;
    root.appendChild(control);
    return !isHiddenOrCollapsed(control);
  } catch (e) {
    logError(`${MODULE_NAME}: layout control check failed`, e);
    return false;
  } finally {
    control?.parentNode?.removeChild(control);
  }
}

/**
 * DOM "bait" probe: insert an offscreen element carrying filter-list class names and check whether a
 * cosmetic filter zeroed its box or detached it. Reading the layout property forces a reflow, so
 * this resolves synchronously for blockers that hide via `display:none`.
 * @return true if the bait appears blocked
 */
export function detectWithBait(doc: Document = document): boolean {
  let bait: HTMLDivElement | undefined;
  try {
    // Without a <body>, the probe would hang off <html>, where offsetParent is null even when
    // nothing is blocked. Treat that as "not detected"; alterBidRequests defers detection instead.
    const root = doc.body;
    if (!root) return false;
    bait = doc.createElement('div');
    bait.className = BAIT_CLASSES.join(' ');
    bait.setAttribute('aria-hidden', 'true');
    // 1px, offscreen, inert: non-intrusive, but a real (un-blocked) box is distinguishable from a
    // blocked one (which collapses to 0 / detaches).
    bait.style.cssText = PROBE_STYLE;
    root.appendChild(bait);
    // An absolutely-positioned element has a null offsetParent only when it (or an ancestor) is
    // display:none - which is exactly what cosmetic filter lists do. Some rules instead collapse the
    // box to 0x0 while leaving it attached, so check the rendered size too. Network-level blocking is
    // covered by the iframe probe and by the optional decoy discussed in the RFC.
    return isHiddenOrCollapsed(bait);
  } catch (e) {
    logError(`${MODULE_NAME}: bait probe failed`, e);
    return false;
  } finally {
    bait?.parentNode?.removeChild(bait);
  }
}

/**
 * Hidden-iframe probe: build an iframe the way a creative container looks (ad-pattern name/id) and
 * check whether it was removed or collapsed. This mirrors the thing that actually breaks - Prebid's
 * cross-domain render iframe (src/secureCreatives.js) - better than a generic "is a blocker present"
 * check.
 * @return true if the probe iframe appears blocked
 */
export function detectWithIframe(doc: Document = document): boolean {
  let frame: HTMLIFrameElement | undefined;
  try {
    // Without a <body>, the probe would hang off <html>, where offsetParent is null even when
    // nothing is blocked. Treat that as "not detected"; alterBidRequests defers detection instead.
    const root = doc.body;
    if (!root) return false;
    // Same factory Prebid uses for render frames, plus ad-pattern name/id and offscreen placement.
    frame = createIframe(doc, {
      name: 'google_ads_iframe_adrenderblock_probe',
      id: 'ad_iframe',
      width: '1',
      height: '1',
      src: 'about:blank'
    }, {
      position: 'absolute',
      left: '-9999px',
      top: '-9999px',
      width: '1px',
      height: '1px',
      border: '0'
    });
    root.appendChild(frame);
    // Blocked by being hidden (null offsetParent), collapsed to 0x0, or detached from the DOM.
    return isHiddenOrCollapsed(frame) || doc.getElementById('ad_iframe') == null;
  } catch (e) {
    logError(`${MODULE_NAME}: iframe probe failed`, e);
    return false;
  } finally {
    frame?.parentNode?.removeChild(frame);
  }
}

/** Run the configured probes and summarise them. */
export function detectAdRenderBlock(params: AdRenderBlockParams = {}, doc: Document = document): DetectionResult {
  // An explicit (even empty) array selects exactly those probes; only an absent param defaults.
  const methods: DetectionMethod[] = Array.isArray(params.methods) ? params.methods : ['dom', 'iframe'];
  const signals: DetectionMethod[] = [];
  if (methods.includes('dom') && detectWithBait(doc)) signals.push('dom');
  if (methods.includes('iframe') && detectWithIframe(doc)) signals.push('iframe');
  const blocked = signals.length > 0;
  return { blocked, scope: blocked ? 'full' : 'none', signals };
}

function init(): boolean {
  // The RTD core calls init once per page, on the first realTimeData config. Clear only
  // module-owned state so restrictions registered earlier (before setConfig) are kept.
  resetDetection();
  return true;
}

/**
 * RTD entry point. Runs detection once (cached), records any block through the shared registry, and
 * - action 'flag' (default): appends an ORTB signal to global FPD so every bidder sees it;
 * - action 'cancel': additionally empties the auction's ad units so no SSP is asked to pay for an
 *   impression that cannot render.
 */
export function alterBidRequests(
  reqBidsConfigObj: StartAuctionOptions,
  callback: () => void,
  config?: RTDProviderConfig<typeof MODULE_NAME>
): void {
  try {
    const params: AdRenderBlockParams = config?.params ?? {};
    // Only detect (and cache) once layout is usable: with no <body>, or a hidden one, the probes
    // cannot tell a blocked box from an unrendered one, so such an auction skips detection and a
    // later auction tries again.
    if (detectionResult === undefined && isLayoutUsable(document)) {
      detectionResult = detectAdRenderBlock(params);
      if (detectionResult.blocked) {
        addRestrictions({
          type: 'extension',
          scope: detectionResult.scope === 'full' ? 'full' : 'partial',
          blocked: [],
          allowed: [],
          signals: detectionResult.signals
        }, 'detected');
      }
    }

    const restrictions = getAdRestrictions().filter(r => r.scope === 'full' || r.scope === 'partial');
    if (restrictions.length > 0) {
      // A registered partial restriction must not be reported as full; any full restriction
      // (registered or detected) wins.
      const scope: AdRestrictions['scope'] = restrictions.some(r => r.scope === 'full') ? 'full' : 'partial';
      const signals = detectionResult?.signals ?? [];
      const ortb2 = reqBidsConfigObj.ortb2Fragments = reqBidsConfigObj.ortb2Fragments ?? {};
      ortb2.global = ortb2.global ?? {};
      mergeDeep(ortb2.global, {
        device: { ext: { adblocked: 1, adrender: { blocked: true, scope, signals } } }
      });

      // Only a full restriction cancels the auction; a partial one leaves renderable inventory, so it is only flagged.
      if ((params.action ?? 'flag') === 'cancel' && scope === 'full' && Array.isArray(reqBidsConfigObj.adUnits)) {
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

export const adRenderBlockSubmodule: RtdProviderSpec<typeof MODULE_NAME> = {
  name: MODULE_NAME,
  init,
  getBidRequestData: alterBidRequests
};

addApiMethod('registerAdRestrictions', registerAdRestrictions);
addApiMethod('getAdRestrictions', getAdRestrictions);

submodule(REAL_TIME_MODULE, adRenderBlockSubmodule);
