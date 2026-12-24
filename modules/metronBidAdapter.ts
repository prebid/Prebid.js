import { activityParams } from '../src/activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from '../src/activities/modules.js';
import { getMeta, getPageDocument, getTitle } from '../src/activities/pageDetail.js';
import { type ExtendedResponse, type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import type { BidRequest, BidderRequest } from '../src/adapterManager.js';
import { BANNER } from '../src/mediaTypes.js';
import { ajax } from '../src/ajax.js';
import { deepSetValue, getWindowTop, inIframe, runBackgroundTask } from '../src/utils.js';
import { getAdUnitElement } from '../src/utils/adUnits.js';
import { isPlainObject } from '../src/utils/objects.js';
import { getWinDimensions } from '../src/utils/winDimensions.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { ORTB_MTYPES } from '../libraries/ortbConverter/processors/mediaType.js';
import { addEventTrackers } from '../libraries/pbsExtensions/processors/eventTrackers.js';
import { getConnectionInfo, getConnectionType } from '../libraries/connectionInfo/connectionUtils.js';
import { getDevicePixelRatio } from '../libraries/devicePixelRatio/devicePixelRatio.js';
import { getGptSlotForAdUnitCode } from '../libraries/gptUtils/gptUtils.js';
import { getCurrencyFromBidderRequest } from '../libraries/ortb2Utils/currency.js';
import { getViewability, isViewabilityMeasurable } from '../libraries/percentInView/percentInView.js';
import { getTimeZone } from '../libraries/timezone/timezone.js';
import { isSeleniumDetected, isWebdriverEnabled } from '../libraries/webdriver/webdriver.js';
import { userSync } from '../src/userSync.js';
import type { ORTBImp, ORTBRequest } from '../src/types/ortb/request.d.ts';

/**
 * `siteId` is required. Optional `placementId` is sent as `imp.ext.placementId` and fills an empty `imp.tagid`.
 */
export interface MetronBidParams {
  siteId: string;
  placementId?: string;
}

declare module '../src/adUnits' {
  interface BidderParams {
    metron: MetronBidParams;
  }
}

const BIDDER_CODE = 'metron';
const GVLID = 1464;
const ENDPOINT = 'https://bid.mtrnx.com/v1/request';
const USER_SYNC_PAGE = 'https://scripts.mtrnx.com/user-sync/load-cookie.html';
const COOKIE_SYNC_ENDPOINT = 'https://bid.mtrnx.com/cookie_sync';
const MAX_SYNC_BIDDERS = 10;
const ANALYTICS_ENDPOINT = 'https://e01.atmtd.com/bidanalytics-event/json';

// True until a response answers ext.metron.syncBidders. One list per page is enough.
export const syncControl = { pending: true };

export const dep = {
  ajax,
  schedule: runBackgroundTask,
};

const DEFAULT_TTL = 300;
// Ignore a clock skew that would report more than a minute of pre-request time.
const MAX_AUCTION_ELAPSED_MS = 60000;

const KNOWN_MEDIA_TYPES = new Set(Object.values(ORTB_MTYPES));

const converter = ortbConverter<typeof BIDDER_CODE>({
  context: {
    netRevenue: true,
    ttl: DEFAULT_TTL,
    currency: 'USD',
  },
  overrides: {
    bidResponse: {
      mediaType(orig, bidResponse, bid, context) {
        const prebidType = bid.ext?.prebid?.type;
        if (!context.mediaType && !Object.prototype.hasOwnProperty.call(ORTB_MTYPES, bid.mtype) && KNOWN_MEDIA_TYPES.has(prebidType)) {
          bidResponse.mediaType = prebidType as typeof bidResponse.mediaType;
        }
        orig(bidResponse, bid, context);
      },
      props(orig, bidResponse, bid, context) {
        orig(bidResponse, bid, context);
        if (bidResponse.mediaType) {
          bidResponse.meta = bidResponse.meta || {};
          bidResponse.meta.mediaType = bidResponse.mediaType;
        }
        const upstreamBidder = context.seatbid?.seat;
        const adserverTargeting = { ...(bidResponse.adserverTargeting || {}) };
        if (upstreamBidder) {
          bidResponse.meta = bidResponse.meta || {};
          bidResponse.meta.demandSource = upstreamBidder;
          if (upstreamBidder !== BIDDER_CODE && upstreamBidder !== 'mile-bidder') {
            adserverTargeting.upstream_partner = upstreamBidder;
          }
        }
        bidResponse.adserverTargeting = adserverTargeting;
        addEventTrackers(bidResponse, bid);
      },
    },
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    addViewability(imp, bidRequest);
    addImpSignals(imp, bidRequest);
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);
    addClientSignals(request, bidderRequest, context.bidRequests);
    return request;
  },
});

type MetronBid = BidRequest<typeof BIDDER_CODE>;

function readPath(target: object, path: string): unknown {
  let node: unknown = target;
  for (const key of path.split('.')) {
    if (node == null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

function definedRecord(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value != null && value !== ''));
}

// Fills a missing leaf. When both sides are objects, fills only the keys the publisher left empty.
function fillMissing(target: object, path: string, value: unknown) {
  if (value == null || value === '') return;
  const current = readPath(target, path);
  if (current == null) {
    deepSetValue(target, path, value);
    return;
  }
  if (!isPlainObject(current) || !isPlainObject(value)) return;
  Object.entries(value).forEach(([key, child]) => fillMissing(current, key, child));
}

function topWindow(): Window {
  try {
    return getWindowTop();
  } catch (e) {
    return window;
  }
}

function clientSection(request: ORTBRequest): 'site' | 'app' | 'dooh' {
  if (request.app) return 'app';
  if (request.dooh) return 'dooh';
  return 'site';
}

function paramString(bid: MetronBid, key: keyof MetronBidParams): string | undefined {
  const value = bid.params?.[key];
  return typeof value === 'string' && value ? value : undefined;
}

function siteIdOf(bids: MetronBid[]): string | undefined {
  for (const bid of bids) {
    const id = paramString(bid, 'siteId');
    if (id) return id;
  }
}

function elementSize(imp: ORTBImp, bid: MetronBid): { w?: number, h?: number } {
  const format = imp.banner?.format?.[0];
  if (format?.w && format?.h) return { w: format.w, h: format.h };
  const sizes = bid.mediaTypes?.banner?.sizes || bid.mediaTypes?.video?.playerSize;
  const first = Array.isArray(sizes) ? sizes[0] : undefined;
  const pair = Array.isArray(first) ? first : (Array.isArray(sizes) && typeof first === 'number' ? sizes : undefined);
  if (Array.isArray(pair) && pair.length >= 2) {
    return { w: Number(pair[0]), h: Number(pair[1]) };
  }
  return {};
}

function addViewability(imp: ORTBImp, bid: MetronBid) {
  if (imp.metric?.some(metric => metric.type === 'viewability')) return;
  let element: HTMLElement | null;
  try {
    element = getAdUnitElement(bid);
  } catch (e) {
    return;
  }
  if (!element || !isViewabilityMeasurable(element)) return;
  const amount = getViewability(element, getWindowTop(), elementSize(imp, bid));
  if (typeof amount !== 'number' || Number.isNaN(amount)) return;
  const metric = { type: 'viewability', value: Math.round(amount) / 100, vendor: 'prebid' };
  imp.metric = (imp.metric || []).concat(metric);
}

function addNetwork(request: ORTBRequest) {
  const info = getConnectionInfo();
  if (!info) return;
  fillMissing(request, 'device.connectiontype', getConnectionType());
  const connection = definedRecord({
    type: info.type,
    effectiveType: info.effectiveType,
    downlink: info.downlink,
    downlinkMax: info.downlinkMax,
    rtt: info.rtt,
    saveData: info.saveData,
    bandwidth: info.bandwidth,
  });
  if (!Object.keys(connection).length) return;
  fillMissing(request, 'device.ext.connection', connection);
}

function addVisibility(request: ORTBRequest) {
  try {
    const doc = topWindow().document;
    fillMissing(request, 'device.ext.visibilityState', doc.visibilityState);
    fillMissing(request, 'device.ext.documentHidden', doc.hidden);
  } catch (e) {
    // Visibility is omitted when the top document is not readable.
  }
}

function addDeviceClient(request: ORTBRequest) {
  const pxratio = getDevicePixelRatio();
  if (typeof pxratio === 'number' && Number.isFinite(pxratio)) fillMissing(request, 'device.pxratio', pxratio);
  addNetwork(request);
  fillMissing(request, 'device.geo.utcoffset', -new Date().getTimezoneOffset());
  fillMissing(request, 'device.ext.timezone', getTimeZone());
  fillMissing(request, 'device.ext.webdriver', {
    navigatorWebdriver: isWebdriverEnabled(),
    seleniumDetected: isSeleniumDetected(),
  });
  fillMissing(request, 'device.js', 1);
  fillMissing(request, 'device.ext.clientTimestamp', Math.floor(Date.now() / 1000));
  addVisibility(request);
}

function addPageSignals(request: ORTBRequest, bidderRequest: BidderRequest<typeof BIDDER_CODE>) {
  if (clientSection(request) !== 'site') return;
  const referer = bidderRequest.refererInfo;
  if (referer) {
    fillMissing(request, 'site.ext.frames', definedRecord({
      reachedTop: referer.reachedTop,
      inIframe: inIframe(),
      numIframes: referer.numIframes,
      isAmp: referer.isAmp,
      canonicalUrl: referer.canonicalUrl,
      topmostLocation: referer.topmostLocation,
      refererStack: referer.stack?.length ? referer.stack : undefined,
    }));
  }
  const detail: Record<string, unknown> = {};
  const doc = getPageDocument(activityParams(MODULE_TYPE_BIDDER, bidderRequest.bidderCode || BIDDER_CODE));
  if (doc) {
    const title = getTitle(doc);
    const ogTitle = getMeta(doc, { property: 'og:title' });
    const description = getMeta(doc, { name: 'description' });
    const ogDescription = getMeta(doc, { property: 'og:description' });
    const keywords = getMeta(doc, { name: 'keywords' });
    const ogUrl = getMeta(doc, { property: 'og:url' });
    if (title) {
      detail.title = title;
      fillMissing(request, 'site.content.title', title);
    }
    if (ogTitle) detail.ogTitle = ogTitle;
    if (description) detail.metaDescription = description;
    if (ogDescription) detail.ogDescription = ogDescription;
    if (keywords) detail.metaKeywords = keywords.split(',').map(keyword => keyword.trim()).filter(Boolean);
    if (doc.characterSet) detail.charset = doc.characterSet;
    const scrollWidth = getWinDimensions().document?.documentElement?.scrollWidth;
    const scrollHeight = getWinDimensions().document?.documentElement?.scrollHeight;
    if (scrollWidth || scrollHeight) detail.pageDimensions = { scrollWidth, scrollHeight };
    if (doc.documentElement?.lang) fillMissing(request, 'site.ext.data.documentLang', doc.documentElement.lang);
    if (ogUrl) fillMissing(request, 'site.ext.ogUrl', ogUrl);
  }
  fillMissing(request, 'site.ext.pageDetail', detail);
}

function addConsent(request: ORTBRequest, bidderRequest: BidderRequest<typeof BIDDER_CODE>) {
  const gdpr = bidderRequest.gdprConsent;
  if (gdpr) {
    if (typeof gdpr.gdprApplies === 'boolean') fillMissing(request, 'regs.ext.gdpr', gdpr.gdprApplies ? 1 : 0);
    if (gdpr.consentString) fillMissing(request, 'user.ext.consent', gdpr.consentString);
  }
  if (bidderRequest.uspConsent) fillMissing(request, 'regs.ext.us_privacy', bidderRequest.uspConsent);
  const gpp = bidderRequest.gppConsent;
  if (gpp?.gppString) fillMissing(request, 'regs.gpp', gpp.gppString);
  if (gpp?.applicableSections?.length) fillMissing(request, 'regs.gpp_sid', gpp.applicableSections);
}

function promoteOrtb26(request: ORTBRequest) {
  const schain = readPath(request, 'source.ext.schain');
  if (schain) fillMissing(request, 'source.schain', schain);
  const eids = readPath(request, 'user.ext.eids');
  if (eids) fillMissing(request, 'user.eids', eids);
  const consent = readPath(request, 'user.ext.consent');
  if (consent) fillMissing(request, 'user.consent', consent);
  const gdpr = readPath(request, 'regs.ext.gdpr');
  if (gdpr != null) fillMissing(request, 'regs.gdpr', gdpr);
  const usPrivacy = readPath(request, 'regs.ext.us_privacy');
  if (usPrivacy) fillMissing(request, 'regs.us_privacy', usPrivacy);
  const gpp = readPath(request, 'regs.ext.gpp');
  if (gpp) fillMissing(request, 'regs.gpp', gpp);
  const gppSid = readPath(request, 'regs.ext.gpp_sid');
  if (gppSid) fillMissing(request, 'regs.gpp_sid', gppSid);
}

function addClientSignals(request: ORTBRequest, bidderRequest: BidderRequest<typeof BIDDER_CODE>, bids: MetronBid[]) {
  addDeviceClient(request);
  const siteId = siteIdOf(bids);
  fillMissing(request, 'ext.metron.siteId', siteId);
  addPageSignals(request, bidderRequest);
  addConsent(request, bidderRequest);
  promoteOrtb26(request);
  if (request.user) delete request.user.buyeruid;

  const auctionStart = bidderRequest.auctionStart;
  const timeout = bidderRequest.timeout;
  if (typeof timeout === 'number' && Number.isFinite(timeout)) fillMissing(request, 'ext.metron.tmaxmax', timeout);
  if (typeof auctionStart === 'number' && Number.isFinite(auctionStart)) {
    const elapsed = Math.round(Date.now() - auctionStart);
    if (elapsed >= 0 && elapsed <= MAX_AUCTION_ELAPSED_MS) {
      fillMissing(request, 'ext.metron.auctionElapsedMs', elapsed);
      if (typeof timeout === 'number' && Number.isFinite(timeout)) request.tmax = Math.max(timeout - elapsed, 0);
    }
  }
  const currency = getCurrencyFromBidderRequest(bidderRequest);
  fillMissing(request, 'cur', currency ? [currency] : ['USD']);
  fillMissing(request, 'ext.metron.channel', { name: 'pbjs', version: '$prebid.version$' });
  fillMissing(request, 'ext.metron.adapter', BIDDER_CODE);
  fillMissing(request, 'ext.metron.bidderRequestId', bidderRequest.bidderRequestId);
  fillMissing(request, 'ext.metron.pageViewId', bidderRequest.pageViewId);
  fillMissing(request, 'ext.metron.auctionStart', auctionStart);
  const adUnits = new Set(bids.map(bid => bid.adUnitCode).filter(Boolean));
  if (adUnits.size) fillMissing(request, 'ext.metron.adUnitCount', adUnits.size);
  setSyncBidderSignal(request);
}

function setSyncBidderSignal(request: ORTBRequest) {
  const metron = request.ext?.metron as Record<string, unknown> | undefined;
  if (syncControl.pending && userSync.canBidderRegisterSync('iframe', BIDDER_CODE)) {
    deepSetValue(request, 'ext.metron.syncBidders', true);
    return;
  }
  if (metron && Object.prototype.hasOwnProperty.call(metron, 'syncBidders')) delete metron.syncBidders;
}

function syncBidderCodes(responses: { body?: unknown }[]): string[] | undefined {
  for (const response of responses || []) {
    const listed = readPath((response?.body ?? {}) as object, 'ext.metron.syncBidders');
    if (!Array.isArray(listed)) continue;
    const codes: string[] = [];
    const seen = new Set<string>();
    for (const entry of listed) {
      if (codes.length === MAX_SYNC_BIDDERS) break;
      if (typeof entry !== 'string') continue;
      const code = entry.trim();
      if (!/^[A-Za-z0-9_-]+$/.test(code) || seen.has(code)) continue;
      seen.add(code);
      codes.push(code);
    }
    return codes;
  }
}

function addCounters(imp: ORTBImp, bid: MetronBid) {
  fillMissing(imp, 'ext.counters', definedRecord({
    auctionsCount: bid.auctionsCount,
    bidRequestsCount: bid.bidRequestsCount,
    bidderRequestsCount: bid.bidderRequestsCount,
    bidderWinsCount: bid.bidderWinsCount,
  }));
}

function addGpt(imp: ORTBImp, bid: MetronBid) {
  try {
    const slot = getGptSlotForAdUnitCode(bid.adUnitCode);
    if (slot) {
      const path = slot.getAdUnitPath?.();
      fillMissing(imp, 'ext.gpt.adUnitPath', path);
      fillMissing(imp, 'ext.gpt.elementId', slot.getSlotElementId?.());
    }
  } catch (e) {
    // GPT slot data is omitted when the slot API is not ready.
  }
}

function addImpSignals(imp: ORTBImp, bid: MetronBid) {
  const placementId = paramString(bid, 'placementId');
  fillMissing(imp, 'ext.placementId', placementId);
  fillMissing(imp, 'tagid', placementId);
  fillMissing(imp, 'displaymanager', 'Prebid.js');
  fillMissing(imp, 'displaymanagerver', '$prebid.version$');
  fillMissing(imp, 'ext.adUnitCode', bid.adUnitCode);
  addCounters(imp, bid);
  addGpt(imp, bid);
}

export interface MetronCreativeApi {
  track: (...args: unknown[]) => void;
  call: (...args: unknown[]) => void;
  que: Array<(api: MetronCreativeApi) => void>;
}

function creativePlaceholder(..._args: unknown[]) {
  // Creative calls are accepted and ignored until a behavior is attached.
}

export function installCreativeApi(win: Window = window): MetronCreativeApi {
  const host = win as Window & { metron?: Partial<MetronCreativeApi> };
  const existing = host.metron || {};
  const queued = Array.isArray(existing.que) ? existing.que.slice() : [];
  const api: MetronCreativeApi = {
    track: typeof existing.track === 'function' ? existing.track : creativePlaceholder,
    call: typeof existing.call === 'function' ? existing.call : creativePlaceholder,
    que: [],
  };
  host.metron = api;
  queued.forEach(fn => {
    try {
      if (typeof fn === 'function') fn(api);
    } catch (e) {}
  });
  return api;
}

const EVENT = {
  request: 'metron-bidder-request',
  bids: 'metron-bidder-bids',
  win: 'metron-bidder-win-notify',
  render: 'metron-bidder-render',
  billable: 'metron-bidder-billable',
  timeout: 'metron-bidder-timeout',
} as const;

type TraceEvent = {
  eventType: string;
  bidder: typeof BIDDER_CODE;
  isPBS: false;
  timestamp: number;
  auctionID?: string;
  adUnitCode?: string;
  cpm?: number;
  winningSize?: string;
  winningBidder?: string;
  siteUID?: string;
  page?: string;
  site?: string;
  pageViewID?: string;
  configuredTimeout?: number;
  metaData?: { impressionID: string[] };
  arbitraryData?: string;
};

// The bid request itself does not carry the Prebid auction id. This joins that id to the OpenRTB body until the response comes back.
const requestTrace = new WeakMap<object, { auctionID?: string, pageViewID?: string, siteUID?: string, page?: string, site?: string }>();

function sendEvents(events: TraceEvent[]) {
  if (!events.length) return;
  const body = JSON.stringify(events);
  dep.schedule(() => {
    dep.ajax(ANALYTICS_ENDPOINT, undefined, body, { method: 'POST', keepalive: true });
  });
}

function impressionIDs(ids: Array<string | undefined>): string[] {
  return ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
}

function traceEvent(eventType: string, fields: Omit<TraceEvent, 'eventType' | 'bidder' | 'isPBS' | 'timestamp'>): TraceEvent {
  return { eventType, bidder: BIDDER_CODE, isPBS: false, timestamp: Date.now(), ...fields };
}

function rememberRequest(ortb: ORTBRequest, bidderRequest: BidderRequest<typeof BIDDER_CODE>, bids: MetronBid[]) {
  const site = clientSection(ortb) === 'site' ? ortb.site : undefined;
  requestTrace.set(ortb, {
    auctionID: bidderRequest.auctionId,
    pageViewID: bidderRequest.pageViewId,
    siteUID: siteIdOf(bids),
    page: site?.page || bidderRequest.refererInfo?.page || undefined,
    site: site?.domain || bidderRequest.refererInfo?.domain || undefined,
  });
}

function requestEvent(ortb: ORTBRequest, bids: MetronBid[]): TraceEvent {
  const trace = requestTrace.get(ortb) || {};
  return traceEvent(EVENT.request, {
    auctionID: trace.auctionID,
    pageViewID: trace.pageViewID,
    siteUID: trace.siteUID,
    page: trace.page,
    site: trace.site,
    adUnitCode: bids.length === 1 ? bids[0].adUnitCode : undefined,
    metaData: { impressionID: impressionIDs(bids.map(bid => bid.bidId)) },
    arbitraryData: JSON.stringify(bids.map(bid => ({ impressionID: bid.bidId, adUnitCode: bid.adUnitCode }))),
  });
}

function stampBidTrace(bid: { meta?: object, requestId?: string }, ortb: ORTBRequest) {
  const trace = requestTrace.get(ortb);
  if (!trace) return;
  const meta = (bid.meta || {}) as Record<string, unknown>;
  if (meta.siteUID == null && trace.siteUID) meta.siteUID = trace.siteUID;
  if (meta.page == null && trace.page) meta.page = trace.page;
  if (meta.domain == null && trace.site) meta.domain = trace.site;
  bid.meta = meta;
}

function bidsEvent(ortb: ORTBRequest, bids: Array<{ requestId?: string, cpm?: number, width?: number, height?: number, adUnitCode?: string }>): TraceEvent {
  const trace = requestTrace.get(ortb) || {};
  return traceEvent(EVENT.bids, {
    auctionID: trace.auctionID,
    pageViewID: trace.pageViewID,
    siteUID: trace.siteUID,
    page: trace.page,
    site: trace.site,
    cpm: bids[0]?.cpm,
    metaData: { impressionID: impressionIDs(bids.map(bid => bid.requestId)) },
    arbitraryData: JSON.stringify(bids.map(bid => ({
      impressionID: bid.requestId,
      adUnitCode: bid.adUnitCode,
      cpm: bid.cpm,
      w: bid.width,
      h: bid.height,
    }))),
  });
}

function outcomeEvent(eventType: string, bid: { auctionId?: string, requestId?: string, adUnitCode?: string, cpm?: number, width?: number, height?: number, meta?: object }): TraceEvent {
  const meta = (bid.meta || {}) as { siteUID?: string, page?: string, domain?: string, demandSource?: string };
  const size = bid.width && bid.height ? `${bid.width}x${bid.height}` : undefined;
  return traceEvent(eventType, {
    auctionID: bid.auctionId,
    adUnitCode: bid.adUnitCode,
    cpm: bid.cpm,
    winningSize: size,
    winningBidder: meta.demandSource || BIDDER_CODE,
    siteUID: meta.siteUID,
    page: meta.page,
    site: meta.domain,
    metaData: { impressionID: impressionIDs([bid.requestId]) },
  });
}

const isBidRequestValid: BidderSpec<typeof BIDDER_CODE>['isBidRequestValid'] = (bid) => {
  return !!bid.mediaTypes?.banner && !!paramString(bid, 'siteId');
};

const buildRequests: BidderSpec<typeof BIDDER_CODE>['buildRequests'] = (validBidRequests, bidderRequest) => {
  const groups = new Map<string, MetronBid[]>();
  validBidRequests.forEach(bid => {
    const id = paramString(bid, 'siteId') || '';
    const group = groups.get(id);
    if (group) group.push(bid);
    else groups.set(id, [bid]);
  });
  const requests = Array.from(groups.values()).map(bids => {
    const data = converter.toORTB({ bidRequests: bids, bidderRequest });
    rememberRequest(data, bidderRequest, bids);
    sendEvents([requestEvent(data, bids)]);
    return { method: 'POST' as const, url: ENDPOINT, data };
  });
  return requests.length === 1 ? requests[0] : requests;
};

const interpretResponse: BidderSpec<typeof BIDDER_CODE>['interpretResponse'] = (serverResponse, request) => {
  const body = serverResponse?.body;
  if (body == null || typeof body !== 'object') return [];
  const ortb = request?.data;
  const bids = (converter.fromORTB({ response: body, request: ortb }) as ExtendedResponse).bids || [];
  if (ortb) bids.forEach(bid => stampBidTrace(bid, ortb));
  if (bids.length && ortb) sendEvents([bidsEvent(ortb, bids)]);
  return bids;
};

const onBidWon: BidderSpec<typeof BIDDER_CODE>['onBidWon'] = (bid) => {
  sendEvents([outcomeEvent(EVENT.win, bid)]);
};

const onAdRenderSucceeded: BidderSpec<typeof BIDDER_CODE>['onAdRenderSucceeded'] = (bid) => {
  sendEvents([outcomeEvent(EVENT.render, bid)]);
};

const onBidBillable: BidderSpec<typeof BIDDER_CODE>['onBidBillable'] = (bid) => {
  sendEvents([outcomeEvent(EVENT.billable, bid)]);
};

const onTimeout: BidderSpec<typeof BIDDER_CODE>['onTimeout'] = (timeoutData) => {
  sendEvents(timeoutData.map(bid => traceEvent(EVENT.timeout, {
    auctionID: bid.auctionId,
    adUnitCode: bid.adUnitCode,
    siteUID: paramString(bid, 'siteId'),
    configuredTimeout: bid.timeout,
    metaData: { impressionID: impressionIDs([bid.bidId]) },
  })));
};

const getUserSyncs: BidderSpec<typeof BIDDER_CODE>['getUserSyncs'] = (syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent) => {
  if (!syncOptions?.iframeEnabled || !syncControl.pending) return;
  const codes = syncBidderCodes(serverResponses);
  if (codes == null) return;
  syncControl.pending = false;
  if (!codes.length) return;

  const url = new URL(USER_SYNC_PAGE);
  url.searchParams.set('endpoint', COOKIE_SYNC_ENDPOINT);
  url.searchParams.set('bidders', codes.join(','));
  url.searchParams.set('coop_sync', '0');
  if (gdprConsent) {
    url.searchParams.set('gdpr', gdprConsent.gdprApplies ? '1' : '0');
    url.searchParams.set('gdpr_consent', gdprConsent.consentString || '');
  }
  if (uspConsent) url.searchParams.set('us_privacy', uspConsent);
  if (gppConsent?.gppString) {
    url.searchParams.set('gpp', gppConsent.gppString);
    if (gppConsent.applicableSections?.length) url.searchParams.set('gpp_sid', gppConsent.applicableSections.join(','));
  }
  return [{ type: 'iframe', url: url.href }];
};

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  supportedMediaTypes: [BANNER],
  isBidRequestValid,
  buildRequests,
  interpretResponse,
  getUserSyncs,
  onBidWon,
  onAdRenderSucceeded,
  onBidBillable,
  onTimeout,
};

registerBidder(spec);
installCreativeApi();
