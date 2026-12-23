import { parseSizesInput, getWindowLocation, buildUrl, parseUrl, runBackgroundTask, logWarn } from '../src/utils.js';
import { ajax, sendBeacon } from '../src/ajax.js';
import adapter from '../libraries/analyticsAdapter/AnalyticsAdapter.js';
import adapterManager from '../src/adapterManager.js';
import { EVENTS } from '../src/constants.js';
import { getRefererInfo } from '../src/refererDetection.js';
import { activityParams } from '../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../src/activities/modules.js';

/**
 * @typedef {import('./terceptAnalyticsAdapter.d.ts').TerceptAnalyticsAdapterOptions} TerceptAnalyticsAdapterOptions
 */

const emptyUrl = '';
const analyticsType = 'endpoint';
const terceptAnalyticsVersion = 'v2.4.0';
const defaultHostName = 'b-s.tercept.com';
const defaultPathName = '/prebid-analytics';
const DEFAULT_ANALYTICS_BATCH_TIMEOUT = 0;
const ANALYTICS_CODE = 'tercept';
// late answers and render results are sent as events, riding on requests the adapter sends anyway
// (initOptions.postAuctionEvents, off unless set)
const DEFAULT_EVENTS_PER_REQUEST = 25;
const MIN_EVENTS_PER_REQUEST = 10; // events are never sent in bursts of one request each
const MAX_EVENTS_PER_REQUEST = 100;
const DEFAULT_EVENTS_MAX_WAIT_MS = 10000; // longer than Prebid's 3 s bidder fetch limit, so late answers are in by then
const MAX_ENDED_AUCTIONS = 100;
// sendBeacon refuses bodies over the browser's 64 KB keepalive limit (KEEPALIVE_MAX_BODY_SIZE in src/ajax.ts),
// so events sent on their own are split to fit
const MAX_BEACON_BODY_BYTES = 64 * 1024;

const getOwnRefererInfo = () => getRefererInfo(activityParams(MODULE_TYPE_ANALYTICS, ANALYTICS_CODE));

/**
 * The hostname, path and search of the window Prebid runs in (what `window.location` returns),
 * read from this module's refererInfo so they are reduced to the origin when page detail is denied.
 */
function getPageLocationFields() {
  try {
    const { hostname, pathname, search } = new URL(getOwnRefererInfo().frameLocation);
    return { host: hostname, path: pathname, search };
  } catch (e) {
    return { host: undefined, path: undefined, search: undefined };
  }
}

/** @type {TerceptAnalyticsAdapterOptions} */
let initOptions;

const pendingAuctions = new Map();

let adUnitMap = new Map();

let lastPageUrl = null;
let lastPageSeq = -1;
let auctionSeq = 0;

// auctions that reached AUCTION_END, kept after their batch is sent so later answers are known to be late
const endedAuctions = new Set();
let postEvents = [];
let postEventsTimer = null;
let eventsSendScheduled = false;
let eventsConfig = resolveEventsConfig();

/**
 * initOptions.postAuctionEvents: true, or { enabled, lateAnswers, renders, maxWait, perRequest }. Anything else
 * (including leaving it out) turns events off. Invalid timings fall back to the defaults.
 */
function resolveEventsConfig(option) {
  const settings = option === true ? {} : option;
  const on = settings !== null && typeof settings === 'object' && settings.enabled !== false;
  const { maxWait, perRequest } = on ? settings : {};
  return {
    lateAnswers: on && settings.lateAnswers !== false,
    renders: on && settings.renders !== false,
    maxWait: Number.isFinite(maxWait) && maxWait >= 0 ? maxWait : DEFAULT_EVENTS_MAX_WAIT_MS,
    perRequest: Number.isInteger(perRequest) && perRequest >= 1
      ? Math.min(Math.max(perRequest, MIN_EVENTS_PER_REQUEST), MAX_EVENTS_PER_REQUEST)
      : DEFAULT_EVENTS_PER_REQUEST
  };
}

function flush(auctionId, useBeacon = false) {
  const auction = pendingAuctions.get(auctionId);
  if (!auction) return;
  clearTimeout(auction.timer);
  // flush order can lag start order; ignore auctions older than the page state already applied
  const isCurrent = auction.seq >= lastPageSeq;
  const isFirst = isCurrent && auction.pageKey !== lastPageUrl;
  if (isCurrent && auction.bids.length) {
    lastPageUrl = auction.pageKey;
    lastPageSeq = auction.seq;
  }
  auction.bids.forEach((bid, i) => {
    bid.is_pl = isFirst && i === 0;
  });
  send({ auctionInit: auction.auctionInit, bids: auction.bids }, useBeacon, auction.pageUrl);
  pendingAuctions.delete(auctionId);
}

var terceptAnalyticsAdapter = Object.assign(adapter(
  {
    emptyUrl,
    analyticsType,
    // on page hide Prebid passes queued events to track() first, then calls onPageHide()
    flushOnPageHide: true
  }), {
  track({ eventType, args }) {
    if (typeof args === 'undefined') return;
    try {
      if (eventType === EVENTS.AUCTION_INIT) {
        const auctionId = args.auctionId;
        adUnitMap.set(auctionId, args.adUnits);

        const refererInfo = getOwnRefererInfo();
        // only first bidderRequest needed, device/site data is identical across all
        const auctionInit = Object.assign({}, args, {
          bidderRequests: args.bidderRequests ? args.bidderRequests.slice(0, 1) : []
        });

        pendingAuctions.set(auctionId, {
          auctionInit,
          bids: [],
          timer: null,
          pageUrl: refererInfo.frameLocation,
          // local only (never sent): detects in-page navigations for is_pl, even when pageUrl is reduced to the origin
          pageKey: getWindowLocation().href,
          seq: auctionSeq++
        });
      } else if (eventType === EVENTS.BID_REQUESTED) {
        mapBidRequests(args).forEach(bid => {
          const auction = pendingAuctions.get(bid.auctionId);
          if (auction) auction.bids.push(bid);
        });
      } else if (eventType === EVENTS.BID_RESPONSE) {
        if (isEnded(args.auctionId)) {
          if (eventsConfig.lateAnswers) recordEvent(lateAnswerEvent('lateBidResponse', args, args.requestId));
        } else {
          updateBid(args.auctionId, args.requestId, mapBidResponse(args, 'response'));
        }
      } else if (eventType === EVENTS.BID_TIMEOUT) {
        args.forEach(item => {
          updateBid(item.auctionId, item.bidId, mapBidResponse(item, 'timeout'));
        });
      } else if (eventType === EVENTS.NO_BID) {
        if (isEnded(args.auctionId)) {
          if (eventsConfig.lateAnswers) recordEvent(lateAnswerEvent('lateNoBid', args, args.bidId));
        } else {
          updateBid(args.auctionId, args.bidId, mapBidResponse(args, 'no_bid'));
        }
      } else if (eventType === EVENTS.AUCTION_END) {
        endedAuctions.add(args.auctionId);
        if (endedAuctions.size > MAX_ENDED_AUCTIONS) {
          endedAuctions.delete(endedAuctions.values().next().value);
        }
        const auction = pendingAuctions.get(args.auctionId);
        if (!auction) return;
        // events reach track() in the order Prebid emitted them, so any answer tracked from here on came after the auction closed
        auction.ended = true;
        // configurable window to collect BID_WON into the batch (and to let late answers and renders ride on it)
        const timeout = initOptions?.analyticsBatchTimeout ?? DEFAULT_ANALYTICS_BATCH_TIMEOUT;
        auction.timer = setTimeout(() => flush(args.auctionId), timeout);
      } else if (eventType === EVENTS.BID_WON) {
        const { adserverAdSlot, pbAdSlot } = getAdSlotData(args.auctionId, args.adUnitCode);
        const winFields = {
          renderStatus: 4,
          renderedSize: args.size,
          ...getPageLocationFields(),
          adserverAdSlot,
          pbAdSlot
        };
        updateBid(args.auctionId, args.requestId, winFields);
        send({
          bidWon: {
            bidId: args.requestId,
            bidderCode: args.bidderCode,
            adUnitCode: args.adUnitCode,
            auctionId: args.auctionId,
            creativeId: args.creativeId,
            transactionId: args.transactionId,
            currency: args.currency,
            cpm: args.cpm,
            netRevenue: args.netRevenue,
            mediaType: args.mediaType,
            statusMessage: args.statusMessage,
            status: args.status,
            timeToRespond: args.timeToRespond,
            requestTimestamp: args.requestTimestamp,
            responseTimestamp: args.responseTimestamp,
            playerWidth: args.playerWidth ?? null,
            playerHeight: args.playerHeight ?? null,
            ...winFields
          }
        });
      } else if (eventType === EVENTS.AD_RENDER_SUCCEEDED || eventType === EVENTS.AD_RENDER_FAILED) {
        if (eventsConfig.renders) {
          // with render events on, a render result is its own event and the bid keeps its auction status (2 or 4)
          recordEvent(renderEvent(eventType === EVENTS.AD_RENDER_SUCCEEDED ? 'adRenderSucceeded' : 'adRenderFailed', args));
        } else if (eventType === EVENTS.AD_RENDER_SUCCEEDED) {
          // otherwise the result is recorded on the bid, as before postAuctionEvents existed
          const bid = args.bid || {};
          const { adserverAdSlot, pbAdSlot } = getAdSlotData(bid.auctionId, bid.adUnitCode);
          updateBid(bid.auctionId, bid.requestId, {
            renderStatus: 7,
            renderTimestamp: Date.now(),
            renderedSize: bid.size,
            ...getPageLocationFields(),
            adserverAdSlot,
            pbAdSlot
          });
        } else {
          const bid = args.bid || {};
          updateBid(bid.auctionId, bid.requestId, {
            renderStatus: 8,
            reason: args.reason,
            message: args.message,
            ...getPageLocationFields()
          });
        }
      } else if (eventType === EVENTS.BIDDER_ERROR) {
        const { bidderRequest, error } = args;
        if (!bidderRequest || !bidderRequest.bids) return;
        bidderRequest.bids.forEach(bid => {
          if (isEnded(bid.auctionId)) {
            if (eventsConfig.lateAnswers) {
              recordEvent(lateAnswerEvent('lateBidderError', bid, bid.bidId, {
                status: 'bidError',
                error: error?.message || error
              }));
            }
            return;
          }
          const { adserverAdSlot, pbAdSlot } = getAdSlotData(bid.auctionId, bid.adUnitCode);
          updateBid(bid.auctionId, bid.bidId, {
            renderStatus: 6,
            status: 'bidError',
            error: error?.message || error,
            adserverAdSlot,
            pbAdSlot
          });
        });
      }
    } catch (e) { /* do not disrupt the publisher page */ }
  },
  onPageHide() {
    // send what is still pending while the page can still send it; buffered events ride on these beacons
    pendingAuctions.forEach((_, auctionId) => flush(auctionId, true));
    sendBufferedEvents();
  }
});

function updateBid(auctionId, bidId, fields) {
  const auction = pendingAuctions.get(auctionId);
  if (!auction) return;
  const bid = auction.bids.find(b => b.bidId === bidId);
  if (!bid) return;
  // a timeout is final: the bidder's late answer (or its NO_BID / BIDDER_ERROR) can still arrive before the batch is
  // sent, and overwriting would report the bid as answered. A timed-out bid that later wins still gets its bidWon request.
  if (bid.renderStatus === 3) return;
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) bid[key] = value;
  }
}

// BID_RESPONSE, NO_BID and BIDDER_ERROR tracked after AUCTION_END came too late for the auction: the bid keeps the
// status it had when the auction closed, and the answer is sent as a late event instead (this also covers bids that
// never got a BID_TIMEOUT, such as the late bids of a bidder that answered other ad units in time)
function isEnded(auctionId) {
  return pendingAuctions.get(auctionId)?.ended === true || endedAuctions.has(auctionId);
}

function eventBase(eventType, auctionId, adUnitCode) {
  const { adserverAdSlot, pbAdSlot } = getAdSlotData(auctionId, adUnitCode);
  return {
    eventType,
    eventTimestamp: Date.now(),
    auctionId,
    adUnitCode,
    adserverAdSlot,
    pbAdSlot,
    ...getPageLocationFields()
  };
}

// args: the bid response (BID_RESPONSE), or the bid request (NO_BID, BIDDER_ERROR)
function lateAnswerEvent(eventType, args, bidId, extra = {}) {
  const record = pendingAuctions.get(args.auctionId)?.bids.find(b => b.bidId === bidId);
  return {
    ...eventBase(eventType, args.auctionId, args.adUnitCode),
    bidId,
    requestId: record?.requestId ?? args.bidderRequestId,
    bidderCode: args.bidderCode || args.bidder,
    cpm: args.cpm,
    currency: args.currency,
    mediaType: args.mediaType,
    creativeId: args.creativeId,
    statusMessage: args.statusMessage,
    timeToRespond: args.timeToRespond,
    requestTimestamp: args.requestTimestamp,
    responseTimestamp: args.responseTimestamp,
    ...extra
  };
}

function renderEvent(eventType, args) {
  const bid = args.bid || {};
  return {
    ...eventBase(eventType, bid.auctionId, bid.adUnitCode),
    bidId: bid.requestId,
    bidderCode: bid.bidderCode || bid.bidder,
    cpm: bid.cpm,
    currency: bid.currency,
    mediaType: bid.mediaType,
    creativeId: bid.creativeId,
    renderedSize: bid.size,
    timeToRespond: bid.timeToRespond,
    requestTimestamp: bid.requestTimestamp,
    responseTimestamp: bid.responseTimestamp,
    reason: args.reason,
    message: args.message
  };
}

function recordEvent(event) {
  // measured once, here: an event JSON cannot hold (a circular or BigInt value) is dropped, so it never reaches a request
  let bytes;
  try {
    bytes = byteSize(event);
  } catch (e) {
    logWarn('Tercept Analytics: dropped an event that cannot be serialized', e);
    return;
  }
  // events ride on the next auction batch; they are sent on their own once perRequest are waiting or after maxWait
  postEvents.push({ event, bytes });
  if (postEvents.length >= eventsConfig.perRequest) {
    scheduleEventsSend();
  } else if (postEventsTimer == null) {
    postEventsTimer = setTimeout(() => {
      postEventsTimer = null;
      scheduleEventsSend();
    }, eventsConfig.maxWait);
  }
}

// telemetry stays off the critical path: one background task sends whatever is buffered when it runs
function scheduleEventsSend() {
  if (eventsSendScheduled) return;
  eventsSendScheduled = true;
  runBackgroundTask(() => {
    eventsSendScheduled = false;
    sendBufferedEvents();
  });
}

// size in bytes of a value as it is sent (JSON, UTF-8)
function byteSize(value) {
  return new Blob([JSON.stringify(value)]).size;
}

// up to perRequest buffered entries ({ event, bytes }), for the request being sent; with maxBytes, only as many as fit
// in it (always at least one, so an event too large on its own is still sent). Events are whole array items, so a
// split never cuts one in two
function takeEvents(maxBytes = Infinity) {
  let count = Math.min(postEvents.length, eventsConfig.perRequest);
  let bytes = 0;
  for (let i = 0; i < count; i++) {
    bytes += postEvents[i].bytes + 1; // and the comma that separates it from the next one
    if (bytes > maxBytes) {
      count = Math.max(i, 1);
      break;
    }
  }
  const taken = postEvents.splice(0, count);
  if (!postEvents.length && postEventsTimer != null) {
    clearTimeout(postEventsTimer);
    postEventsTimer = null;
  }
  return taken;
}

// events that found no batch to ride on, sent with sendBeacon (which accounts for keepalive bytes already in flight),
// at most perRequest per request and split so each body fits in a beacon; called from a background task, and
// synchronously on page hide
function sendBufferedEvents() {
  if (postEventsTimer != null) {
    clearTimeout(postEventsTimer);
    postEventsTimer = null;
  }
  // what the request adds around its events (send() sends { events, initOptions })
  let eventsBudget = MAX_BEACON_BODY_BYTES;
  try {
    eventsBudget -= byteSize({ events: [], initOptions });
  } catch (e) { /* send() drops a request it cannot serialize */ }
  while (postEvents.length) {
    send({ events: takeEvents(eventsBudget).map(entry => entry.event) }, true);
  }
}

function mapBidRequests(params) {
  const arr = [];
  if (typeof params.bids !== 'undefined' && params.bids.length) {
    params.bids.forEach(function (bid) {
      const mediaTypeKeys = Object.keys(bid.mediaTypes || {});
      const mediaType = mediaTypeKeys.length === 1
        ? (bid.mediaTypes.video ? 'video' : bid.mediaTypes.banner ? 'banner' : 'native')
        : null;
      const sizes = bid.mediaTypes?.banner?.sizes
        ? parseSizesInput(bid.mediaTypes.banner.sizes).toString()
        : bid.mediaTypes?.video?.playerSize
          ? parseSizesInput(bid.mediaTypes.video.playerSize).toString()
          : '';
      arr.push({
        bidderCode: bid.bidder,
        bidId: bid.bidId,
        adUnitCode: bid.adUnitCode,
        requestId: bid.bidderRequestId,
        auctionId: bid.auctionId,
        transactionId: bid.transactionId,
        mediaType,
        sizes,
        videoContext: bid.mediaTypes?.video?.context || null,
        renderStatus: 1,
        requestTimestamp: params.auctionStart
      });
    });
  }
  return arr;
}

function getAdSlotData(auctionId, adUnitCode) {
  const auctionAdUnits = adUnitMap?.get(auctionId);

  if (!Array.isArray(auctionAdUnits)) {
    return {};
  }

  const matchingAdUnit = auctionAdUnits.find(au => au.code === adUnitCode);

  return {
    adserverAdSlot: matchingAdUnit?.ortb2Imp?.ext?.data?.adserver?.adslot,
    pbAdSlot: matchingAdUnit?.ortb2Imp?.ext?.data?.pbadslot,
  };
}

function mapBidResponse(bidResponse, status) {
  const { adserverAdSlot, pbAdSlot } = getAdSlotData(bidResponse?.auctionId, bidResponse?.adUnitCode);

  const getRenderStatus = () => {
    if (status === 'timeout') return 3;
    if (status === 'no_bid') return 5;
    return 2;
  };

  return {
    bidderCode: bidResponse.bidder,
    bidId: (status === 'timeout' || status === 'no_bid') ? bidResponse.bidId : bidResponse.requestId,
    adUnitCode: bidResponse.adUnitCode,
    auctionId: bidResponse.auctionId,
    creativeId: bidResponse.creativeId,
    transactionId: bidResponse.transactionId,
    currency: bidResponse.currency,
    cpm: bidResponse.cpm,
    netRevenue: bidResponse.netRevenue,
    renderedSize: null,
    width: bidResponse.width,
    height: bidResponse.height,
    mediaType: bidResponse.mediaType,
    statusMessage: bidResponse.statusMessage,
    status: bidResponse.status,
    renderStatus: getRenderStatus(),
    timeToRespond: bidResponse.timeToRespond,
    requestTimestamp: bidResponse.requestTimestamp,
    responseTimestamp: bidResponse.responseTimestamp,
    renderTimestamp: null,
    reason: null,
    message: null,
    host: null,
    path: null,
    search: null,
    adserverAdSlot,
    pbAdSlot,
    ttl: bidResponse.ttl,
    dealId: bidResponse.dealId,
    adId: bidResponse.adId,
    adserverTargeting: bidResponse.adserverTargeting,
    videoCacheKey: bidResponse.videoCacheKey,
    playerWidth: bidResponse.playerWidth ?? null,
    playerHeight: bidResponse.playerHeight ?? null,
    meta: bidResponse.meta || {}
  };
}

function send(data, useBeacon = false, pageUrl) {
  if (data.auctionInit && pageUrl) {
    // use the URL captured at auction start, not the live window location
    const { hostname, pathname, search } = parseUrl(pageUrl, { decodeSearchAsString: true });
    Object.assign(data.auctionInit, {
      host: hostname,
      path: pathname,
      search
    });
  }
  // buffered events ride on an auction batch sent by ajax (no size limit); page-hide beacons and the small win
  // request stay small, so they are left out of those
  const riding = data.auctionInit && !useBeacon && postEvents.length ? takeEvents() : [];
  if (riding.length) data.events = riding.map(entry => entry.event);
  if (!data.auctionInit && !data.bidWon && !data.events?.length) return;
  data.initOptions = initOptions;

  const terceptAnalyticsRequestUrl = buildUrl({
    protocol: 'https',
    hostname: (initOptions && initOptions.hostName) || defaultHostName,
    pathname: (initOptions && initOptions.pathName) || defaultPathName,
    search: {
      terceptAnalyticsVersion: terceptAnalyticsVersion,
      prebidVersion: 'v' + '$prebid.version$'
    }
  });

  // the body is serialized in one step and sent whole, so a request is always complete JSON, or is not sent at all
  let body;
  try {
    body = JSON.stringify(data);
  } catch (e) {
    // the page put a value JSON cannot hold (a circular or BigInt value) into this request: it is not sent. Events
    // riding on an auction batch were checked when recorded, so they go back to be sent on their own
    logWarn('Tercept Analytics: a request that cannot be serialized was not sent', e);
    if (riding.length) {
      postEvents.unshift(...riding);
      scheduleEventsSend();
    }
    return;
  }
  if (useBeacon && sendBeacon(terceptAnalyticsRequestUrl, new Blob([body], { type: 'text/plain' }))) return;
  // a refused beacon (a body over 64 KB, or no keepalive quota left) is sent as a normal request, so it is not lost.
  // Only the small win request uses keepalive, so concurrent keepalive bodies stay well under the browser's 64 KB budget
  ajax(terceptAnalyticsRequestUrl, undefined, body, data.bidWon
    ? { method: 'POST', contentType: 'text/plain', keepalive: true }
    : { method: 'POST', contentType: 'text/plain' });
}

terceptAnalyticsAdapter.originEnableAnalytics = terceptAnalyticsAdapter.enableAnalytics;
terceptAnalyticsAdapter.enableAnalytics = function (config) {
  initOptions = config.options;
  eventsConfig = resolveEventsConfig(initOptions?.postAuctionEvents);
  terceptAnalyticsAdapter.originEnableAnalytics(config);
};

terceptAnalyticsAdapter.originDisableAnalytics = terceptAnalyticsAdapter.disableAnalytics;
terceptAnalyticsAdapter.disableAnalytics = function () {
  pendingAuctions.forEach(auction => clearTimeout(auction.timer));
  pendingAuctions.clear();
  adUnitMap.clear();
  lastPageUrl = null;
  lastPageSeq = -1;
  auctionSeq = 0;
  endedAuctions.clear();
  postEvents = [];
  clearTimeout(postEventsTimer);
  postEventsTimer = null;
  eventsSendScheduled = false;
  eventsConfig = resolveEventsConfig();
  terceptAnalyticsAdapter.originDisableAnalytics();
};

adapterManager.registerAnalyticsAdapter({
  adapter: terceptAnalyticsAdapter,
  code: ANALYTICS_CODE
});

export default terceptAnalyticsAdapter;
