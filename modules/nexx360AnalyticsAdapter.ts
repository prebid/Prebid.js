import { noCredsAjax } from '../src/ajax.js';
import adapter from '../libraries/analyticsAdapter/AnalyticsAdapter.js';
import { type AnalyticsConfig } from '../libraries/analyticsAdapter/AnalyticsAdapter.js';
import { EVENTS } from '../src/constants.js';
import adapterManager from '../src/adapterManager.js';
import { auctionManager } from '../src/auctionManager.js';
import { logInfo, logError } from '../src/utils.js';
import { getRefererInfo } from '../src/refererDetection.js';
import { activityParams } from '../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../src/activities/modules.js';
import { getFrameLocationPart } from '../libraries/urlUtils/urlUtils.js';
import { Nexx360ImpressionAuction, Nexx360ServerAuction } from '../libraries/nexx360Utils/types.js';

const analyticsType = 'endpoint';
const ANALYTICS_CODE = 'nexx360';
const NEXX360_BIDDER_CODE = 'nexx360';
const GVLID = 965;
const DEFAULT_ENDPOINT = 'https://monitoring.nexx360.io';

const {
  AUCTION_INIT,
  AUCTION_END,
  BID_REQUESTED,
  BID_RESPONSE,
  BID_WON,
  BID_TIMEOUT,
  BIDDER_DONE,
  AD_RENDER_SUCCEEDED,
  AD_RENDER_FAILED,
} = EVENTS;

const EVENT_TYPE_MAP: Record<string, string> = {
  [AUCTION_INIT]: 'auctionInit',
  [BID_REQUESTED]: 'bidRequested',
  [BID_RESPONSE]: 'bidResponse',
  [BID_WON]: 'bidWon',
  [BID_TIMEOUT]: 'bidTimeout',
  [AD_RENDER_SUCCEEDED]: 'adRenderSucceeded',
  [AD_RENDER_FAILED]: 'adRenderFailed',
};

// --- Types ---

/** Publisher-facing options for `pbjs.enableAnalytics({provider: 'nexx360'})` */
export interface Nexx360AnalyticsOptions {
  /** Nexx360 publisher (account) ID. Required. */
  publisherId: string;
  /** Collector base URL. Defaults to https://monitoring.nexx360.io */
  endpoint?: string;
  /** Optional label to segment A/B test traffic in reports */
  abTestLabel?: string;
}

declare module '../libraries/analyticsAdapter/AnalyticsAdapter' {
  interface AnalyticsProviderConfig {
    nexx360: {
      options: Nexx360AnalyticsOptions;
    }
  }
}

/** Options after defaults are applied */
interface AnalyticsOptions {
  publisherId: string;
  endpoint: string;
  abTestLabel?: string;
}

interface Ortb2Imp {
  ext?: {
    gpid?: string;
  };
}

interface AuctionInitAdUnitBid {
  bidder: string;
}

interface AuctionInitAdUnit {
  code: string;
  mediaTypes: Record<string, unknown>;
  ortb2Imp?: Ortb2Imp;
  bids?: AuctionInitAdUnitBid[];
}

interface Eid {
  source: string;
  uids?: { id: string; atype?: number }[];
}

interface BidderRequest {
  ortb2?: {
    user?: {
      ext?: {
        eids?: Eid[];
      };
    };
  };
}

interface AuctionInitArgs {
  auctionId: string;
  adUnits?: AuctionInitAdUnit[];
  bidderRequests?: BidderRequest[];
  timeout: number;
}

interface BidRequestBid {
  bidder: string;
  adUnitCode: string;
  bidId: string;
  ortb2Imp?: Ortb2Imp;
  sizes?: [number, number] | [number, number][];
}

interface BidRequestedArgs {
  auctionId: string;
  bidderCode: string;
  bids?: BidRequestBid[];
}

interface BidMeta {
  demandSource?: string;
  advertiserDomains?: string[];
}

interface BidFloorData {
  floorValue?: number;
  floorRule?: string;
  floorRuleValue?: number;
  floorCurrency?: string;
  cpmAfterAdjustments?: number;
  matchedFields?: Record<string, string>;
}

interface BidResponseArgs {
  auctionId: string;
  bidderCode?: string;
  bidder?: string;
  adUnitCode: string;
  adUnitId?: string;
  cpm: number;
  currency: string;
  width?: number;
  height?: number;
  timeToRespond: number;
  requestId: string;
  statusMessage: string;
  meta?: BidMeta;
  floorData?: BidFloorData;
}

interface BidWonArgs {
  auctionId: string;
  bidderCode?: string;
  bidder?: string;
  adUnitCode: string;
  adUnitId?: string;
  cpm: number;
  currency: string;
  width?: number;
  height?: number;
  requestId: string;
  meta?: BidMeta;
  floorData?: BidFloorData;
}

/** The bidder request emitted on BIDDER_DONE; nexx360Utils' interpretResponse stores the server auction on it. */
interface BidderDoneArgs {
  auctionId: string;
  bidderCode?: string;
  serverAuctionData?: Nexx360ServerAuction;
}

interface BidTimeoutBid {
  auctionId: string;
  bidder: string;
  adUnitCode: string;
  bidId: string;
  ortb2Imp?: Ortb2Imp;
  sizes?: [number, number] | [number, number][];
}

interface AdRenderBid {
  auctionId?: string;
  bidder?: string;
  bidderCode?: string;
  adUnitCode: string;
  adUnitId?: string;
  adId?: string;
  cpm?: number;
  currency?: string;
  width?: number;
  height?: number;
  mediaType?: string;
  requestId?: string;
  timeToRespond?: number;
  source?: string;
  status?: string;
  ttl?: number;
  creativeId?: string;
  netRevenue?: boolean;
  meta?: BidMeta;
  floorData?: BidFloorData;
}

interface AdRenderArgs {
  bid?: AdRenderBid;
  adId?: string;
  reason?: string;
}

// --- Event payloads ---

type ConnectionType = 'client' | 'nexx360';

interface BaseEvent {
  eventType: string;
  auctionId: string;
  timestamp: number;
  publisherId: string;
  prebidVersion: string;
  referrer: string;
  domain: string;
  connectionType: ConnectionType;
  gpid?: string;
  abTestLabel?: string;
}

// --- Auction-scoped events ---

type BaseAuctionEvent = BaseEvent;

interface AdUnitEventPayload {
  code: string;
  mediaTypes: Record<string, unknown>;
  gpid?: string;
  bids: { bidder: string }[];
}

interface IdSolutionsPayload {
  id5?: boolean;
  firstId?: boolean;
  euid2?: boolean;
  liveramp?: boolean;
}

interface AuctionInitEvent extends BaseAuctionEvent {
  adUnits: AdUnitEventPayload[];
  timeout: number;
  idSolutions?: IdSolutionsPayload;
  refreshIndex: number;
}

interface BidRequestBidPayload {
  bidder: string;
  adUnitCode: string;
  bidId: string;
  gpid?: string;
  sizes: string[];
}

interface BidRequestedEvent extends BaseAuctionEvent {
  bidderCode: string;
  bids: BidRequestBidPayload[];
}

interface BidTimeoutBidPayload {
  bidder: string;
  adUnitCode: string;
  bidId: string;
  gpid?: string;
  sizes: string[];
}

interface BidTimeoutEvent extends BaseAuctionEvent {
  bids: BidTimeoutBidPayload[];
}

// --- Bid & Impression events ---

interface FloorDataPayload {
  floorValue?: number;
  floorRule?: string;
  floorCurrency?: string;
  cpmAfterAdjustments?: number;
}

interface BaseBidImpressionEvent extends BaseEvent {
  clientSsp?: string;
  fullSsp?: string;
  adUnitCode: string;
  cpm?: number;
  currency?: string;
  size?: string;
  requestId?: string;
  floorData?: FloorDataPayload;
}

interface BidResponseEvent extends BaseBidImpressionEvent {
  clientSsp: string;
  fullSsp: string;
  cpm: number;
  currency: string;
  requestId: string;
  timeToRespond: number;
  statusMessage: string;
  /** Set when the bid reached the auction after it completed, i.e. too late to compete */
  late?: true;
}

interface BidWonEvent extends BaseBidImpressionEvent {
  clientSsp: string;
  fullSsp: string;
  cpm: number;
  currency: string;
  requestId: string;
}

interface AdRenderEvent extends BaseBidImpressionEvent {
  adId?: string;
  mediaType?: string;
  timeToRespond?: number;
  source?: string;
  status?: string;
  ttl?: number;
  creativeId?: string;
  netRevenue?: boolean;
  reason?: string;
}

// --- Server auction ---

interface ServerAuctionEvent extends BaseEvent {
  eventType: 'serverAuction';
  serverAuctionId: string;
  serverTimestamp: number;
  impressions: Nexx360ImpressionAuction[];
  totalImpressions: number;
  totalSspsCalled: number;
  totalBidsReceived: number;
  totalTimeouts: number;
  totalErrors: number;
  auctionTimeMs: number;
}

type AnalyticsEvent =
  | AuctionInitEvent
  | BidRequestedEvent
  | BidResponseEvent
  | BidWonEvent
  | BidTimeoutEvent
  | AdRenderEvent
  | ServerAuctionEvent;

type TrackArgs =
  | AuctionInitArgs
  | BidRequestedArgs
  | BidResponseArgs
  | BidWonArgs
  | BidTimeoutBid[]
  | BidderDoneArgs
  | AdRenderArgs
  | { auctionId: string };

// --- State ---

let analyticsOptions: AnalyticsOptions = {
  publisherId: '',
  endpoint: DEFAULT_ENDPOINT,
  abTestLabel: undefined,
};

// Events of auctions that have not been flushed yet, by auctionId.
let auctionCache: Record<string, AnalyticsEvent[]> = {};
// Auctions whose AUCTION_END was tracked: a bidResponse tracked after it is late. A late bid comes
// seconds after its auction, so only the most recent ones are kept (a Set iterates oldest first).
export const MAX_ENDED_AUCTIONS = 100;
const endedAuctions = new Set<string>();
let auctionCount = 0;

// --- Helpers ---

function formatSize(width?: number, height?: number): string | undefined {
  return width && height ? `${width}x${height}` : undefined;
}

function formatSizes(sizes?: [number, number] | [number, number][]): string[] {
  if (!Array.isArray(sizes) || sizes.length === 0) return [];
  // Prebid also allows a single size as a flat tuple, e.g. `[300, 250]`.
  if (typeof sizes[0] === 'number') {
    const [width, height] = sizes as [number, number];
    return typeof height === 'number' ? [`${width}x${height}`] : [];
  }
  return (sizes as [number, number][]).map(s => `${s[0]}x${s[1]}`);
}

/** True for the nexx360 bidder and its aliases, built-in or added by the publisher with `aliasBidder`. */
function isNexx360(bidderCode?: string): boolean {
  return !!bidderCode && adapterManager.resolveAlias(bidderCode) === NEXX360_BIDDER_CODE;
}

function getConnectionType(bidderCode?: string): ConnectionType {
  return isNexx360(bidderCode) ? 'nexx360' : 'client';
}

function resolveBidderCode(bidderCode?: string, meta?: BidMeta): string {
  if (isNexx360(bidderCode) && meta?.demandSource) {
    return meta.demandSource;
  }
  return bidderCode || '';
}

const ID_SOLUTION_SOURCES: Record<keyof IdSolutionsPayload, string> = {
  id5: 'id5-sync.com',
  firstId: 'first-id.fr',
  euid2: 'uidapi.com',
  liveramp: 'liveramp.com',
};

function extractIdSolutions(bidderRequests?: BidderRequest[]): IdSolutionsPayload | undefined {
  if (!bidderRequests || bidderRequests.length === 0) return undefined;
  const eids = bidderRequests[0]?.ortb2?.user?.ext?.eids;
  if (!eids || eids.length === 0) return undefined;
  const sources = new Set(eids.map(eid => eid.source));
  const result: IdSolutionsPayload = {};
  let hasAny = false;
  Object.keys(ID_SOLUTION_SOURCES).forEach((key) => {
    const k = key as keyof IdSolutionsPayload;
    if (sources.has(ID_SOLUTION_SOURCES[k])) {
      result[k] = true;
      hasAny = true;
    }
  });
  return hasAny ? result : undefined;
}

function extractFloorData(floorData?: BidFloorData): FloorDataPayload | undefined {
  if (!floorData || floorData.floorValue == null) return undefined;
  return {
    floorValue: floorData.floorValue,
    floorRule: floorData.floorRule,
    floorCurrency: floorData.floorCurrency,
    cpmAfterAdjustments: floorData.cpmAfterAdjustments,
  };
}

/** Bids carry no ortb2Imp: read the gpid from the bid's request, else from its ad unit. */
function getBidGpid(requestId?: string, adUnitId?: string): string | undefined {
  const { index } = auctionManager;
  return (index.getBidRequest({ requestId })?.ortb2Imp?.ext?.gpid ??
    index.getAdUnit({ adUnitId })?.ortb2Imp?.ext?.gpid) as string | undefined;
}

function createBaseEvent(
  eventType: string,
  auctionId: string,
  connectionType: ConnectionType = 'client',
): BaseEvent {
  const refererInfo = getRefererInfo(activityParams(MODULE_TYPE_ANALYTICS, ANALYTICS_CODE));
  return {
    eventType: EVENT_TYPE_MAP[eventType] || eventType,
    auctionId,
    timestamp: Date.now(),
    publisherId: analyticsOptions.publisherId,
    prebidVersion: '$prebid.version$',
    referrer: refererInfo.frameLocation ?? '',
    domain: getFrameLocationPart(refererInfo, 'hostname') ?? '',
    connectionType,
    ...(analyticsOptions.abTestLabel ? { abTestLabel: analyticsOptions.abTestLabel } : {}),
  };
}

// --- Event builders ---

interface BidImpressionInput {
  eventType: string;
  auctionId: string;
  rawBidderCode: string;
  meta?: BidMeta;
  adUnitCode: string;
  adUnitId?: string;
  cpm?: number;
  currency?: string;
  width?: number;
  height?: number;
  requestId?: string;
  floorData?: BidFloorData;
}

function createBidImpressionEvent(input: BidImpressionInput): BaseBidImpressionEvent {
  const event: BaseBidImpressionEvent = {
    ...createBaseEvent(input.eventType, input.auctionId, getConnectionType(input.rawBidderCode)),
    clientSsp: input.rawBidderCode,
    fullSsp: resolveBidderCode(input.rawBidderCode, input.meta),
    adUnitCode: input.adUnitCode,
    gpid: getBidGpid(input.requestId, input.adUnitId),
    cpm: input.cpm,
    currency: input.currency,
    size: formatSize(input.width, input.height),
    requestId: input.requestId,
  };
  const floorData = extractFloorData(input.floorData);
  if (floorData) event.floorData = floorData;
  return event;
}

function buildAuctionInitEvent(args: AuctionInitArgs): AuctionInitEvent {
  const refreshIndex = auctionCount;
  auctionCount++;
  const event: AuctionInitEvent = {
    ...createBaseEvent(AUCTION_INIT, args.auctionId),
    adUnits: (args.adUnits || []).map((adUnit: AuctionInitAdUnit): AdUnitEventPayload => ({
      code: adUnit.code,
      mediaTypes: adUnit.mediaTypes,
      gpid: adUnit.ortb2Imp?.ext?.gpid,
      bids: (adUnit.bids || []).map((bid: AuctionInitAdUnitBid) => ({
        bidder: bid.bidder,
      })),
    })),
    timeout: args.timeout,
    refreshIndex,
  };
  const idSolutions = extractIdSolutions(args.bidderRequests);
  if (idSolutions) event.idSolutions = idSolutions;
  return event;
}

function buildBidRequestedEvent(args: BidRequestedArgs): BidRequestedEvent {
  const event: BidRequestedEvent = {
    ...createBaseEvent(BID_REQUESTED, args.auctionId, getConnectionType(args.bidderCode)),
    bidderCode: args.bidderCode,
    bids: (args.bids || []).map((bid: BidRequestBid): BidRequestBidPayload => ({
      bidder: bid.bidder,
      adUnitCode: bid.adUnitCode,
      bidId: bid.bidId,
      gpid: bid.ortb2Imp?.ext?.gpid,
      sizes: formatSizes(bid.sizes),
    })),
  };
  return event;
}

function buildBidResponseEvent(args: BidResponseArgs): BidResponseEvent {
  return {
    ...createBidImpressionEvent({
      eventType: BID_RESPONSE,
      auctionId: args.auctionId,
      rawBidderCode: args.bidderCode || args.bidder || '',
      meta: args.meta,
      adUnitCode: args.adUnitCode,
      adUnitId: args.adUnitId,
      cpm: args.cpm,
      currency: args.currency,
      width: args.width,
      height: args.height,
      requestId: args.requestId,
      floorData: args.floorData,
    }),
    timeToRespond: args.timeToRespond,
    statusMessage: args.statusMessage,
    // track() runs after a debounce, when Prebid may already report the auction as completed, so
    // lateness comes from event order: the queue keeps it, and a late bid follows AUCTION_END.
    ...(endedAuctions.has(args.auctionId) && { late: true }),
  } as BidResponseEvent;
}

function buildBidWonEvent(args: BidWonArgs): BidWonEvent {
  return createBidImpressionEvent({
    eventType: BID_WON,
    auctionId: args.auctionId,
    rawBidderCode: args.bidderCode || args.bidder || '',
    meta: args.meta,
    adUnitCode: args.adUnitCode,
    adUnitId: args.adUnitId,
    cpm: args.cpm,
    currency: args.currency,
    width: args.width,
    height: args.height,
    requestId: args.requestId,
    floorData: args.floorData,
  }) as BidWonEvent;
}

function buildBidTimeoutEvent(args: BidTimeoutBid[]): BidTimeoutEvent[] {
  const events: BidTimeoutEvent[] = [];
  const bidsByAuction: Record<string, BidTimeoutBidPayload[]> = {};

  (args || []).forEach((bid: BidTimeoutBid) => {
    const { auctionId } = bid;
    if (!bidsByAuction[auctionId]) {
      bidsByAuction[auctionId] = [];
    }
    bidsByAuction[auctionId].push({
      bidder: bid.bidder,
      adUnitCode: bid.adUnitCode,
      bidId: bid.bidId,
      gpid: bid.ortb2Imp?.ext?.gpid,
      sizes: formatSizes(bid.sizes),
    });
  });

  Object.keys(bidsByAuction).forEach((auctionId: string) => {
    events.push({
      ...createBaseEvent(BID_TIMEOUT, auctionId),
      bids: bidsByAuction[auctionId],
    });
  });

  return events;
}

function buildAdRenderEvent(eventType: string, args: AdRenderArgs): AdRenderEvent {
  const bid: AdRenderBid = args.bid || {} as AdRenderBid;
  const event: AdRenderEvent = {
    ...createBidImpressionEvent({
      eventType,
      auctionId: bid.auctionId || 'unknown',
      rawBidderCode: bid.bidder || bid.bidderCode || '',
      meta: bid.meta,
      adUnitCode: bid.adUnitCode,
      adUnitId: bid.adUnitId,
      cpm: bid.cpm,
      currency: bid.currency,
      width: bid.width,
      height: bid.height,
      requestId: bid.requestId,
      floorData: bid.floorData,
    }),
    adId: args.adId || bid.adId,
    mediaType: bid.mediaType,
    timeToRespond: bid.timeToRespond,
    source: bid.source,
    status: bid.status,
    ttl: bid.ttl,
    creativeId: bid.creativeId,
    netRevenue: bid.netRevenue,
  };
  if (eventType === AD_RENDER_FAILED) {
    event.reason = args.reason;
  }
  return event;
}

function buildServerAuctionEvent(auctionId: string, data: Nexx360ServerAuction): ServerAuctionEvent {
  return {
    ...createBaseEvent('serverAuction', auctionId, 'nexx360'),
    eventType: 'serverAuction',
    serverAuctionId: data.auctionId,
    serverTimestamp: data.timestamp,
    impressions: data.impressions,
    totalImpressions: data.totalImpressions,
    totalSspsCalled: data.totalSspsCalled,
    totalBidsReceived: data.totalBidsReceived,
    totalTimeouts: data.totalTimeouts,
    totalErrors: data.totalErrors,
    auctionTimeMs: data.auctionTimeMs,
  };
}

// --- Transport ---

function sendEvents(events: AnalyticsEvent[]): void {
  if (!events || events.length === 0) {
    return;
  }

  const endpoint = `${analyticsOptions.endpoint}/events`;

  // Send as text/plain (a CORS "simple request") with no credentials so the
  // cross-origin POST avoids a preflight OPTIONS round-trip. The body is still
  // a JSON string; the collector parses it regardless of content type.
  noCredsAjax(endpoint, {
    success: () => {
      logInfo(`Nexx360 Analytics: sent ${events.length} events`);
    },
    error: (error: string) => {
      logError(`Nexx360 Analytics: failed to send events: ${error}`);
    },
  }, JSON.stringify(events), {
    contentType: 'text/plain',
    method: 'POST',
    // Low-priority telemetry: let the request survive page navigation.
    keepalive: true,
  });
}

function sendSingleEvent(event: AnalyticsEvent): void {
  sendEvents([event]);
}

/** Buffers an event until its auction is flushed; once flushed (or never seen), sends it on its own. */
function bufferEvent(auctionId: string, event: AnalyticsEvent): void {
  const events = auctionCache[auctionId];
  if (events) {
    events.push(event);
  } else {
    sendSingleEvent(event);
  }
}

function flushAuctionEvents(auctionId: string): void {
  const events = auctionCache[auctionId];
  delete auctionCache[auctionId];
  sendEvents(events);
}

// --- Adapter ---

export const nexx360AnalyticsAdapter = Object.assign(adapter({ analyticsType, flushOnPageHide: true }), {
  track({ eventType, args }: { eventType: string; args: TrackArgs }) {
    if (!analyticsOptions.publisherId) {
      return;
    }

    try {
      switch (eventType) {
        // --- Auction-scoped events: buffered, flushed after AUCTION_END; sent on their own if later ---

        case AUCTION_INIT: {
          const initArgs = args as AuctionInitArgs;
          auctionCache[initArgs.auctionId] = [buildAuctionInitEvent(initArgs)];
          // A publisher may reuse an auctionId (requestBids({auctionId})): it is a new auction.
          endedAuctions.delete(initArgs.auctionId);
          break;
        }

        case BID_REQUESTED: {
          const reqArgs = args as BidRequestedArgs;
          bufferEvent(reqArgs.auctionId, buildBidRequestedEvent(reqArgs));
          break;
        }

        case BID_RESPONSE: {
          const respArgs = args as BidResponseArgs;
          bufferEvent(respArgs.auctionId, buildBidResponseEvent(respArgs));
          break;
        }

        case BIDDER_DONE: {
          const doneArgs = args as BidderDoneArgs;
          if (doneArgs.serverAuctionData) {
            bufferEvent(doneArgs.auctionId, buildServerAuctionEvent(doneArgs.auctionId, doneArgs.serverAuctionData));
          }
          break;
        }

        case BID_TIMEOUT: {
          const events = buildBidTimeoutEvent(args as BidTimeoutBid[]);
          events.forEach((event: BidTimeoutEvent) => bufferEvent(event.auctionId, event));
          break;
        }

        case AUCTION_END: {
          // Prebid emits the last bidder's BIDDER_DONE after the done() call that ends the
          // auction, so it reaches us after AUCTION_END in the same tick: flush on the next one.
          const endArgs = args as { auctionId: string };
          endedAuctions.add(endArgs.auctionId);
          if (endedAuctions.size > MAX_ENDED_AUCTIONS) {
            endedAuctions.delete(endedAuctions.values().next().value);
          }
          setTimeout(() => flushAuctionEvents(endArgs.auctionId), 0);
          break;
        }

        // --- Impression events: sent immediately ---

        case BID_WON: {
          sendSingleEvent(buildBidWonEvent(args as BidWonArgs));
          break;
        }

        case AD_RENDER_SUCCEEDED:
        case AD_RENDER_FAILED: {
          sendSingleEvent(buildAdRenderEvent(eventType, args as AdRenderArgs));
          break;
        }

        default:
          break;
      }
    } catch (error) {
      logError(`Nexx360 Analytics: error processing event ${eventType}:`, error);
    }
  },
});

const originEnableAnalytics = nexx360AnalyticsAdapter.enableAnalytics;

// Partial, because this validates what the publisher actually passed rather
// than what the configuration type asks for.
nexx360AnalyticsAdapter.enableAnalytics = function(config: { options?: Partial<Nexx360AnalyticsOptions> }) {
  const options = config.options || {};

  if (!options.publisherId) {
    logError('Nexx360 Analytics: publisherId is required');
    return;
  }

  analyticsOptions = {
    publisherId: options.publisherId,
    endpoint: options.endpoint || DEFAULT_ENDPOINT,
    abTestLabel: options.abTestLabel,
  };

  logInfo(`Nexx360 Analytics: enabled with publisherId ${analyticsOptions.publisherId}`);

  originEnableAnalytics.call(this, config as AnalyticsConfig<'nexx360'>);
};

const originDisableAnalytics = nexx360AnalyticsAdapter.disableAnalytics;

nexx360AnalyticsAdapter.disableAnalytics = function() {
  auctionCache = {};
  endedAuctions.clear();
  originDisableAnalytics.call(this);
};

adapterManager.registerAnalyticsAdapter({
  adapter: nexx360AnalyticsAdapter,
  code: ANALYTICS_CODE,
  gvlid: GVLID,
});

export default nexx360AnalyticsAdapter;
