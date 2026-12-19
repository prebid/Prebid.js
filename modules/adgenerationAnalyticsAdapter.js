import { logInfo, logError, logWarn, runBackgroundTask } from '../src/utils.js';
import adapter from '../libraries/analyticsAdapter/AnalyticsAdapter.js';
import adapterManager, { coppaDataHandler, gdprDataHandler, gppDataHandler, uspDataHandler } from '../src/adapterManager.js';
import { EVENTS } from '../src/constants.js';
import { ajax, fetch } from '../src/ajax.js';
import { getRefererInfo } from '../src/refererDetection.js';

/**
 * @typedef {import('./adgenerationAnalyticsAdapter.d.ts').AdgenerationAnalyticsAdapterOptions} AdgenerationAnalyticsAdapterOptions
 */

const PROVIDER_CODE = 'adgeneration';
const ACP_ID = 2567; // Google Additional Consent provider ID, the same as the adgeneration bid adapter
const ANALYTICS_VERSION = '2.0.0';
const PAYLOAD_VERSION = 1;
const ALLOWED_ENDPOINT_DOMAINS = ['socdm.com', 'scaleout.jp', 'ad-generation.jp'];
/** Auctions remembered for bidWon / adRenderFailed / viewable; the oldest is dropped first. */
const REGISTRY_MAX_AUCTIONS = 50;
const DEFAULT_BATCH_DELAY = 1000;
const MAX_BATCH_DELAY = 5000;
/** Leaves headroom under the 64KB limit of sendBeacon and keepalive. */
const MAX_BODY_BYTES = 60 * 1024;
const SAMPLING_BUCKETS = 10000;
const DEFAULT_CONFIG_URL = 'https://i.socdm.com/sdk/prebid/analytics/config-v1.json';
const CONFIG_VERSION = 1;
const MAX_PENDING_EVENTS = 1000;

const {
  AUCTION_INIT,
  BID_REQUESTED,
  BID_RESPONSE,
  NO_BID,
  BID_TIMEOUT,
  BID_REJECTED,
  AUCTION_END,
  BID_WON,
  AD_RENDER_FAILED,
  BID_VIEWABLE,
} = EVENTS;

const LOG_PREFIX = `${PROVIDER_CODE} analytics: `;

/** Exported for tests. */
export const dep = { fetch, runBackgroundTask };

/** Exported for tests. */
export const locals = {
  /** The base `enabled` flag only turns true after the replay of past events, so this is tracked separately. */
  active: false,
  /** @type {string} */
  configUrl: DEFAULT_CONFIG_URL,
  /**
   * The config file is loaded once per page. On 'failed' nothing is collected or sent.
   * @type {'none'|'loading'|'ready'|'failed'}
   */
  configState: 'none',
  /** @type {Object[]} events received while the config file is loading ({ event, ts }) */
  pendingEvents: [],
  /** @type {number|null} time the event being handled was received, so that held events keep it as their ts */
  eventTs: null,
  /** @type {string|null} */
  endpoint: null,
  ratio: 0,
  batchDelay: DEFAULT_BATCH_DELAY,
  /** @type {Object<string, Object>} auctionId -> data collected until AUCTION_END */
  auctions: {},
  /**
   * Sent ad units of past auctions:
   * auctionId -> { units: { adUnitCode -> { bidId, locationId }[] }, adIds: { adId -> adUnitCode } }
   * @type {Object<string, Object>}
   */
  registry: {},
  /** @type {string[]} registry keys, oldest first */
  registryOrder: [],
  /** @type {Object[]} */
  queue: [],
  /** JSON size of the queued events */
  queueBytes: 0,
  /** @type {*} */
  timer: null,
  /** @type {Object[][]} batches waiting for the background task */
  outbox: [],
  sendScheduled: false,
  /** @type {number|undefined} the publisher's options.sampling */
  sampling: undefined,
  reset() {
    if (this.timer) clearTimeout(this.timer);
    this.active = false;
    this.configUrl = DEFAULT_CONFIG_URL;
    this.configState = 'none';
    this.pendingEvents = [];
    this.eventTs = null;
    this.endpoint = null;
    this.ratio = 0;
    this.batchDelay = DEFAULT_BATCH_DELAY;
    this.auctions = {};
    this.registry = {};
    this.registryOrder = [];
    this.queue = [];
    this.queueBytes = 0;
    this.timer = null;
    this.outbox = [];
    this.sendScheduled = false;
    this.sampling = undefined;
  },
};

function byteLength(str) {
  return new TextEncoder().encode(str).length;
}

/**
 * FNV-1a 32bit over the UTF-8 bytes. The receiver repeats it to know which bidIds were sampled,
 * so it must not change.
 */
export function fnv1a32(str) {
  const bytes = new TextEncoder().encode(String(str));
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function isSampled(bidId, ratio) {
  if (!bidId || !(ratio > 0)) return false;
  return fnv1a32(bidId) % SAMPLING_BUCKETS < Math.round(ratio * SAMPLING_BUCKETS);
}

export function isAllowedEndpoint(value) {
  if (typeof value !== 'string' || !value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return ALLOWED_ENDPOINT_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch (e) {
    return false;
  }
}

function isAdgBidder(bidder) {
  return !!bidder && adapterManager.resolveAlias(bidder) === PROVIDER_CODE;
}

function registerTargets(auctionId, units, adIds) {
  if (!locals.registry[auctionId]) {
    locals.registryOrder.push(auctionId);
  }
  locals.registry[auctionId] = { units, adIds };
  while (locals.registryOrder.length > REGISTRY_MAX_AUCTIONS) {
    delete locals.registry[locals.registryOrder.shift()];
  }
}

function lookupTargets(auctionId, adUnitCode) {
  const entry = locals.registry[auctionId];
  return entry && entry.units[adUnitCode];
}

/** For AD_RENDER_FAILED events without a bid (e.g. CANNOT_FIND_AD). */
function findTargetByAdId(adId) {
  if (!adId) return null;
  for (let i = locals.registryOrder.length - 1; i >= 0; i--) {
    const auctionId = locals.registryOrder[i];
    const adUnitCode = locals.registry[auctionId].adIds[adId];
    if (adUnitCode) return { auctionId, adUnitCode };
  }
  return null;
}

/** adId matches bidWon with bids[] when a bidder returns several bids (it can be missing on BID_REJECTED). */
function pickBidFields(bid) {
  return {
    adId: bid.adId,
    cpm: bid.cpm,
    currency: bid.currency,
    originalCpm: bid.originalCpm,
    originalCurrency: bid.originalCurrency,
    timeToRespond: bid.timeToRespond,
    mediaType: bid.mediaType,
    size: bid.size,
    creativeId: bid.creativeId,
    dealId: bid.dealId,
  };
}

/** multibid renames the extra bids of a bidder (e.g. rub2) for targeting, in place. */
function bidderOf(bid) {
  return bid.originalBidder || bid.bidderCode || bid.bidder;
}

function getBidderEntry(auctionId, adUnitCode, bidder) {
  const auction = locals.auctions[auctionId];
  if (!auction || !adUnitCode || !bidder) return null;
  const unit = (auction.adUnits[adUnitCode] = auction.adUnits[adUnitCode] || { bidders: {} });
  const entry = (unit.bidders[bidder] = unit.bidders[bidder] || {});
  return entry;
}

function onAuctionInit({ auctionId, timestamp }) {
  if (!auctionId) return;
  // An auction whose AUCTION_END the base dropped on a disable never ends here.
  const inProgress = Object.keys(locals.auctions);
  if (inProgress.length >= REGISTRY_MAX_AUCTIONS) delete locals.auctions[inProgress[0]];
  locals.auctions[auctionId] = {
    auctionId,
    timestamp,
    adUnits: {}, // adUnitCode -> { bidders: { [bidder]: {...} } }
    targets: {}, // adUnitCode -> sampled AdGeneration bid requests ({ bidId, locationId })[]
  };
}

/** The AdGeneration ad unit ID (params.id), so the receiver can report per ad unit and publisher. */
function getLocationId(bid) {
  const id = bid.params && bid.params.id;
  return id === undefined || id === null || id === '' ? null : String(id);
}

function onBidRequested({ auctionId, bids = [] }) {
  bids.forEach((bid) => {
    const entry = getBidderEntry(auctionId, bid.adUnitCode, bid.bidder);
    if (!entry) return;
    entry.status = 'requested';
    // The bidId is the imp.id of the request sent to AdGeneration, so the receiver can repeat the
    // decision, even for ad units where AdGeneration timed out.
    if (isAdgBidder(bid.bidder) && isSampled(bid.bidId, locals.ratio)) {
      const targets = locals.auctions[auctionId].targets;
      const list = (targets[bid.adUnitCode] = targets[bid.adUnitCode] || []);
      if (!list.some((t) => t.bidId === bid.bidId)) {
        list.push({ bidId: bid.bidId, locationId: getLocationId(bid) });
      }
    }
  });
}

function onBidResponse(bid) {
  const entry = getBidderEntry(bid.auctionId, bid.adUnitCode, bidderOf(bid));
  if (!entry) return;
  entry.status = 'bid';
  // multiformat and multibid can give several bids per bidder
  (entry.bids = entry.bids || []).push(pickBidFields(bid));
}

function onNoBid({ auctionId, adUnitCode, bidder }) {
  const entry = getBidderEntry(auctionId, adUnitCode, bidder);
  if (entry && entry.status !== 'bid') entry.status = 'noBid';
}

function onBidTimeout(args) {
  // with analytics labels the base turns the array into {analyticsLabels, 0: bid, 1: bid}
  const bids = Array.isArray(args)
    ? args
    : Object.keys(args || {}).filter((k) => k !== 'analyticsLabels').map((k) => args[k]);
  bids.forEach(({ auctionId, adUnitCode, bidder }) => {
    const entry = getBidderEntry(auctionId, adUnitCode, bidder);
    if (entry && entry.status !== 'bid') entry.status = 'timeout';
  });
}

function onBidRejected(bid) {
  const entry = getBidderEntry(bid.auctionId, bid.adUnitCode, bidderOf(bid));
  if (!entry) return;
  if (entry.status !== 'bid') entry.status = 'rejected';
  (entry.rejectedBids = entry.rejectedBids || []).push({
    ...pickBidFields(bid),
    reason: bid.rejectionReason,
  });
}

/** Queues one auctionEnd event per sampled AdGeneration bid request, with the status of every bidder of its ad unit. */
function onAuctionEnd({ auctionId }) {
  const auction = locals.auctions[auctionId];
  if (!auction) return;
  delete locals.auctions[auctionId];
  const codes = Object.keys(auction.targets).filter((code) => auction.adUnits[code]);
  if (!codes.length) return;

  // rejected bids are never rendered, so their adIds are not needed for adRenderFailed
  const units = {};
  const adIds = {};
  codes.forEach((code) => {
    const targets = auction.targets[code];
    units[code] = targets;
    const bidders = auction.adUnits[code].bidders;
    Object.keys(bidders).forEach((bidder) => {
      (bidders[bidder].bids || []).forEach(({ adId }) => {
        if (adId) adIds[adId] = code;
      });
    });
    targets.forEach((target) => {
      enqueue(buildEvent('auctionEnd', target, auctionId, code, { bidders }));
    });
  });
  registerTargets(auctionId, units, adIds);
}

function enqueueFollowUp(type, auctionId, adUnitCode, data) {
  const targets = lookupTargets(auctionId, adUnitCode);
  if (!targets) return;
  targets.forEach((target) => enqueue(buildEvent(type, target, auctionId, adUnitCode, data)));
}

function onBidWon(bid) {
  enqueueFollowUp('bidWon', bid.auctionId, bid.adUnitCode, {
    bidder: bidderOf(bid),
    ...pickBidFields(bid),
  });
}

function onAdRenderFailed(args) {
  const bid = args.bid;
  const adId = args.adId || (bid && bid.adId);
  const target = bid
    ? { auctionId: bid.auctionId, adUnitCode: bid.adUnitCode }
    : findTargetByAdId(adId);
  if (!target) return;
  enqueueFollowUp('adRenderFailed', target.auctionId, target.adUnitCode, {
    adId,
    reason: args.reason,
    message: args.message,
  });
}

function onBidViewable(bid) {
  enqueueFollowUp('viewable', bid.auctionId, bid.adUnitCode, {
    adId: bid.adId,
    bidder: bidderOf(bid),
    mediaType: bid.mediaType,
  });
}

/**
 * The data goes under a key named after the type (e.g. auctionEnd: {...}), so the receiver can read each
 * type with its own schema.
 * @param {string} type auctionEnd, bidWon, adRenderFailed or viewable
 * @param {{bidId: string, locationId: (string|null)}} target the sampled AdGeneration bid request
 */
export function buildEvent(type, target, auctionId, adUnitCode, payload) {
  return {
    type,
    ts: locals.eventTs != null ? locals.eventTs : Date.now(),
    bidId: target.bidId,
    locationId: target.locationId,
    auctionId,
    adUnitCode,
    [type]: payload,
  };
}

/** Page level values, sent once per body. */
export function buildEnvelope() {
  const envelope = {
    v: PAYLOAD_VERSION,
    analyticsVersion: ANALYTICS_VERSION,
    pbjsVersion: '$prebid.version$',
    page: getRefererInfo().page || window.location.href,
  };
  // the base drops whole pages at this rate, so the receiver can scale the counts back up
  if (locals.sampling !== undefined) envelope.sampling = locals.sampling;
  return addConsentData(envelope);
}

function addConsentData(report) {
  const usp = uspDataHandler.getConsentData();
  if (usp) {
    report.usPrivacy = usp;
  }
  const gdpr = gdprDataHandler.getConsentData();
  if (gdpr) {
    report.gdpr = Number(Boolean(gdpr.gdprApplies));
    report.gdprConsent = gdpr.consentString || '';
  }
  const gpp = gppDataHandler.getConsentData();
  if (gpp) {
    report.gpp = gpp.gppString;
    report.gppSid = gpp.applicableSections;
  }
  if (coppaDataHandler.getCoppa()) {
    report.coppa = Number(coppaDataHandler.getCoppa());
  }
  return report;
}

/**
 * The first queued event starts the timer, later ones do not extend it. Even a batchDelay of 0 goes
 * through the timer, so the events queued in the same task are sent in one request.
 */
function enqueue(event) {
  if (!locals.active || !locals.endpoint) return;
  const eventBytes = byteLength(JSON.stringify(event));
  // envelope + events, the commas between the events and some room for the wrapping
  const overhead = byteLength(JSON.stringify(buildEnvelope())) + 20;
  if (overhead + eventBytes > MAX_BODY_BYTES) {
    logWarn(`${LOG_PREFIX}${event.type} event is larger than ${MAX_BODY_BYTES} bytes, not sent`);
    return;
  }
  if (locals.queue.length && overhead + locals.queueBytes + eventBytes + locals.queue.length > MAX_BODY_BYTES) {
    sendLater();
  }
  locals.queue.push(event);
  locals.queueBytes += eventBytes;
  if (!locals.timer) {
    locals.timer = setTimeout(sendLater, locals.batchDelay);
  }
}

function takeQueue() {
  if (locals.timer) {
    clearTimeout(locals.timer);
    locals.timer = null;
  }
  if (!locals.queue.length) return;
  locals.outbox.push(locals.queue);
  locals.queue = [];
  locals.queueBytes = 0;
}

/** Sends the queued events on the background task queue, off the critical path. */
function sendLater() {
  if (!locals.active) return;
  takeQueue();
  scheduleOutbox();
}

function scheduleOutbox() {
  if (!locals.outbox.length || locals.sendScheduled) return;
  locals.sendScheduled = true;
  dep.runBackgroundTask(() => {
    locals.sendScheduled = false;
    sendOutbox();
  });
}

/** Sends the queued events now. Used on pagehide, when a background task may never run. */
export function flush() {
  // while disabled the queue is kept and sent after the next enable
  if (!locals.active) return;
  takeQueue();
  sendOutbox();
}

function sendOutbox() {
  if (!locals.active || !locals.endpoint) return;
  const batches = locals.outbox;
  locals.outbox = [];
  batches.forEach((events) => send({ ...buildEnvelope(), events }));
}

/** The send time lets the receiver drop automated requests to the bare endpoint. */
export function buildSendUrl(endpoint, now = Date.now()) {
  const url = new URL(endpoint);
  url.searchParams.set('t', String(now));
  return url.toString();
}

/**
 * Like sendBeacon, but without cookies: a no-cors keepalive fetch, so the request outlives the page and
 * the response, which nothing reads, needs no CORS headers. JSON goes as text/plain, allowed in no-cors.
 */
function send(payload) {
  dep.fetch(buildSendUrl(locals.endpoint), {
    method: 'POST',
    mode: 'no-cors',
    keepalive: true,
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(payload),
  }).catch(() => {});
  logInfo(`${LOG_PREFIX}report sent`, payload);
}

function handleEvent({ eventType, args }) {
  switch (eventType) {
    case AUCTION_INIT:
      onAuctionInit(args);
      break;
    case BID_REQUESTED:
      onBidRequested(args);
      break;
    case BID_RESPONSE:
      onBidResponse(args);
      break;
    case NO_BID:
      onNoBid(args);
      break;
    case BID_TIMEOUT:
      onBidTimeout(args);
      break;
    case BID_REJECTED:
      onBidRejected(args);
      break;
    case AUCTION_END:
      onAuctionEnd(args);
      break;
    case BID_WON:
      onBidWon(args);
      break;
    case AD_RENDER_FAILED:
      onAdRenderFailed(args);
      break;
    case BID_VIEWABLE:
      onBidViewable(args);
      break;
    default:
      break;
  }
}

function dispatch(event, ts) {
  locals.eventTs = ts;
  try {
    handleEvent(event);
  } finally {
    locals.eventTs = null;
  }
}

function track(event) {
  if (locals.configState === 'loading') {
    if (locals.pendingEvents.length < MAX_PENDING_EVENTS) {
      locals.pendingEvents.push({ event, ts: Date.now() });
    }
    return;
  }
  if (locals.configState !== 'ready') return;
  dispatch(event, Date.now());
}

// On pagehide / hidden, the base hands over its debounced events, then onPageHide sends the queue
// without waiting for the timer, which would not fire after the page is gone.
const adgAnalytics = Object.assign(adapter({ analyticsType: 'endpoint', flushOnPageHide: true }), {
  track,
  onPageHide: flush,
});

/** Returns false when nothing can be sent with this config. */
export function applyConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || cfg.v !== CONFIG_VERSION) {
    logError(`${LOG_PREFIX}unsupported config version, nothing will be sent`, cfg && cfg.v);
    return false;
  }
  if (!isAllowedEndpoint(cfg.endpoint)) {
    logError(`${LOG_PREFIX}config endpoint must be https on socdm.com, scaleout.jp or ad-generation.jp, nothing will be sent`, cfg.endpoint);
    return false;
  }
  locals.endpoint = cfg.endpoint;

  const ratio = cfg.ratio;
  if (typeof ratio === 'number' && ratio >= 0 && ratio <= 1) {
    locals.ratio = ratio;
  } else {
    logError(`${LOG_PREFIX}config ratio must be a number between 0 and 1, using 0`, ratio);
    locals.ratio = 0;
  }

  const delay = cfg.batchDelay;
  if (typeof delay === 'number' && delay >= 0 && delay <= MAX_BATCH_DELAY) {
    locals.batchDelay = delay;
  } else {
    if (delay !== undefined) logError(`${LOG_PREFIX}config batchDelay must be 0-${MAX_BATCH_DELAY} ms, using ${DEFAULT_BATCH_DELAY}`, delay);
    locals.batchDelay = DEFAULT_BATCH_DELAY;
  }
  return true;
}

function configLoaded(responseText) {
  let cfg = null;
  try {
    cfg = JSON.parse(responseText);
  } catch (e) {
    logError(`${LOG_PREFIX}config is not valid JSON, nothing will be sent`, locals.configUrl);
  }
  if (!cfg || !applyConfig(cfg)) {
    configFailed();
    return;
  }
  locals.configState = 'ready';
  logInfo(`${LOG_PREFIX}config loaded`, cfg);
  // While disabled, keep the held events until the next enable: handling them now would drop their
  // auctions on AUCTION_END without queuing anything, and the base does not replay them.
  if (locals.active) dispatchPendingEvents();
}

function dispatchPendingEvents() {
  const pending = locals.pendingEvents;
  locals.pendingEvents = [];
  pending.forEach(({ event, ts }) => dispatch(event, ts));
}

function configFailed() {
  locals.configState = 'failed';
  locals.pendingEvents = [];
  locals.endpoint = null;
}

function loadConfig(url) {
  locals.configState = 'loading';
  ajax(url, {
    success: configLoaded,
    error(statusText) {
      logError(`${LOG_PREFIX}could not load config, nothing will be sent`, url, statusText);
      configFailed();
    },
  }, null, { method: 'GET' });
}

export function isValidConfigUrl(value) {
  if (typeof value !== 'string' || !value) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch (e) {
    return false;
  }
}

function resolveOptions(options) {
  ['endpoint', 'ratio', 'batchDelay'].forEach((key) => {
    if (options[key] !== undefined) {
      logWarn(`${LOG_PREFIX}options.${key} is ignored, it comes from the config file (options.configUrl)`);
    }
  });
  if (options.configUrl === undefined) {
    locals.configUrl = DEFAULT_CONFIG_URL;
  } else if (isValidConfigUrl(options.configUrl)) {
    locals.configUrl = options.configUrl;
  } else {
    logError(`${LOG_PREFIX}configUrl must be an https URL, nothing will be sent`, options.configUrl);
    locals.configUrl = null;
  }
}

/** On a re-enable that options.sampling leaves out, what an earlier enable collected is not sent either. */
function dropCollected() {
  if (locals.timer) {
    clearTimeout(locals.timer);
    locals.timer = null;
  }
  locals.queue = [];
  locals.queueBytes = 0;
  locals.outbox = [];
  locals.pendingEvents = [];
  locals.auctions = {};
}

/**
 * @param {{provider: string, options?: AdgenerationAnalyticsAdapterOptions}} config
 */
function enableAnalyticsWrapper(config) {
  const options = (config && config.options) || {};
  // The base redraws options.sampling on every enable without exposing the result, so draw here and
  // hand it a sampling that cannot disagree.
  const kept = options.sampling === undefined || Math.random() < parseFloat(options.sampling);
  if (!kept) dropCollected();
  locals.active = true;
  // not loaded again on the disable / enable of a consent change
  if (locals.configState === 'none') {
    resolveOptions(options);
    if (locals.configUrl) {
      loadConfig(locals.configUrl);
    } else {
      configFailed();
    }
  } else if (locals.configState === 'ready' && locals.pendingEvents.length) {
    // the config file arrived while disabled; handle the held events before the base replays newer ones
    dispatchPendingEvents();
  }
  const sampling = parseFloat(options.sampling);
  locals.sampling = Number.isFinite(sampling) ? sampling : undefined;
  logInfo(`${LOG_PREFIX}enabled`, config);
  adgAnalytics.originEnableAnalytics(options.sampling === undefined
    ? config
    : { ...config, options: { ...options, sampling: kept ? 1 : 0 } });
  scheduleOutbox();
  if (locals.queue.length && !locals.timer) {
    locals.timer = setTimeout(sendLater, locals.batchDelay);
  }
}

adgAnalytics.originEnableAnalytics = adgAnalytics.enableAnalytics;
adgAnalytics.enableAnalytics = enableAnalyticsWrapper;

adgAnalytics.originDisableAnalytics = adgAnalytics.disableAnalytics;
adgAnalytics.disableAnalytics = function () {
  // On a consent change, refreshAnalytics disables then enables again, and the base replays only the
  // events after the last tracked one. Keep locals so the auctions in progress survive; just stop sending.
  locals.active = false;
  if (locals.timer) {
    clearTimeout(locals.timer);
    locals.timer = null;
  }
  adgAnalytics.originDisableAnalytics();
};

adapterManager.registerAnalyticsAdapter({
  adapter: adgAnalytics,
  code: PROVIDER_CODE,
  acpId: ACP_ID,
});

export default adgAnalytics;
