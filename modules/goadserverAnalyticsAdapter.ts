import adapter, { type AnalyticsConfig } from '../libraries/analyticsAdapter/AnalyticsAdapter.js';
import adapterManager from '../src/adapterManager.js';
import { ajax } from '../src/ajax.js';
import { EVENTS } from '../src/constants.js';
import type { Events } from '../src/events.js';
import { getRefererInfo } from '../src/refererDetection.js';
import { activityParams } from '../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../src/activities/modules.js';
import { isNumber, isStr, logError, runBackgroundTask } from '../src/utils.js';

const CODE = 'goadserver';
export const DEFAULT_FLUSH_INTERVAL = 5000;
export const MAX_EVENTS_PER_REQUEST = 500;
// keepalive requests are limited to 64 KiB per body; leave room for the envelope
export const MAX_BODY_SIZE = 60000;

export interface GoadserverAnalyticsOptions {
  /**
   * Domain of the GoAdserver deployment; events are sent to `https://{host}/openrtb2/analytics`.
   */
  host: string;
  /**
   * Publisher token from the GoAdserver panel; the server attributes events by it.
   */
  token: string;
  /**
   * Milliseconds to wait before sending events other than `auctionEnd` (default 5000).
   */
  flushInterval?: number;
}

declare module '../libraries/analyticsAdapter/AnalyticsAdapter' {
  interface AnalyticsProviderConfig {
    [CODE]: {
      options: GoadserverAnalyticsOptions;
    };
  }
}

/** One event as the GoAdserver ingestion endpoint reads it. */
export interface GoadserverEvent {
  eventType: string;
  timestamp: number;
  auctionId?: string;
  adUnitCode?: string;
  bidder?: string;
  bidId?: string;
  cpm?: number;
  currency?: string;
  mediaType?: string;
  creativeId?: string;
  size?: string;
  timeToRespond?: number;
  status?: string;
}

type EventArgs<E extends keyof Events> = Events[E][0];

let endpoint = '';
let token = '';
let flushInterval = DEFAULT_FLUSH_INTERVAL;
let queue: GoadserverEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let sendScheduled = false;

function event(eventType: string, fields: Omit<GoadserverEvent, 'eventType' | 'timestamp'>): GoadserverEvent {
  const ev: GoadserverEvent = { eventType, timestamp: Date.now() };
  Object.entries(fields).forEach(([key, value]) => {
    if (value != null && value !== '') (ev as any)[key] = value;
  });
  return ev;
}

const str = (value: unknown): string | undefined => (value == null ? undefined : String(value));
const num = (value: unknown): number | undefined => (isNumber(value) && isFinite(value as number) ? value as number : undefined);

function bidSize(bid: any): string | undefined {
  if (isStr(bid.size) && bid.size) return bid.size;
  return bid.width && bid.height ? `${bid.width}x${bid.height}` : undefined;
}

function fromBid(eventType: string, bid: EventArgs<typeof EVENTS.BID_RESPONSE>): GoadserverEvent {
  const b = bid as any;
  const ttr = num(b.timeToRespond);
  return event(eventType, {
    auctionId: str(b.auctionId),
    adUnitCode: str(b.adUnitCode),
    bidder: str(b.bidderCode || b.bidder),
    bidId: str(b.requestId),
    cpm: num(b.cpm),
    currency: str(b.currency),
    mediaType: str(b.mediaType),
    creativeId: str(b.creativeId),
    size: bidSize(b),
    timeToRespond: ttr == null ? undefined : Math.round(ttr),
    status: str(b.status),
  });
}

const mappers: { [E in keyof Events]?: (args: EventArgs<E>) => GoadserverEvent[] } = {
  [EVENTS.AUCTION_INIT]: (args) => [event(EVENTS.AUCTION_INIT, { auctionId: str(args.auctionId) })],
  [EVENTS.BID_REQUESTED]: (args) => (args.bids || []).map((bid: any) => event(EVENTS.BID_REQUESTED, {
    auctionId: str(bid.auctionId || args.auctionId),
    adUnitCode: str(bid.adUnitCode),
    bidder: str(args.bidderCode || bid.bidder),
    bidId: str(bid.bidId),
  })),
  [EVENTS.BID_RESPONSE]: (args) => [fromBid(EVENTS.BID_RESPONSE, args)],
  [EVENTS.BID_TIMEOUT]: (args) => (Array.isArray(args) ? args : []).map((bid: any) => event(EVENTS.BID_TIMEOUT, {
    auctionId: str(bid.auctionId),
    adUnitCode: str(bid.adUnitCode),
    bidder: str(bid.bidder),
    bidId: str(bid.bidId),
  })),
  [EVENTS.BID_WON]: (args) => [fromBid(EVENTS.BID_WON, args)],
  [EVENTS.AUCTION_END]: (args) => [event(EVENTS.AUCTION_END, { auctionId: str(args.auctionId) })],
};

function pageHost(): string {
  const domain = getRefererInfo(activityParams(MODULE_TYPE_ANALYTICS, CODE)).domain;
  return domain ? domain.replace(/:\d+$/, '') : '';
}

export function splitBatches(events: GoadserverEvent[]): GoadserverEvent[][] {
  const batches: GoadserverEvent[][] = [];
  let batch: GoadserverEvent[] = [];
  let size = 0;
  events.forEach((ev) => {
    const len = JSON.stringify(ev).length + 1;
    if (batch.length && (batch.length >= MAX_EVENTS_PER_REQUEST || size + len > MAX_BODY_SIZE)) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(ev);
    size += len;
  });
  if (batch.length) batches.push(batch);
  return batches;
}

function send() {
  sendScheduled = false;
  if (timer != null) {
    clearTimeout(timer);
    timer = null;
  }
  if (!queue.length || !endpoint) return;
  const events = queue;
  queue = [];
  const host = pageHost();
  splitBatches(events).forEach((batch) => {
    ajax(endpoint, null, JSON.stringify({ token, host, events: batch }), {
      method: 'POST',
      contentType: 'text/plain',
      keepalive: true,
    });
  });
}

// Events stay in the queue until the background task runs, so a page hide before then still sends them.
function flushSoon() {
  if (sendScheduled) return;
  sendScheduled = true;
  runBackgroundTask(send);
}

function scheduleFlush() {
  if (timer != null) return;
  timer = setTimeout(() => {
    timer = null;
    flushSoon();
  }, flushInterval);
}

function reset() {
  if (timer != null) clearTimeout(timer);
  timer = null;
  queue = [];
  sendScheduled = false;
  endpoint = '';
  token = '';
  flushInterval = DEFAULT_FLUSH_INTERVAL;
}

const goadserverAnalytics = Object.assign(adapter<typeof CODE>({ analyticsType: 'endpoint', flushOnPageHide: true }), {
  track({ eventType, args }: { eventType: keyof Events; args: any }) {
    const mapper = mappers[eventType] as ((a: any) => GoadserverEvent[]) | undefined;
    if (!mapper || !args) return;
    queue.push(...mapper(args));
    if (eventType === EVENTS.AUCTION_END) {
      flushSoon();
    } else {
      scheduleFlush();
    }
  },
  onPageHide() {
    send();
  },
});

const baseEnable = goadserverAnalytics.enableAnalytics;
const baseDisable = goadserverAnalytics.disableAnalytics;

// Partial: this validates what the publisher passed, not what the type asks for.
goadserverAnalytics.enableAnalytics = function (config?: AnalyticsConfig<typeof CODE>) {
  const options: Partial<GoadserverAnalyticsOptions> = config?.options || {};
  if (!isStr(options.host) || !options.host) {
    logError('goadserver analytics: the host option is required');
    return;
  }
  if (!isStr(options.token) || !options.token) {
    logError('goadserver analytics: the token option is required');
    return;
  }
  endpoint = `https://${options.host}/openrtb2/analytics`;
  token = options.token;
  flushInterval = isNumber(options.flushInterval) && options.flushInterval > 0 ? options.flushInterval : DEFAULT_FLUSH_INTERVAL;
  baseEnable.call(this, config);
};

goadserverAnalytics.disableAnalytics = function () {
  reset();
  baseDisable.call(this);
};

adapterManager.registerAnalyticsAdapter({
  adapter: goadserverAnalytics,
  code: CODE,
});

export default goadserverAnalytics;
