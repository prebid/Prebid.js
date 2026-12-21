// Railu bid adapter for Prebid.js. Formats: banner, video (instream and outstream), native. No cookies, no user syncs.
// The server side is POST https://api.railu.ai/v1/ortb/bid; its adm is what Railu's /serve tag returns (VAST, banner HTML
// or OpenRTB Native 1.2) with Railu's signed trackers inside.
import { deepSetValue, isPlainObject } from '../src/utils.js';
import { type AdapterRequest, type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, NATIVE, VIDEO, type MediaType } from '../src/mediaTypes.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import type { BidRequest, ClientBidderRequest } from '../src/adapterManager.js';

const BIDDER_CODE = 'railu';
export const RAILU_ENDPOINT = 'https://api.railu.ai/v1/ortb/bid';
// video and native only where this Prebid build includes them
const FORMATS: MediaType[] = [BANNER, ...(FEATURES.VIDEO ? [VIDEO] as const : []), ...(FEATURES.NATIVE ? [NATIVE] as const : [])];

export type RailuBidParams = {
  /** Your public Railu tag ID (console, Connect your supply): bids count as yours on your own verified domains. */
  tagid?: string;
  /** Your registered Railu source key. */
  source?: string;
  /** `true`: Railu answers a fixed sample bid that is never billed. Defaults to the request's `ortb2.test`. */
  test?: boolean;
  /** Override the bid endpoint (staging). */
  endpoint?: string;
};

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: RailuBidParams;
  }
}

const str = (v: unknown, n: number): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : '');

// Test bids are never billed, so test and live ad units never share a request. A bid param overrides the request's ortb2.test.
function isTest(bid: BidRequest<typeof BIDDER_CODE>, bidderRequest: ClientBidderRequest<typeof BIDDER_CODE>): boolean {
  const t = bid.params?.test;
  if (t != null) return t === true || (t as unknown) === 1;
  return bidderRequest?.ortb2?.test === 1;
}

// Map the answer's native assets onto the ids the request used: an asset whose id the request asked for, with the same kind,
// keeps it; any other is matched by kind (title, image by type, data by type).
function nativeForRequest(n: any, impNative: any): any {
  let req: any; try { req = impNative && JSON.parse(impNative.request); } catch { req = null; }
  const want: any[] = Array.isArray(req?.assets) ? req.assets : [];
  const used: Record<string, boolean> = {};
  const cls = (a: any) => (a.title ? 'title' : a.img ? 'img' : a.data ? 'data' : a.video ? 'video' : '?');
  const kind = (a: any) => (a.title ? 'title' : a.img ? 'img:' + (a.img.type || 3) : a.data ? 'data:' + (a.data.type || 0) : cls(a));
  const list: any[] = Array.isArray(n.assets) ? n.assets : [];
  const keep = list.map((a) => { const w = want.find((x) => x.id === a.id && cls(x) === cls(a) && !used[x.id]); if (w) used[w.id] = true; return w; });
  const pick = (k: string) => {
    const m = want.find((w) => !used[w.id] && kind(w) === k) || (k.indexOf('img') === 0 ? want.find((w) => !used[w.id] && w.img) : null);
    if (m) used[m.id] = true;
    return m;
  };
  return { ...n, assets: list.map((a, i) => { if (keep[i]) return a; const m = pick(kind(a)); return m ? { ...a, id: m.id } : a; }) };
}

const converter = ortbConverter({
  context: { netRevenue: true, ttl: 300, currency: 'USD' },
  imp(buildImp, bidRequest: BidRequest<typeof BIDDER_CODE>, context) {
    const imp = buildImp(bidRequest, context);
    const p = bidRequest.params || {};
    const tagid = str(p.tagid, 32);
    if (tagid) imp.tagid = tagid;
    if (str(p.source, 128)) deepSetValue(imp, 'ext.source', str(p.source, 128));
    // the order the ad unit declares its formats in: Railu answers in the first it can fill
    const mt = bidRequest.mediaTypes || {};
    deepSetValue(imp, 'ext.railu.formats', Object.keys(mt).filter((k) => FORMATS.indexOf(k as MediaType) !== -1));
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);
    const ri = bidderRequest.refererInfo || ({} as any);
    // a cross-origin frame can leave refererInfo.page empty; topmostLocation is then the best page URL there is
    if (!request.app && !request.site?.page && ri.topmostLocation) deepSetValue(request, 'site.page', ri.topmostLocation);
    if (context.railuTest) request.test = 1; else delete request.test;
    return request;
  },
  bidResponse(buildBidResponse, bid, context) {
    if (FEATURES.NATIVE && bid.mtype === 4) {
      // Railu's native adm is {"native": {...}}; a native bid needs a click destination, or it is no bid
      let n: any; try { n = typeof bid.adm === 'string' ? JSON.parse(bid.adm) : bid.adm; } catch { n = null; }
      n = isPlainObject(n?.native) ? n.native : n;
      if (!isPlainObject(n) || !Array.isArray(n.assets)) return null;
      if (!n.link?.url) { if (!n.clickurl) return null; n = { ...n, link: { ...(n.link || {}), url: n.clickurl } }; }
      bid = { ...bid, adm: nativeForRequest(n, context.imp?.native) };
    }
    // a bid without w/h takes the size of the format it answered in
    const banner = context.imp?.banner;
    const sizeFrom = FEATURES.VIDEO && bid.mtype === 2 ? context.imp?.video : bid.mtype === 1 ? (banner?.w ? banner : banner?.format?.[0]) : null;
    if (!(bid.w && bid.h) && sizeFrom?.w && sizeFrom?.h) bid = { ...bid, w: sizeFrom.w, h: sizeFrom.h };
    const bidResponse: any = buildBidResponse(bid, context);
    if (!bidResponse) return bidResponse;
    bidResponse.meta = { ...(bidResponse.meta || {}), networkName: 'Railu', ...(bid.ext?.railu ? { railu: bid.ext.railu } : {}) };
    return bidResponse;
  },
});

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  supportedMediaTypes: FORMATS,
  // every ad unit with a format this build serves is valid; all params are optional
  isBidRequestValid: (bid) => FORMATS.some((f) => !!bid?.mediaTypes?.[f]),
  // One POST per auction, split only by test mode and endpoint. text/plain keeps it a simple CORS request (no preflight).
  buildRequests(bidRequests, bidderRequest) {
    const groups: Array<{ test: boolean; url: string; bids: BidRequest<typeof BIDDER_CODE>[] }> = [];
    bidRequests.forEach((b) => {
      const test = isTest(b, bidderRequest);
      const url = str(b.params?.endpoint, 300) || RAILU_ENDPOINT;
      const g = groups.find((x) => x.test === test && x.url === url);
      if (g) g.bids.push(b); else groups.push({ test, url, bids: [b] });
    });
    return groups.map((g): AdapterRequest => {
      const data = converter.toORTB({ bidRequests: g.bids, bidderRequest, context: { railuTest: g.test } });
      return { method: 'POST', url: g.url, data, options: { contentType: 'text/plain', withCredentials: false } };
    });
  },
  interpretResponse(response, request) {
    if (!response?.body) return [];
    const bids = (converter.fromORTB({ response: response.body, request: request.data }) as any).bids || [];
    // the same VAST by URL (rebuilt from the signed impression record): instream works with no Prebid cache configured
    const origin = (/^https?:\/\/[^/?#]+/.exec(request.url || RAILU_ENDPOINT) || [])[0];
    (bids as any[]).forEach((b) => {
      const iid = b.meta?.railu?.iid;
      if (FEATURES.VIDEO && b.mediaType === VIDEO && iid && origin) b.vastUrl = origin + '/serve/inner?iid=' + encodeURIComponent(iid);
    });
    return bids;
  },
  getUserSyncs: () => [], // no cookies, no syncs
};

registerBidder(spec);
