/**
 * Shared implementation for bidders on the Taz stack. Each bidder module passes its identity and hosts to
 * createTazBidderSpec; changes here must keep every bidder that imports this library working.
 */
import { ortbConverter } from '../ortbConverter/converter.js';
import { getTimeZone } from '../timezone/timezone.js';
import { toOrtb25 } from '../ortb2.5Translator/translator.js';
import type { BidderSpec } from '../../src/adapters/bidderFactory.js';
import type { BidderCode } from '../../src/types/common.d.ts';
import { BANNER, NATIVE, VIDEO } from '../../src/mediaTypes.js';
import type { MediaType } from '../../src/mediaTypes.ts';
import type { BidResponse } from '../../src/bidfactory.ts';
import type { ORTBImp } from '../../src/types/ortb/request.d.ts';
import { deepSetValue, logWarn, politeTriggerPixel, replaceAuctionPrice } from '../../src/utils.js';

export interface TazBidParams {
  /**
   * The sid issued to this publisher.
   */
  sid: string;
}

export type TazRegion = 'us' | 'eu' | 'ap';

export interface TazBidderSpecConfig<C extends BidderCode> {
  code: C;
  gvlid: number;
  endpoints: Readonly<Record<TazRegion, string>>;
  /**
   * A single sync host serves every region.
   */
  syncUrl: string;
  /**
   * The sid sent on the user sync URL. Each bidder sets its own.
   */
  syncSid: string;
  /**
   * The endpoint returns test bids for this sid only when the request is flagged as a test.
   */
  testSid?: string;
}

const DEFAULT_REGION: TazRegion = 'us';
const DEFAULT_CURRENCY = 'USD';
const DEFAULT_TTL = 300;

const ORTB_MTYPES: Record<number, MediaType> = {
  1: BANNER,
  2: VIDEO,
  4: NATIVE
};
const ORTB_MTYPE_AUDIO = 3;

// Exceptions to the continent prefixes below: zones whose network path runs closer to another region.
const US_ZONES = new Set([
  'Atlantic/Bermuda', 'Atlantic/Stanley', 'Atlantic/South_Georgia',
  // Eastern Pacific is cabled through Hawaii or South America
  'Pacific/Honolulu', 'Pacific/Johnston', 'Pacific/Midway', 'Pacific/Galapagos', 'Pacific/Easter',
  'Pacific/Tahiti', 'Pacific/Marquesas', 'Pacific/Gambier', 'Pacific/Pago_Pago', 'Pacific/Kiritimati'
]);
const EU_ZONES = new Set([
  // Turkey, the Levant, Iraq, Iran and the western Gulf; the UAE and Oman stay with APAC
  'Asia/Istanbul', 'Asia/Nicosia', 'Asia/Famagusta', 'Asia/Beirut', 'Asia/Damascus', 'Asia/Amman',
  'Asia/Jerusalem', 'Asia/Tel_Aviv', 'Asia/Gaza', 'Asia/Hebron', 'Asia/Baghdad', 'Asia/Kuwait',
  'Asia/Riyadh', 'Asia/Bahrain', 'Asia/Qatar', 'Asia/Aden', 'Asia/Tehran',
  // Caucasus and Central Asia route through Europe
  'Asia/Baku', 'Asia/Tbilisi', 'Asia/Yerevan',
  'Asia/Almaty', 'Asia/Qostanay', 'Asia/Aqtobe', 'Asia/Aqtau', 'Asia/Atyrau', 'Asia/Oral', 'Asia/Qyzylorda',
  'Asia/Tashkent', 'Asia/Samarkand', 'Asia/Bishkek', 'Asia/Dushanbe', 'Asia/Ashgabat',
  // Asian Russia routes through Moscow
  'Asia/Yekaterinburg', 'Asia/Omsk', 'Asia/Novosibirsk', 'Asia/Barnaul', 'Asia/Tomsk', 'Asia/Novokuznetsk',
  'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Chita', 'Asia/Yakutsk', 'Asia/Khandyga', 'Asia/Vladivostok',
  'Asia/Ust-Nera', 'Asia/Magadan', 'Asia/Sakhalin', 'Asia/Srednekolymsk', 'Asia/Kamchatka', 'Asia/Anadyr',
  // Western Indian Ocean is cabled to Africa and France
  'Indian/Reunion', 'Indian/Mayotte', 'Indian/Comoro', 'Indian/Antananarivo', 'Indian/Mahe', 'Indian/Mauritius'
]);
const EU_PREFIXES = ['Europe/', 'Africa/', 'Atlantic/', 'Arctic/'];
const AP_PREFIXES = ['Asia/', 'Australia/', 'Indian/', 'Pacific/'];

/**
 * Picks the region nearest the user from the browser's time zone, the only location signal available on the page.
 */
export function getRegionForTimeZone(timeZone: string | undefined): TazRegion {
  if (typeof timeZone !== 'string' || timeZone === '') {
    return DEFAULT_REGION;
  }
  if (US_ZONES.has(timeZone)) {
    return 'us';
  }
  if (EU_ZONES.has(timeZone) || EU_PREFIXES.some(prefix => timeZone.startsWith(prefix))) {
    return 'eu';
  }
  if (AP_PREFIXES.some(prefix => timeZone.startsWith(prefix))) {
    return 'ap';
  }
  return DEFAULT_REGION;
}

function getRegion(): TazRegion {
  let timeZone: string | undefined;
  try {
    timeZone = getTimeZone();
  } catch (e) {}
  return getRegionForTimeZone(timeZone);
}

/**
 * Uses `mtype` when present, otherwise the impression's single media type: OpenRTB 2.5 responses carry no `mtype`.
 */
export function getMediaTypeForBid(
  bid: { id?: string; impid?: string; mtype?: number },
  imp: ORTBImp,
  code: BidderCode
): MediaType | undefined {
  if (bid.mtype === ORTB_MTYPE_AUDIO) {
    // audio impressions are never sent, so an audio bid cannot match anything that was requested
    logWarn(`${code}: discarding bid ${bid.id} on imp ${bid.impid}: unsupported media type audio`);
    return undefined;
  }
  if (ORTB_MTYPES[bid.mtype]) {
    return ORTB_MTYPES[bid.mtype];
  }

  const declared = [
    imp?.banner && BANNER,
    imp?.video && VIDEO,
    imp?.native && NATIVE
  ].filter(Boolean) as MediaType[];
  if (declared.length === 1) {
    return declared[0];
  }

  logWarn(`${code}: discarding bid ${bid.id} on imp ${bid.impid}: mtype is required to attribute a bid on a multi format impression`);
  return undefined;
}

function getSid(bidRequest): string {
  return bidRequest.params.sid.trim();
}

export function createTazBidderSpec<C extends BidderCode>(config: TazBidderSpecConfig<C>): BidderSpec<C> {
  const { code, gvlid, endpoints, syncUrl, syncSid, testSid } = config;

  const converter = ortbConverter<C>({
    context: {
      // no default currency here: it would override the Currency module's adServerCurrency and the floors currency
      netRevenue: true,
      ttl: DEFAULT_TTL
    },

    imp(buildImp, bidRequest, context) {
      const imp = buildImp(bidRequest, context);
      // where Prebid Server sends it, and where the endpoint reads it
      deepSetValue(imp, 'ext.bidder.sid', getSid(bidRequest));
      // core forwards audio to every bidder, and the converter fills it from mediaTypes and ortb2Imp
      delete imp.audio;
      return imp;
    },

    request(buildRequest, imps, bidderRequest, context) {
      const request = buildRequest(imps, bidderRequest, context);
      if (testSid && getSid(context.bidRequests[0]) === testSid) {
        request.test = 1;
      }
      // the endpoint prefers OpenRTB 2.5
      return toOrtb25(request);
    },

    bidResponse(buildBidResponse, bid, context) {
      const mediaType = getMediaTypeForBid(bid, context.imp, code);
      if (!mediaType) {
        return undefined;
      }
      context.mediaType = mediaType;
      if (mediaType === NATIVE && typeof bid.adm === 'string') {
        // core expands price macros only in banner markup
        bid = { ...bid, adm: replaceAuctionPrice(bid.adm, bid.price) };
      }
      const bidResponse = buildBidResponse(bid, context) as any;
      // OpenRTB: a response without cur is in USD
      bidResponse.currency = bidResponse.currency || DEFAULT_CURRENCY;
      if (bidResponse.mediaType === VIDEO) {
        if (bidResponse.vastXml) {
          // with inline VAST, nurl is a win notice rather than the VAST location
          delete bidResponse.vastUrl;
          bidResponse.vastXml = replaceAuctionPrice(bidResponse.vastXml, bid.price);
          bidResponse.nurl = bid.nurl;
        } else if (bidResponse.vastUrl) {
          bidResponse.vastUrl = replaceAuctionPrice(bidResponse.vastUrl, bid.price);
        }
      } else if (bidResponse.mediaType === NATIVE) {
        // the converter fires nurl for banner, but drops it for native
        bidResponse.nurl = bid.nurl;
      }
      return bidResponse;
    }
  });

  const isBidRequestValid: BidderSpec<C>['isBidRequestValid'] = (bid) => {
    const sid = bid?.params?.sid;
    if (typeof sid !== 'string' || sid.trim() === '') {
      logWarn(`${code}: params.sid must be a non-empty string`, bid?.params);
      return false;
    }
    const mediaTypes = bid.mediaTypes;
    if (!mediaTypes?.banner && !mediaTypes?.video && !mediaTypes?.native) {
      logWarn(`${code}: ad unit has no banner, video or native media type`, bid.adUnitCode);
      return false;
    }
    return true;
  };

  const buildRequests: BidderSpec<C>['buildRequests'] = (validBidRequests, bidderRequest) => {
    // the endpoint is routed by sid
    const bySid = new Map<string, typeof validBidRequests>();
    validBidRequests.forEach(bidRequest => {
      const sid = getSid(bidRequest);
      if (!bySid.has(sid)) {
        bySid.set(sid, []);
      }
      bySid.get(sid).push(bidRequest);
    });

    const endpoint = endpoints[getRegion()];
    return Array.from(bySid.entries()).map(([sid, bidRequests]) => ({
      method: 'POST' as const,
      url: `${endpoint}?sid=${encodeURIComponent(sid)}`,
      data: converter.toORTB({ bidRequests, bidderRequest })
    }));
  };

  const interpretResponse: BidderSpec<C>['interpretResponse'] = (serverResponse, request) => {
    if (!serverResponse?.body) {
      return [];
    }
    const { bids } = converter.fromORTB({ response: serverResponse.body, request: (request as any).data }) as { bids: BidResponse[] };
    return bids;
  };

  const getUserSyncs: BidderSpec<C>['getUserSyncs'] = (syncOptions, _serverResponses, gdprConsent) => {
    if (!syncOptions.iframeEnabled) {
      return [];
    }

    const params = new URLSearchParams({ sid: syncSid });
    if (gdprConsent) {
      if (typeof gdprConsent.gdprApplies === 'boolean') {
        params.set('gdpr', gdprConsent.gdprApplies ? '1' : '0');
      }
      if (typeof gdprConsent.consentString === 'string') {
        params.set('consent', gdprConsent.consentString);
      }
    }

    return [{
      type: 'iframe',
      url: `${syncUrl}?${params.toString()}`
    }];
  };

  return {
    code,
    gvlid,
    supportedMediaTypes: [BANNER, VIDEO, NATIVE],
    isBidRequestValid,
    buildRequests,
    interpretResponse,
    getUserSyncs,
    onBidWon(bid) {
      const nurl = (bid as any).nurl;
      if (typeof nurl === 'string' && nurl !== '') {
        politeTriggerPixel(replaceAuctionPrice(nurl, (bid as any).originalCpm ?? bid.cpm));
      }
    }
  };
}
