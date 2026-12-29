import {
  createIframe,
  createInvisibleIframe,
  inIframe,
  insertElement,
  isFn,
  logError,
  logWarn,
  replaceMacros,
} from './utils.js';
import { qualifiedPoliteTriggerPixel } from './pixels.js';
import { MODULE_TYPE_BIDDER } from './activities/modules.js';
import * as events from './events.js';
import { AD_RENDER_FAILED_REASON, BID_STATUS, EVENTS, MESSAGES, PB_LOCATOR } from './constants.js';
import { config } from './config.js';
import { executeRenderer, isRendererRequired } from './Renderer.js';
import { VIDEO } from './mediaTypes.js';
import { auctionManager } from './auctionManager.js';
import { getCreativeRenderer } from './creativeRenderers.js';
import { hook } from './hook.js';
import { fireNativeTrackers } from './native.js';
import adapterManager from './adapterManager.js';
import { useMetrics } from './utils/perfMetrics.js';
import { bidFilters } from './targeting/filters.ts';
import { EVENT_TYPE_WIN, parseEventTrackers, TRACKER_METHOD_IMG } from './eventTrackers.js';
import type { Bid } from "./bidfactory.ts";
import type { SafeRendererConfig } from "./adUnits.ts";
import { yieldsIf } from "./utils/yield.ts";
import { PbPromise } from "./utils/promise.ts";

const { AD_RENDER_FAILED, AD_RENDER_SUCCEEDED, STALE_RENDER, BID_WON, EXPIRED_RENDER } = EVENTS;
const { EXCEPTION } = AD_RENDER_FAILED_REASON;

declare module './events' {
  interface Events {
    /**
     * Fired when a bid is rendered (successfully or not).
     */
    [EVENTS.BID_WON]: [Bid];
    /**
     * Fired when a bid failed to render.
     */
    [EVENTS.AD_RENDER_FAILED]: [AdRenderFailedData];
    /**
     * Fired when a bid was rendered successfully.
     */
    [EVENTS.AD_RENDER_SUCCEEDED]: [AdRenderSucceededData];
    /**
     * Fired when a bid that was previously rendered is rendered again.
     */
    [EVENTS.STALE_RENDER]: [Bid];
    /**
     * Fired when an expired bid is rendered. A bid expires after `.ttl` seconds from
     * the time it was received.
     */
    [EVENTS.EXPIRED_RENDER]: [Bid];

    [EVENTS.BROWSER_INTERVENTION]: [BrowserInterventionData];
    [EVENTS.BID_CLICK]: [BidClickData & { method: 'creativeClick' | 'nativeClick' }];
    [EVENTS.BID_CLICK_INFERRED]: [BidClickData & { method: 'iframeFocus' }];
  }
}

type Replacement = { bid: Bid } | { pending: Promise<Bid> };

/**
 * Tracks expired bids that have been passed to `auctionOptions.replaceExpiredBid`.
 */
const REPLACEMENTS = new WeakMap<Bid, Replacement>();

/**
 * Pass to `callback` the bid that should handle a request about `bid`, coming from a creative, `renderAd` or `renderBid`.
 *
 * If `bid` has expired and `auctionOptions.replaceExpiredBid` is set, the first request that starts rendering
 * (`forRender = true`) asks for a replacement, and all requests about `bid` resolve to it from then on -
 * the creative only knows about the ad ID it was given by the ad server.
 *
 * `callback` runs synchronously unless it has to wait for a replacement that is not available yet;
 * `legacyRender` relies on that to use `document.write`.
 */
export function getBidToRender(bid: Bid | undefined, forRender: boolean, callback: (bid: Bid | undefined) => void) {
  if (bid != null && forRender && !REPLACEMENTS.has(bid) && canReplaceExpiredBid(bid)) {
    replaceExpiredBid(bid);
  }
  const replacement = REPLACEMENTS.get(bid) ?? { bid };
  if ('pending' in replacement) {
    replacement.pending.then(callback).catch(logError);
  } else {
    callback(replacement.bid);
  }
}

export function canReplaceExpiredBid(bid: Bid) {
  // a bid that was already rendered goes through the usual path, so that STALE_RENDER / `suppressStaleRender` apply;
  // a deferred or winning bid is waiting for (or was billed by) `triggerBilling` on its own ad ID
  return isFn(config.getConfig('auctionOptions')?.replaceExpiredBid) &&
    bid.status !== BID_STATUS.RENDERED &&
    !bid.deferRendering &&
    !WINNERS.has(bid) &&
    !bidFilters.isBidNotExpired(bid);
}

function isValidReplacement(expiredBid: Bid, replacement: Bid) {
  // a bid that already won (e.g. one waiting for `triggerBilling`) belongs to some other slot;
  // a bid that defers rendering could only be released with an ad ID the publisher does not know about;
  // a bid of a different media type cannot be rendered by the creative that was set up for the expired one;
  // a bid for a different ad unit was requested for another slot, and would be rendered or resized in its element;
  // a bid with a renderer runs outside the creative frame that was set up for the expired one, or vice versa
  return replacement != null &&
    replacement !== expiredBid &&
    replacement.adUnitCode === expiredBid.adUnitCode &&
    replacement.mediaType === expiredBid.mediaType &&
    !replacement.deferRendering &&
    usesLegacyRenderer(replacement) === usesLegacyRenderer(expiredBid) &&
    !WINNERS.has(replacement) &&
    bidFilters.isBidNotExpired(replacement) &&
    bidFilters.isUnusedBid(replacement);
}

function replaceExpiredBid(expiredBid: Bid) {
  const { adId } = expiredBid;

  function settle(replacement) {
    let bid = expiredBid;
    if (isValidReplacement(expiredBid, replacement)) {
      logWarn(`Ad id ${adId} has been expired, rendering ad id ${replacement.adId} in its place`);
      events.emit(EXPIRED_RENDER, expiredBid);
      bid = replacement;
    } else if (replacement != null) {
      logWarn(`Replacement for expired ad id ${adId} is not usable, ignoring it`);
    }
    // an expired bid that was not replaced is rendered as usual, which emits EXPIRED_RENDER and honors `suppressExpiredRender`
    REPLACEMENTS.set(expiredBid, { bid });
    return bid;
  }

  function fail(e) {
    logError(`Could not replace expired ad id ${adId}`, e);
    return settle(null);
  }

  // in case replaceExpiredBid renders this same ad synchronously
  REPLACEMENTS.set(expiredBid, { bid: expiredBid });
  let result;
  try {
    result = config.getConfig('auctionOptions').replaceExpiredBid(expiredBid);
  } catch (e) {
    fail(e);
    return;
  }
  if (isFn(result?.then)) {
    REPLACEMENTS.set(expiredBid, { pending: PbPromise.resolve(result).then(settle, fail) });
  } else {
    settle(result);
  }
}

export const markWinningBid = hook('sync', function (bid) {
  (parseEventTrackers(bid.eventtrackers)[EVENT_TYPE_WIN]?.[TRACKER_METHOD_IMG] || [])
    .forEach(url => qualifiedPoliteTriggerPixel(MODULE_TYPE_BIDDER, bid.bidder)(url));
  events.emit(BID_WON, bid);
  auctionManager.addWinningBid(bid);
});

type AdRenderFailedData = {
  /**
   * Failure reason.
   */
  reason: (typeof AD_RENDER_FAILED_REASON)[keyof typeof AD_RENDER_FAILED_REASON];
  /**
   * failure description
   */
  message: string;
  /**
   * The bid that failed to render.
   */
  bid?: Bid;
  /**
   * Ad ID of the bid that failed to render.
   */
  adId?: string;
};

/**
 * Emit the AD_RENDER_FAILED event.
 */
export function emitAdRenderFail({ reason, message, bid, id }: Omit<AdRenderFailedData, 'adId'> & { id?: string }) {
  const data: AdRenderFailedData = { reason, message };
  if (bid) {
    data.bid = bid;
    data.adId = bid.adId;
  }
  if (id) data.adId = id;

  logError(`Error rendering ad (id: ${id}): ${message}`);
  events.emit(AD_RENDER_FAILED, data);
}

type AdRenderSucceededData = {
  /**
   * document object that was used to `.write` the ad. Should be `null` if unavailable (e.g. for documents in
   * a cross-origin frame).
   */
  doc: Document | null;
  /**
   * The bid that was rendered.
   */
  bid: Bid;
  /**
   * Ad ID of the bid that was rendered.
   */
  adId: string;
};
/**
 * Emit the AD_RENDER_SUCCEEDED event.
 * (Note: Invocation of this function indicates that the render function did not generate an error, it does not guarantee that tracking for this event has occurred yet.)
 */
export function emitAdRenderSucceeded({ doc, bid, id }) {
  const data: AdRenderSucceededData = { doc, bid, adId: id };

  adapterManager.callAdRenderSucceededBidder(bid.adapterCode || bid.bidder, bid);

  events.emit(AD_RENDER_SUCCEEDED, data);
}

/**
 * Data for the BROWSER_INTERVENTION event.
 */
type BrowserInterventionData = {
  bid: Bid;
  adId: string;
  intervention: any;
};
/**
 * Emit the BROWSER_INTERVENTION event.
 * This event is fired when the browser blocks an ad from rendering, typically due to ad blocking software or browser security features.
 */
export function emitBrowserIntervention(data: BrowserInterventionData) {
  const { bid, intervention } = data;
  adapterManager.callOnInterventionBidder(bid.adapterCode || bid.bidder, bid, intervention);
  events.emit(EVENTS.BROWSER_INTERVENTION, data);
}

export function handleCreativeEvent(data, bidResponse) {
  switch (data.event) {
    case EVENTS.AD_RENDER_FAILED:
      emitAdRenderFail({
        bid: bidResponse,
        id: bidResponse.adId,
        reason: data.info.reason,
        message: data.info.message
      });
      break;
    case EVENTS.AD_RENDER_SUCCEEDED:
      emitAdRenderSucceeded({
        doc: null,
        bid: bidResponse,
        id: bidResponse.adId
      });
      break;
    case EVENTS.BID_CLICK:
      if (config.getConfig('bidClickTracking')?.enabled === true && bidResponse.mediaType === 'banner' && data.method === 'creativeClick') {
        reportBidClick(bidResponse, 'creativeClick');
      }
      break;
    case EVENTS.BROWSER_INTERVENTION:
      emitBrowserIntervention({
        bid: bidResponse,
        adId: bidResponse.adId,
        intervention: data.intervention
      });
      break;
    default:
      logError(`Received event request for unsupported event: '${data.event}' (adId: '${bidResponse.adId}')`);
  }
}

export function handleNativeMessage(data, bidResponse, { resizeFn, fireTrackers = fireNativeTrackers }) {
  switch (data.action) {
    case 'resizeNativeHeight':
      resizeFn(data.width, data.height);
      break;
    default:
      if (data.action === 'click' && bidResponse?.native != null) {
        // only reports the bidClick event: the bidder's click trackers below fire on every click, as they do
        // without bidClickTracking, so enabling it never changes what bidders (or the ad server) receive
        reportBidClick(bidResponse, 'nativeClick', data.assetId);
      }
      fireTrackers(data, bidResponse);
  }
}

const HANDLERS: any = {
  [MESSAGES.EVENT]: handleCreativeEvent
};

if (FEATURES.NATIVE) {
  HANDLERS[MESSAGES.NATIVE] = handleNativeMessage;
}

function creativeMessageHandler(deps) {
  return function (type, data, bidResponse) {
    if (HANDLERS.hasOwnProperty(type)) {
      HANDLERS[type](data, bidResponse, deps);
    }
  };
}

type BidClickData = {
  bid: Bid;
  adId: string;
  adUnitCode: string;
  bidder: string;
  method: 'creativeClick' | 'iframeFocus' | 'nativeClick';
  assetId?: number | string;
};

const reportedBidClicks = new WeakSet<Bid>();

export const userActivation = {
  /**
   * Sticky user activation of the top page (`navigator.userActivation.hasBeenActive`): true once the user has
   * interacted with the page, including by clicking inside a nested ad frame. Transient activation can't be used,
   * because a click that opens a new tab consumes it before the creative's message arrives.
   * `undefined` when the browser doesn't support the API.
   */
  hasBeenActive(): boolean | undefined {
    return (navigator as any).userActivation?.hasBeenActive;
  }
};

/** The two detection paths share this one once-per-bid gate. */
export function reportBidClick(bid: Bid, method: BidClickData['method'], assetId?: number | string): boolean {
  const settings = config.getConfig('bidClickTracking');
  if (settings?.enabled !== true || (bid?.mediaType !== 'banner' && bid?.native == null)) return false;
  // Banner click reports come from messages that any frame on the page, including the creative itself, can send
  // without a user click. Ignore them until the user has interacted with the page at all, so that clicks can't be
  // forged on impressions nobody touched; this is checked before the once-per-bid gate so a forged report can't
  // use it up. Browsers without the API still get the event, but not tracker requests (see below).
  const activation = userActivation.hasBeenActive();
  if (method !== 'nativeClick' && activation === false) return false;
  if (reportedBidClicks.has(bid) && !(method === 'nativeClick' && settings.dedupeNativeClicks === false)) return false;

  reportedBidClicks.add(bid);
  const data = {
    bid,
    adId: bid.adId,
    adUnitCode: bid.adUnitCode,
    bidder: bid.bidder,
    method,
    ...(assetId != null ? { assetId } : {})
  };
  if (method === 'creativeClick' || method === 'nativeClick') {
    events.emit(EVENTS.BID_CLICK, { ...data, method });
  } else {
    events.emit(EVENTS.BID_CLICK_INFERRED, { ...data, method });
  }

  if (method !== 'nativeClick' && bid.mediaType === 'banner' && settings.fireTrackers === true && activation === true &&
    !hasClickthroughMacro(bid) && validClickUrl(bid.clickUrl)) {
    // Start the keepalive GET before the click can navigate away.
    qualifiedPoliteTriggerPixel(MODULE_TYPE_BIDDER, bid.bidder)(bid.clickUrl, 'include', true);
  }
  return true;
}

export function hasClickthroughMacro(bid: Bid): boolean {
  return [bid?.ad, bid?.adUrl].some(value => typeof value === 'string' && /\$\{CLICKTHROUGH\}/.test(value));
}

export function validClickUrl(url: unknown): url is string {
  if (typeof url !== 'string' || /%%|\$\{/.test(url)) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch (e) {
    return false;
  }
}

type RenderOptions = {
  clickUrl?: string;
  viewUrl?: string;
};

export const getRenderingData = hook('sync', function (bidResponse: Bid, options?: RenderOptions): Record<string, any> {
  const { ad, adUrl, width, height, instl } = prepareBidForRendering(bidResponse, options);
  return {
    ad,
    adUrl,
    width,
    height,
    instl,
    trackClicks: bidResponse.mediaType === 'banner' && config.getConfig('bidClickTracking')?.enabled === true,
  };
});

function prepareBidForRendering<T extends Bid>(bidResponse: T, options?: RenderOptions): T {
  const { ad, adUrl, cpm, originalCpm, safeRenderer } = bidResponse;
  const repl = {
    AUCTION_PRICE: originalCpm || cpm,
    CLICKTHROUGH: options?.clickUrl || ''
  };

  const result: T = {
    ...bidResponse,
    ad: replaceMacros(ad, repl),
    adUrl: replaceMacros(adUrl, repl)
  };

  if (safeRenderer) {
    result.safeRenderer = {
      ...safeRenderer,
      config: typeof safeRenderer?.getConfig === 'function' ? safeRenderer.getConfig(bidResponse) : safeRenderer?.config,
    };
  }

  return result;
}

function prepareRenderingData(
  bidResponse: Bid,
  options: RenderOptions | undefined,
  safeRenderer: SafeRendererConfig | undefined
): Record<string, any> {
  if (safeRenderer) {
    const {
      ad,
      adUrl,
      width,
      height,
      instl,
      vastXml,
      vastUrl,
      mediaType,
      safeRenderer: preparedSafeRenderer,
    } = prepareBidForRendering(bidResponse, options);
    return {
      ad,
      adUrl,
      width,
      height,
      instl,
      vastXml,
      vastUrl,
      mediaType,
      safeRenderer: preparedSafeRenderer,
    };
  }
  return getRenderingData(bidResponse, options);
}

export const doRender = hook('sync', function({ renderFn, resizeFn, bidResponse, options, doc, isMainDocument = doc === document && !inIframe() }) {
  const safeRenderer = getSafeRenderer(bidResponse);
  const videoBid = (FEATURES.VIDEO && bidResponse.mediaType === VIDEO);
  if ((isMainDocument || videoBid) && !safeRenderer?.url) {
    emitAdRenderFail({
      reason: AD_RENDER_FAILED_REASON.PREVENT_WRITING_ON_MAIN_DOCUMENT,
      message: videoBid ? 'Cannot render video ad without a renderer' : `renderAd was prevented from writing to the main document.`,
      bid: bidResponse,
      id: bidResponse.adId
    });
    return;
  }
  const data = prepareRenderingData(bidResponse, options, safeRenderer);
  renderFn(Object.assign({ adId: bidResponse.adId }, data));
  const { width, height } = data;
  if ((width ?? height) != null) {
    resizeFn(width, height);
  }
});

doRender.before(function (next, args) {
  // run renderers from a high priority hook to allow the video module to insert itself between this and "normal" rendering.
  const { bidResponse, doc } = args;
  if (usesLegacyRenderer(bidResponse)) {
    executeRenderer(bidResponse.renderer, bidResponse, doc).then(
      () => emitAdRenderSucceeded({ doc, bid: bidResponse, id: bidResponse.adId }),
      (e) => emitAdRenderFail({
        reason: AD_RENDER_FAILED_REASON.EXCEPTION,
        message: e?.message ?? 'Could not load renderer script',
        bid: bidResponse,
        id: bidResponse.adId
      })
    );
    next.bail();
  } else {
    next(args);
  }
}, 100);

export function isRenderSuppressed(bidResponse: Bid) {
  const { adId } = bidResponse;
  const { suppressStaleRender, suppressExpiredRender } = config.getConfig('auctionOptions');
  const reasons = [];
  function logReasons() {
    reasons.forEach(([event, msg]) => {
      logWarn(msg);
      events.emit(event, bidResponse);
    });
  }
  if (bidResponse.status === BID_STATUS.RENDERED) {
    reasons.push([STALE_RENDER, `Ad id ${adId} has been rendered before`]);
    if (suppressStaleRender) {
      return { suppress: true, logReasons };
    }
  }
  if (!bidFilters.isBidNotExpired(bidResponse)) {
    reasons.push([EXPIRED_RENDER, `Ad id ${adId} has been expired`]);
    if (suppressExpiredRender) {
      return { suppress: true, logReasons };
    }
  }
  return { suppress: false, logReasons };
}

export function handleRender({ renderFn, resizeFn, adId, options, bidResponse, doc }) {
  deferRendering(bidResponse, () => {
    if (bidResponse == null) {
      emitAdRenderFail({
        reason: AD_RENDER_FAILED_REASON.CANNOT_FIND_AD,
        message: `Cannot find ad '${adId}'`,
        id: adId
      });
      return;
    }
    const { suppress, logReasons } = isRenderSuppressed(bidResponse);
    logReasons();
    if (suppress) return;

    // A second render can be rejected by the stale/expired bid guards above.
    // Keep the click and view URLs tied to the creative that was actually rendered.
    if (options?.viewUrl != null) bidResponse.viewUrl = options.viewUrl;
    if (options?.clickUrl != null) bidResponse.clickUrl = options.clickUrl;
    try {
      doRender({ renderFn, resizeFn, bidResponse, options, doc });
    } catch (e) {
      emitAdRenderFail({
        reason: AD_RENDER_FAILED_REASON.EXCEPTION,
        message: e.message,
        id: adId,
        bid: bidResponse
      });
    }
  });
}

export function markBidAsRendered(bidResponse) {
  const metrics = useMetrics(bidResponse.metrics);
  metrics.checkpoint('bidRender');
  metrics.timeBetween('bidWon', 'bidRender', 'render.deferred');
  metrics.timeBetween('auctionEnd', 'bidRender', 'render.pending');
  metrics.timeBetween('requestBids', 'bidRender', 'render.e2e');
  bidResponse.status = BID_STATUS.RENDERED;
}

const DEFERRED_RENDER = new WeakMap();
const WINNERS = new WeakSet();

export function deferRendering(bidResponse, renderFn) {
  if (bidResponse == null) {
    // if the bid is missing, let renderFn deal with it now
    renderFn();
    return;
  }
  DEFERRED_RENDER.set(bidResponse, renderFn);
  if (!bidResponse.deferRendering) {
    renderIfDeferred(bidResponse);
  }
  markWinner(bidResponse);
}

export function markWinner(bidResponse) {
  if (!WINNERS.has(bidResponse)) {
    WINNERS.add(bidResponse);
    markWinningBid(bidResponse);
  }
}

export function renderIfDeferred(bidResponse) {
  const renderFn = DEFERRED_RENDER.get(bidResponse);
  if (renderFn) {
    renderFn();
    markBidAsRendered(bidResponse);
    DEFERRED_RENDER.delete(bidResponse);
  }
}

let legacyRender = false;
config.getConfig('auctionOptions', (opts) => {
  legacyRender = opts.auctionOptions?.legacyRender ?? false;
});

export const renderAdDirect = yieldsIf(() => !legacyRender, function renderAdDirect(doc, adId, options) {
  let bid;
  function fail(reason, message) {
    emitAdRenderFail(Object.assign({ id: adId, bid }, { reason, message }));
  }
  function resizeFn(width, height) {
    const frame = doc.defaultView?.frameElement;
    if (frame) {
      if (width) {
        frame.width = width;
        frame.style.width && (frame.style.width = `${width}px`);
      }
      if (height) {
        frame.height = height;
        frame.style.height && (frame.style.height = `${height}px`);
      }
    }
  }
  const messageHandler = creativeMessageHandler({ resizeFn });

  function waitForDocumentReady(doc) {
    return new PbPromise<void>((resolve) => {
      if (doc.readyState === 'loading') {
        doc.addEventListener('DOMContentLoaded', resolve);
      } else {
        resolve();
      }
    });
  }

  function renderFn(adData) {
    // This condition was authored by a bot (Claude Code).
    // `legacyRender` is meant for creatives that break on the extra iframe added in 10.12; a safe
    // renderer's script is written against the `pbRenderInFrame` contract and expects to run inside
    // that frame, so it is never one of those. Writing the markup here would also bypass doRender's
    // PREVENT_WRITING_ON_MAIN_DOCUMENT guard: for a main-document or video bid, `safeRenderer.url`
    // is the only thing that exempted this bid from it.
    if (adData.ad && legacyRender && !getSafeRenderer(bid)) {
      doc.write(adData.ad);
      doc.close();
      emitAdRenderSucceeded({ doc, bid, id: bid.adId });
    } else {
      PbPromise.all([
        getCreativeRenderer(bid),
        waitForDocumentReady(doc)
      ]).then(([render]) => render(adData, {
        sendMessage: (type, data) => messageHandler(type, data, bid),
        mkFrame: createIframe,
      }, doc.defaultView))
        .then(
          () => emitAdRenderSucceeded({ doc, bid, id: bid.adId }),
          (e) => {
            fail(e?.reason || AD_RENDER_FAILED_REASON.EXCEPTION, e?.message);
            e?.stack && logError(e);
          }
        );
    }
    // TODO: this is almost certainly the wrong way to do this
    const creativeComment = document.createComment(`Creative ${bid.creativeId} served by ${bid.bidder} Prebid.js Header Bidding`);
    insertElement(creativeComment, doc, 'html');
  }
  try {
    if (!adId || !doc) {
      fail(AD_RENDER_FAILED_REASON.MISSING_DOC_OR_ADID, `missing ${adId ? 'doc' : 'adId'}`);
    } else {
      getBidToRender(auctionManager.findBidByAdId(adId), true, (bidResponse) => {
        bid = bidResponse;
        try {
          handleRender({ renderFn, resizeFn, adId, options: { clickUrl: options?.clickThrough, viewUrl: options?.viewUrl }, bidResponse: bid, doc });
        } catch (e) {
          fail(EXCEPTION, e.message);
        }
      });
    }
  } catch (e) {
    fail(EXCEPTION, e.message);
  }
});

/**
 * Insert an invisible, named iframe that can be used by creatives to locate the window Prebid is running in
 * (by looking for one that has `.frames[PB_LOCATOR]` defined).
 * This is necessary because in some situations creatives may be rendered inside nested iframes - Prebid is not necessarily
 * in the immediate parent window.
 */
export function insertLocatorFrame() {
  if (!window.frames[PB_LOCATOR]) {
    if (!document.body) {
      window.requestAnimationFrame(insertLocatorFrame);
    } else {
      const frame = createInvisibleIframe();
      frame.name = PB_LOCATOR;
      document.body.appendChild(frame);
    }
  }
}

export function getSafeRenderer(bidResponse: Bid): SafeRendererConfig | undefined {
  return bidResponse.safeRenderer;
}

/**
 * True if the bid is rendered by running its renderer in the publisher's document, outside any creative frame.
 */
export function usesLegacyRenderer(bidResponse: Bid): boolean {
  return isRendererRequired(bidResponse.renderer) && !getSafeRenderer(bidResponse);
}
