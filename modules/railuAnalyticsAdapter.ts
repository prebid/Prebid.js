// Railu analytics adapter for Prebid.js.
//
// It listens to Prebid's auction events (and, when Google Publisher Tag is on the page, slotRenderEnded) and sends one
// small observation per auction to Railu after the ad has rendered: every slot, its format, how many bidders answered,
// the top bid, who won and at what price. No user identifiers, no cookies, no change to the auction; it never bids.
// Sent as background work after rendering (Prebid's runBackgroundTask, then a beacon), never on the critical path.
//
//   pbjs.enableAnalytics({ provider: 'railu', options: { tagid: 't_xxxxxxxxxxxxxx', sample: 1 } });
import adapter from '../libraries/analyticsAdapter/AnalyticsAdapter.js';
import adapterManager from '../src/adapterManager.js';
import { EVENTS } from '../src/constants.js';
import { ajax, sendBeacon } from '../src/ajax.js';
import { runBackgroundTask } from '../src/utils.js';
import { getRefererInfo } from '../src/refererDetection.js';
import { activityParams } from '../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../src/activities/modules.js';

const ANALYTICS_CODE = 'railu';
const DEFAULT_ENDPOINT = 'https://api.railu.ai/v1/observe';
const SEND_AFTER_MS = 3000; // time after auctionEnd for bidWon and the render to arrive

export type RailuAnalyticsOptions = {
  /** Your public Railu tag ID (console, Connect your supply): reports count as yours on your own domains. */
  tagid: string;
  /** Share of page views to report, 0 to 1 (default 1; 0 reports none). Railu weighs each report by 1 / sample. */
  sample?: number;
  /** Override the report endpoint (staging). */
  endpoint?: string;
};

declare module '../libraries/analyticsAdapter/AnalyticsAdapter' {
  interface AnalyticsProviderConfig {
    [ANALYTICS_CODE]: {
      options: RailuAnalyticsOptions;
    };
  }
}

export const OBS_VERSION = 1;
export const MAX_SLOTS = 50;
export const MAX_AUCTIONS = 20; // auctions held at once; the oldest goes first, so a long page never grows the map

const FORMATS = ['banner', 'video', 'native'];
const declaredOf = (mt: any): string[] => Object.keys(mt || {}).filter((k) => FORMATS.indexOf(k) !== -1 && mt[k]); // the ad unit's order
const bidFmt = (b: any): string | null => (b && FORMATS.indexOf(b.mediaType) !== -1 ? b.mediaType : null);
const sizeList = (s: any): string[] => (Array.isArray(s) ? (Array.isArray(s[0]) ? s : [s]) : []).filter((x: any) => Array.isArray(x) && x.length === 2).slice(0, 6).map((x: any) => x[0] + 'x' + x[1]);
// the sizes of each declared format, so a slot is reported with the sizes of the format that sold
const sizesByFormat = (mt: any): Record<string, string[]> => ({
  ...(mt?.banner ? { banner: sizeList(mt.banner.sizes) } : {}),
  ...(mt?.video ? { video: sizeList(mt.video.playerSize) } : {}),
});
const cpm = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : 0; };

// plain arrays and objects (no Map or Set), so the module needs no extra polyfills on older browsers; the lists stay short
type Slot = { key: string; code: string; formats: string[]; sizes: Record<string, string[]>; asked: string[]; bids: any[]; winner: any; rendered: boolean | null; empty: boolean | null };
type Auction = { id: string; slots: Slot[]; domain: string };

export function makeCollector() {
  let auctions: Auction[] = []; // oldest first
  let done: string[] = []; // auctions already reported: a late event never brings one back (bounded below)
  const find = (id: string): Auction | null => auctions.find((x) => x.id === id) || null;
  // GPT renders that came before their auction's events (Prebid's analytics queue can lag the render): kept briefly and
  // given to the next auction that has the slot
  let early: { code: string; isEmpty: boolean; t: number }[] = [];
  const get = (id: string, create = true): Auction | null => {
    let a = find(id);
    if (!a && create && done.indexOf(id) === -1) {
      a = { id, slots: [], domain: '' }; auctions.push(a);
      if (auctions.length > MAX_AUCTIONS) auctions = auctions.slice(-MAX_AUCTIONS);
    }
    return a || null;
  };
  // the page as the auction's bid requests saw it: refererInfo honours the publisher's pageUrl and page-detail settings
  const domainOf = (args: any): string => { const br = Array.isArray(args.bidderRequests) ? args.bidderRequests.find((r: any) => r?.refererInfo?.domain) : null; return br ? String(br.refererInfo.domain) : ''; };
  const slot = (a: Auction, code: string): Slot => {
    let s = a.slots.find((x) => x.key === code);
    if (!s) { s = { key: code, code: String(code).slice(0, 80), formats: [], sizes: {}, asked: [], bids: [], winner: null, rendered: null, empty: null }; a.slots.push(s); }
    return s;
  };
  const setRendered = (s: Slot, isEmpty: boolean) => { s.rendered = !isEmpty; s.empty = !!isEmpty; };
  return {
    on(type: string, args: any, now = Date.now()) {
      if (!args) return;
      if (type === 'auctionInit') {
        const a = get(args.auctionId); if (!a) return; a.domain = a.domain || domainOf(args);
        early = early.filter((r) => now - r.t < SEND_AFTER_MS);
        for (const u of args.adUnits || []) {
          const s = slot(a, u.code); s.formats = declaredOf(u.mediaTypes); s.sizes = sizesByFormat(u.mediaTypes);
          (u.bids || []).forEach((b: any) => { if (b?.bidder && s.asked.indexOf(String(b.bidder)) === -1) s.asked.push(String(b.bidder)); });
          const i = early.findIndex((r) => r.code === u.code);
          if (i >= 0) { setRendered(s, early[i].isEmpty); early.splice(i, 1); }
        }
      } else if (type === 'bidResponse') {
        const a = get(args.auctionId, false); if (!a) return;
        slot(a, args.adUnitCode).bids.push({ bidder: String(args.bidderCode || args.bidder || ''), cpm: cpm(args.cpm), format: bidFmt(args) });
      } else if (type === 'auctionEnd') {
        const a = get(args.auctionId, false); if (a) a.domain = a.domain || domainOf(args);
      } else if (type === 'bidWon') {
        const a = get(args.auctionId, false); if (!a) return;
        slot(a, args.adUnitCode).winner = { bidder: String(args.bidderCode || args.bidder || ''), cpm: cpm(args.cpm), deal: args.dealId ? String(args.dealId).slice(0, 64) : null, format: bidFmt(args) };
      }
    },
    // Google Publisher Tag slotRenderEnded, matched by ad unit code (the slot element id or ad unit path) to ONE auction:
    // the newest one whose slot has not rendered yet; with none yet, kept for the auction whose events are still queued
    rendered(code: string, isEmpty: boolean, now = Date.now()) {
      let target: Slot | null = null;
      auctions.forEach((a) => { const s = a.slots.find((x) => x.key === code); if (s && s.rendered === null) target = s; });
      if (target) setRendered(target, isEmpty); else early.push({ code, isEmpty, t: now });
      if (early.length > MAX_SLOTS) early.shift();
    },
    auction(id: string): Auction | null { return find(id); },
    drop(id: string) { auctions = auctions.filter((x) => x.id !== id); done.push(id); if (done.length > 200) done = done.slice(-200); },
    clear() { auctions = []; done = []; early = []; },
    size() { return auctions.length; },
  };
}

/** The observation for one ended auction: what the beacon carries. */
export function observation(a: Auction | null, { tagid = '', domain = '', sample = 1 }: { tagid?: string; domain?: string; sample?: number } = {}) {
  if (!a) return null;
  const slots = [];
  for (const s of a.slots.slice(0, MAX_SLOTS)) {
    const top = s.bids.reduce((m, b) => Math.max(m, b.cpm), 0);
    // the format that sold: the winner's media type, else the top bid's, else the first the ad unit declares
    const best = s.bids.reduce((m, b) => (b.cpm > (m ? m.cpm : -1) ? b : m), null);
    const format = s.winner?.format || best?.format || s.formats[0] || 'banner';
    slots.push({
      code: s.code,
      format,
      ...(s.formats.length > 1 ? { formats: s.formats } : {}),
      sizes: s.sizes[format] || s.sizes[s.formats[0]] || [],
      asked: s.asked.length,
      bids: s.bids.length,
      top_cpm: top,
      winner: s.winner ? { bidder: s.winner.bidder.slice(0, 40), cpm: s.winner.cpm, deal: s.winner.deal } : null,
      rendered: s.rendered,
      empty: s.empty,
    });
  }
  // `tid` is the field name Railu's endpoint reads
  return { v: OBS_VERSION, tid: String(tagid), domain: String(domain).toLowerCase().slice(0, 120), sample: Number(sample) > 0 ? Math.min(1, Number(sample)) : 1, slots };
}

const collector = makeCollector();
let opts = { tagid: '', sample: 1, endpoint: DEFAULT_ENDPOINT };
let sampled = true;
let generation = 0; // bumped by enable and disable: a report queued under an earlier one is never sent
let pending: ReturnType<typeof setTimeout>[] = []; // the timers of reports not yet sent (disableAnalytics cancels them)
let gptListener: ((e: any) => void) | null = null;
let active = false;

// A sample rate is kept as the publisher set it: 0 reports nothing; only an absent or invalid value defaults to 1.
export function sampleRate(v: unknown): number { const n = Number(v); return v === undefined || v === null || v === '' || !Number.isFinite(n) ? 1 : Math.max(0, Math.min(1, n)); }

// The page's domain as the auction's bid requests carry it; the shared referer detection, under this module's activity
// params, when the auction has none.
function pageDomain(a: Auction): string {
  let d = a.domain;
  if (!d) { try { d = getRefererInfo(activityParams(MODULE_TYPE_ANALYTICS, ANALYTICS_CODE)).domain; } catch (e) { d = ''; } }
  return String(d || '').replace(/^www\./, '');
}

function send(auctionId: string, gen: number) {
  const a = collector.auction(auctionId); collector.drop(auctionId);
  if (!a || !active || gen !== generation || !sampled || !opts.tagid) return;
  const body = JSON.stringify(observation(a, { tagid: opts.tagid, domain: pageDomain(a), sample: opts.sample }));
  const url = opts.endpoint + '?tid=' + encodeURIComponent(opts.tagid);
  runBackgroundTask(() => {
    if (!active || gen !== generation) return; // disabled, or disabled and enabled again, while the task waited
    try { if (sendBeacon(url, new Blob([body], { type: 'text/plain' }))) return; } catch (e) { /* fall through */ }
    ajax(url, null, body, { method: 'POST', contentType: 'text/plain', withCredentials: false, keepalive: true });
  });
}

const EVENT_NAMES = { [EVENTS.AUCTION_INIT]: 'auctionInit', [EVENTS.BID_RESPONSE]: 'bidResponse', [EVENTS.AUCTION_END]: 'auctionEnd', [EVENTS.BID_WON]: 'bidWon' };

const railuAnalytics: any = Object.assign(adapter({ analyticsType: 'endpoint' } as any), {
  track({ eventType, args }: { eventType: string; args: any }) {
    if (!sampled) return;
    const t = EVENT_NAMES[eventType]; if (!t) return;
    collector.on(t, args);
    if (t === 'auctionEnd') {
      const gen = generation;
      const id = setTimeout(() => { pending = pending.filter((x) => x !== id); send(args.auctionId, gen); }, SEND_AFTER_MS);
      pending.push(id);
    }
  },
});

railuAnalytics.originEnableAnalytics = railuAnalytics.enableAnalytics;
railuAnalytics.enableAnalytics = function (config: any) {
  const o = config?.options || {};
  opts = { tagid: String(o.tagid || ''), sample: sampleRate(o.sample), endpoint: String(o.endpoint || DEFAULT_ENDPOINT) };
  sampled = opts.sample > 0 && Math.random() < opts.sample;
  generation += 1; active = true;
  // Google Publisher Tag, when present: did the slot render (filled) or stay empty
  try {
    const g = (window as any).googletag = (window as any).googletag || { cmd: [] };
    gptListener = (e) => { if (!active) return; const s = e.slot; collector.rendered(s.getSlotElementId(), e.isEmpty); collector.rendered(s.getAdUnitPath(), e.isEmpty); };
    const fn = gptListener;
    g.cmd.push(() => { if (active && fn === gptListener) g.pubads().addEventListener('slotRenderEnded', fn); });
  } catch (e) { /* no GPT */ }
  railuAnalytics.originEnableAnalytics(config);
};

// disableAnalytics: stop, cancel the reports not yet sent, remove the GPT listener and forget the auctions in memory
railuAnalytics.originDisableAnalytics = railuAnalytics.disableAnalytics;
railuAnalytics.disableAnalytics = function (...args: any[]) {
  active = false; generation += 1;
  pending.forEach((id) => clearTimeout(id));
  pending = [];
  const fn = gptListener; gptListener = null;
  if (fn) { try { const g = (window as any).googletag; if (g?.cmd) g.cmd.push(() => { try { g.pubads().removeEventListener('slotRenderEnded', fn); } catch (e) { /* older GPT */ } }); } catch (e) { /* no GPT */ } }
  collector.clear();
  railuAnalytics.originDisableAnalytics.apply(this, args);
};

adapterManager.registerAnalyticsAdapter({ adapter: railuAnalytics, code: ANALYTICS_CODE });
export default railuAnalytics;
