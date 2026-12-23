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
// Browsers limit the bodies of all keepalive requests in flight together to 64 KiB. This is the most this adapter puts
// in one body, and in all its keepalive requests in flight, in bytes; it leaves some room for others on the page.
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

interface Batch {
  body: string;
  /** Size of `body` in bytes. */
  size: number;
}

let endpoint = '';
let token = '';
let flushInterval = DEFAULT_FLUSH_INTERVAL;
let queue: GoadserverEvent[] = [];
// batches waiting for earlier ones to complete
let outbox: Batch[] = [];
// not cleared by reset(): requests keep using the browser's quota until they complete
let keepaliveBytesInFlight = 0;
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

// With `analyticsLabels` configured, the base adapter spreads the array of timed-out bids into an object:
// { analyticsLabels, 0: bid, 1: bid }
function timedOutBids(args: any): any[] {
  if (Array.isArray(args)) return args;
  return Object.keys(args).filter((key) => /^\d+$/.test(key)).map((key) => args[key]);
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
  [EVENTS.BID_TIMEOUT]: (args) => timedOutBids(args).map((bid: any) => event(EVENTS.BID_TIMEOUT, {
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

let encoder: TextEncoder | null = null;
function byteSize(text: string): number {
  encoder = encoder || new TextEncoder();
  return encoder.encode(text).length;
}

function toBatches(events: GoadserverEvent[]): Batch[] {
  // the envelope without its closing "]}", so that events are serialized and measured only once
  const head = JSON.stringify({ token, host: pageHost(), events: [] }).slice(0, -2);
  const envelopeSize = byteSize(head) + 2;
  const batches: Batch[] = [];
  let parts: string[] = [];
  let size = envelopeSize;
  const close = () => {
    if (parts.length) batches.push({ body: `${head}${parts.join(',')}]}`, size });
    parts = [];
    size = envelopeSize;
  };
  events.forEach((ev) => {
    const part = JSON.stringify(ev);
    const partSize = byteSize(part) + 1; // with its comma
    if (parts.length >= MAX_EVENTS_PER_REQUEST || size + partSize > MAX_BODY_SIZE) close();
    parts.push(part);
    size += partSize;
  });
  close();
  return batches;
}

function post({ body, size }: Batch, keepalive: boolean) {
  const done = () => {
    if (keepalive) keepaliveBytesInFlight -= size;
    drain();
  };
  ajax(endpoint, {
    success: done,
    error: (e, x) => {
      logError('goadserver analytics: request failed', e, x);
      done();
    }
  }, body, { method: 'POST', contentType: 'text/plain', keepalive });
  if (keepalive) keepaliveBytesInFlight += size;
}

/**
 * Send the waiting batches that fit in the keepalive quota; the others follow as requests complete.
 * When the page is going away there may be no later: send all of them, without keepalive those that don't fit.
 */
function drain(leaving = false) {
  while (outbox.length) {
    const fits = !keepaliveBytesInFlight || keepaliveBytesInFlight + outbox[0].size <= MAX_BODY_SIZE;
    if (!fits && !leaving) return;
    post(outbox.shift()!, fits);
  }
}

function send(leaving = false) {
  sendScheduled = false;
  if (timer != null) {
    clearTimeout(timer);
    timer = null;
  }
  if (!endpoint) return;
  if (queue.length) {
    outbox.push(...toBatches(queue));
    queue = [];
  }
  drain(leaving);
}

// Events stay in the queue until the background task runs, so a page hide before then still sends them.
function flushSoon() {
  if (sendScheduled) return;
  sendScheduled = true;
  runBackgroundTask(() => send());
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
  outbox = [];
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
    send(true);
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
