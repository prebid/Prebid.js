import { type BidderSpec, type ExtendedResponse, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, VIDEO } from '../src/mediaTypes.js';
import { config } from '../src/config.js';
import { deepAccess, deepClone, deepSetValue, isEmpty, logWarn, shuffle } from '../src/utils.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { pbsExtensions } from '../libraries/pbsExtensions/pbsExtensions.js';

const BIDDER_CODE = 'refinery89';

export interface Refinery89BidParams {
  /**
   * Refinery89 website id. Sent to Prebid Server as site.publisher.id (the PBS account).
   */
  websiteId: string | number;
  /**
   * Refinery89 ad unit id. Selects the stored impression on Prebid Server,
   * which holds the demand partners and their parameters for this ad unit.
   */
  adUnitId: string | number;
  /**
   * Milliseconds Prebid Server waits for its demand partners.
   * Overrides ortb2.tmax. Read from the first bid of the request; capped at the Prebid timeout
   * minus 100ms, or at half of it for timeouts under 200ms.
   * @default 500
   */
  tmax?: number;
  /**
   * Returns the stored test response for adUnitId instead of running a real auction.
   */
  test?: boolean;
}

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: Refinery89BidParams;
  }
}

// IAB TCF Global Vendor List id of Refinery89 B.V
const GVLID = 1264;
const PBS_HOST = 'https://pbs.refinery89.com';
const ENDPOINT = `${PBS_HOST}/openrtb2/auction`;
const COOKIE_SYNC_ENDPOINT = `${PBS_HOST}/cookie_sync`;
// copy of prebid-universal-creative 1.17.2 dist/load-cookie.html, hosted by Refinery89
const COOKIE_SYNC_IFRAME = 'https://tags.refinery89.com/prebid/load-cookie.html';
const MAX_SYNC_COUNT = 10;
// PBS reports its own cache call in ext.responsetimemillis next to the bidders
const PBS_CACHE_KEY = 'cache';
const DEFAULT_TIMEOUT = 1500;
// how long PBS waits for its bidders; slower ones are cut so they do not hold up the whole auction
const DEFAULT_TMAX = 500;
// leave room for the network round trip, so PBS answers before Prebid gives up on us
const TMAX_MARGIN = 100;

// PBS bidders already cookie-synced on this page view
const syncedBidders: Record<string, boolean> = {};

const converter = ortbConverter<typeof BIDDER_CODE>({
  processors: pbsExtensions,
  context: {
    netRevenue: true,
    ttl: 300
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    const { adUnitId, test } = bidRequest.params;
    // pbsExtensions puts our own params under ext.prebid.bidder.refinery89, which PBS does not know
    delete (imp.ext.prebid as { bidder?: unknown }).bidder;
    // the bidders and their params live in the stored impression on PBS (stored_impressions/<adUnitId>.json)
    deepSetValue(imp, 'ext.prebid.storedrequest.id', String(adUnitId));
    if (test) {
      deepSetValue(imp, 'ext.prebid.storedauctionresponse.id', String(adUnitId));
    }
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);
    const params = context.bidRequests[0].params;
    deepSetValue(request, 'site.publisher.id', String(params.websiteId));
    // per-website settings on PBS (stored_requests/<websiteId>.json), e.g. the Refinery89 schain node
    deepSetValue(request, 'ext.prebid.storedrequest.id', String(params.websiteId));
    // Prebid needs a vastUrl for video bids, so have PBS cache the VAST (the creative is still returned)
    // (keeping any cache options the publisher set in ortb2, e.g. returnCreative)
    if (request.imp.some(imp => imp.video) && !deepAccess(request, 'ext.prebid.cache.vastxml')) {
      deepSetValue(request, 'ext.prebid.cache.vastxml', {});
    }
    // params.tmax overrides the publisher's ortb2.tmax, which overrides our default
    const tmax = [params.tmax, bidderRequest.ortb2?.tmax].map(Number).find(t => t > 0) || DEFAULT_TMAX;
    const timeout = bidderRequest.timeout || DEFAULT_TIMEOUT;
    // with very short auctions, half the timeout, so tmax always stays below it
    const maxTmax = Math.max(timeout - TMAX_MARGIN, Math.floor(timeout / 2));
    request.tmax = Math.min(tmax, maxTmax);
    return request;
  },
  overrides: {
    bidResponse: {
      // pbsExtensions reports the PBS seat (appnexus, pubmatic...) as the bidder; keep the bid ours
      // so Prebid accepts it, and expose the seat for analytics instead
      bidderCode(orig, bidResponse, bid, context) {
        bidResponse.meta = bidResponse.meta || {};
        bidResponse.meta.demandSource = context.seatbid.seat;
      }
    }
  }
});

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  supportedMediaTypes: [BANNER, VIDEO],

  isBidRequestValid: (bid) => {
    return !!(bid.params && bid.params.websiteId && bid.params.adUnitId);
  },

  buildRequests: (validBidRequests, bidderRequest) => {
    if (!validBidRequests || validBidRequests.length === 0) {
      return [];
    }
    return {
      method: 'POST',
      url: ENDPOINT,
      data: converter.toORTB({ bidRequests: validBidRequests, bidderRequest })
    };
  },

  interpretResponse: (serverResponse, request) => {
    if (!serverResponse.body) {
      return [];
    }
    // PBS reports errors and timings per seat; fold them into our bidder code
    const response = deepClone(serverResponse.body);
    const ext = response.ext;
    if (!isEmpty(ext?.responsetimemillis)) {
      ext.responsetimemillis = { [BIDDER_CODE]: Math.max(...Object.values(ext.responsetimemillis as Record<string, number>)) };
    }
    if (!isEmpty(ext?.errors)) {
      ext.errors = { [BIDDER_CODE]: Object.values(ext.errors as Record<string, unknown[]>).flat() };
    }
    return (converter.fromORTB({ response, request: request.data }) as ExtendedResponse).bids;
  },

  getUserSyncs: (syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent, coppa) => {
    // no cross-bidder id syncing on child-directed traffic
    if (!syncOptions.iframeEnabled || coppa) {
      return [];
    }
    // bidders the publisher excluded from (iframe) syncs also apply to the PBS bidders we sync for them
    const filter = config.getConfig('userSync.filterSettings');
    const iframeFilter = filter?.iframe || filter?.all;
    const excluded = iframeFilter?.filter === 'exclude' && Array.isArray(iframeFilter.bidders) ? iframeFilter.bidders : [];
    const bidders: string[] = [];
    serverResponses.forEach(({ body }) => {
      Object.keys(body?.ext?.responsetimemillis || {}).forEach(bidder => {
        if (bidder !== PBS_CACHE_KEY && !excluded.includes(bidder) && !syncedBidders[bidder] && !bidders.includes(bidder)) {
          bidders.push(bidder);
        }
      });
    });
    // shuffle so the same bidders are not always the ones left out
    const toSync = shuffle(bidders).slice(0, MAX_SYNC_COUNT);
    if (!toSync.length) {
      return [];
    }
    toSync.forEach(bidder => { syncedBidders[bidder] = true; });
    const { gdprApplies, consentString } = gdprConsent || {};
    const params = {
      endpoint: COOKIE_SYNC_ENDPOINT,
      max_sync_count: MAX_SYNC_COUNT,
      // without a CMP, leave gdpr out and let PBS apply its own default
      gdpr: typeof gdprApplies === 'boolean' ? Number(gdprApplies) : undefined,
      gdpr_consent: consentString,
      us_privacy: uspConsent,
      gpp: gppConsent?.gppString,
      gpp_sid: gppConsent?.gppString ? gppConsent.applicableSections?.toString() : undefined,
      bidders: toSync.join(','),
      // only the bidders in this auction: no cooperative syncing of others the host PBS may enable
      coop_sync: 0
    };
    const qs = Object.entries(params)
      .filter(([, v]) => ![null, undefined, ''].includes(v))
      .map(([k, v]) => `${k}=${encodeURIComponent(v.toString())}`)
      .join('&');
    return [{ type: 'iframe', url: `${COOKIE_SYNC_IFRAME}?${qs}` }];
  },

  onTimeout: (timeoutData) => {
    logWarn(`${BIDDER_CODE} timeout`, timeoutData);
  }
};

registerBidder(spec);
