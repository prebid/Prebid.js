import { type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER } from '../src/mediaTypes.js';
import { getStorageManager } from '../src/storageManager.js';
import { isArray, isStr, triggerPixel, logWarn } from '../src/utils.js';
import { ajax } from '../src/ajax.js';

export interface PubPremierBidParams {
  /** Pub Premier website ID (UUID shown in the Pub Premier portal). */
  siteId: string;
  /** Test mode: the endpoint always answers with a sample 0.50 USD bid that is never paid or counted. */
  test?: boolean;
}

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: PubPremierBidParams;
  }
}

const BIDDER_CODE = 'pubpremier';
export const ENDPOINT_URL = 'https://pubpremier.me/api/public/hb-bid';
const TTL = 300;
const CURRENCY = 'USD';
const UID_KEY = 'pp_uid';
const SITE_ID = /^[0-9a-f-]{36}$/i;

export const storage = getStorageManager({ bidderCode: BIDDER_CODE });

/** Anonymous first-party visitor ID set by the Pub Premier tag (32 hex characters), if present. */
export function readVisitorId(): string {
  try {
    const id = storage.getCookie(UID_KEY) || storage.getDataFromLocalStorage(UID_KEY) || '';
    return /^[a-f0-9]{32}$/.test(id) ? id : '';
  } catch (e) {
    return '';
  }
}

function bannerSizes(bidRequest: any): number[][] {
  const sizes = bidRequest?.mediaTypes?.banner?.sizes || bidRequest?.sizes || [];
  return (isArray(sizes[0]) ? sizes : [sizes]).filter((s: any) => isArray(s) && s.length === 2);
}

function sendWinToken(token: string) {
  ajax(ENDPOINT_URL + '?win=1', null, JSON.stringify({ t: [token] }), { method: 'POST', contentType: 'text/plain', withCredentials: false, keepalive: true });
}

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  supportedMediaTypes: [BANNER],

  isBidRequestValid(bid) {
    const ok = isStr(bid?.params?.siteId) && SITE_ID.test(bid.params.siteId) && bannerSizes(bid).length > 0;
    if (!ok) logWarn('pubpremier: params.siteId (Pub Premier website ID) and banner sizes are required');
    return ok;
  },

  buildRequests(validBidRequests, bidderRequest) {
    // One request per website ID (a page normally has one).
    const bySite: Record<string, any[]> = {};
    validBidRequests.forEach((b: any) => { (bySite[b.params.siteId] = bySite[b.params.siteId] || []).push(b); });
    const page = bidderRequest?.refererInfo?.page || '';
    const ref = bidderRequest?.refererInfo?.ref || '';
    const uid = readVisitorId();
    return Object.keys(bySite).map((siteId) => ({
      method: 'POST' as const,
      url: ENDPOINT_URL,
      data: JSON.stringify({
        s: siteId,
        p: page,
        r: ref || '',
        l: (typeof navigator !== 'undefined' && navigator.language) || '',
        sw: typeof screen !== 'undefined' ? [screen.width || 0, screen.height || 0] : [0, 0],
        ...(uid ? { u: uid } : {}),
        ...(bySite[siteId].some((b: any) => b.params.test === true) ? { test: 1 } : {}),
        x: bySite[siteId].map((b: any) => ({ i: b.bidId, n: b.adUnitCode, z: bannerSizes(b) })),
      }),
      options: { contentType: 'text/plain', withCredentials: false },
    }));
  },

  interpretResponse(serverResponse) {
    const bids = serverResponse?.body?.bids;
    if (!isArray(bids)) return [];
    return bids
      .filter((b: any) => b && b.i && Number(b.cpm) > 0 && b.adm && b.w && b.h)
      .map((b: any) => ({
        requestId: String(b.i),
        cpm: Number(b.cpm),
        width: Number(b.w),
        height: Number(b.h),
        ad: String(b.adm),
        creativeId: String(b.crid || b.i),
        currency: CURRENCY,
        netRevenue: true,
        ttl: TTL,
        mediaType: BANNER,
        meta: { advertiserDomains: isArray(b.adomain) ? b.adomain : [] },
        ...(b.nurl ? { nurl: String(b.nurl) } : {}),
        ...(b.burl ? { burl: String(b.burl) } : {}),
        ...(b.t ? { ppWinToken: String(b.t) } : {}),
      }));
  },

  onBidWon(bid: any) {
    if (bid?.nurl) triggerPixel(bid.nurl);
    if (bid?.ppWinToken) sendWinToken(bid.ppWinToken);
  },
};

registerBidder(spec);
