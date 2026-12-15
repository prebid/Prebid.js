import { config } from '../src/config.js';
import { bidderSettings, type BidderScopedSettings } from '../src/bidderSettings.js';
import { BANNER, NATIVE, VIDEO, type MediaType } from '../src/mediaTypes.js';
import { logWarn, politeTriggerPixel } from '../src/utils.js';
import { registerBidder, type AdapterRequest, type BidderSpec, type ExtendedResponse, type ServerResponse } from '../src/adapters/bidderFactory.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { EVENT_TYPE_IMPRESSION, TRACKER_METHOD_IMG } from '../src/eventTrackers.js';
import type { BidderRequest, BidRequest } from '../src/adapterManager.js';
import type { Bid } from '../src/bidfactory.js';
import type { ORTBRequest } from '../src/types/ortb/request.d.ts';
import type { BidderCode } from '../src/types/common.d.ts';

const BIDDER_CODE = 'ringier' as const;
const GVLID = 1436;
const BIDLAYER_DOMAIN = 'ringier-advertising.ch';
const ORIGIN = `https://bid.at.${BIDLAYER_DOMAIN}`;
export const ENDPOINT = `${ORIGIN}/openrtb2/auction`;
const EVENT_PATH = '/event';
const SYNC_IFRAME_PATH = '/static/load-cookie.html';
const COOKIE_SYNC_PATH = '/cookie_sync';
const MAX_SYNC_COUNT = 10;
const MAX_IMPRESSIONS = 18;
// load-cookie.html splits `args` at `,` and `:` and turns digit-only values into numbers, which Prebid Server rejects as account
const SYNC_ACCOUNT_PATTERN = /^(?!\d+$)[\w.-]+$/;
const US_PRIVACY_PATTERN = /^\d[YN-]{3}$/i;
const DEFAULT_TTL = 300;
// OpenRTB default for a response without `cur`
const DEFAULT_CURRENCY = 'USD';

export type RingierBidParams = {
  /** Publisher ID assigned by Ringier Advertising. */
  publisherId: string;
  /** Placement ID assigned by Ringier Advertising. */
  placementId: string;
};

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: RingierBidParams;
  }
}

declare module '../src/bidderSettings' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface BidderScopedSettings<B extends BidderCode> {
    /** Ringier: bidders the publisher requests client-side on this page; the Bidlayer does not call them again. */
    clientBidders?: string[];
    /** Ringier: set to true to send the event pixels (win, render, timeout, error). Off by default. */
    sendEvents?: boolean;
  }
}

/** Set by the publisher in `pbjs.bidderSettings.ringier`. */
export type RingierBidderSettings = Pick<BidderScopedSettings<typeof BIDDER_CODE>, 'clientBidders' | 'sendEvents'>;

type RingierBidRequest = BidRequest<typeof BIDDER_CODE>;

type RingierEventInfo = {
  token: string;
};

type RingierBid = Bid & {
  ext?: { [BIDDER_CODE]?: RingierEventInfo };
};

/** `seatbid[].bid[].ext.ringier` in a Bidlayer response */
type RingierResponseExt = {
  /** opaque origin of the bid */
  o?: unknown;
  /** event token */
  t?: unknown;
};

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** Event pixels are an opt-in of the publisher; a value under `bidderSettings.standard` does not switch them on. */
function eventsEnabled(): boolean {
  return bidderSettings.getOwn(BIDDER_CODE, 'sendEvents') === true;
}

/**
 * User syncs need TCF purpose 1 consent. Unlike `hasPurpose1Consent`, an unknown GDPR scope counts as GDPR applying.
 * Without any GDPR data (no TCF module on the page) Prebid Server decides on /cookie_sync with its default scope.
 */
function canSync(gdprConsent): boolean {
  if (gdprConsent == null || gdprConsent.gdprApplies === false) return true;
  return gdprConsent.vendorData?.purpose?.consents?.[1] === true;
}

function getRequestExt(publisherId: string, bidderRequest: BidderRequest<typeof BIDDER_CODE>) {
  const ext: Record<string, unknown> = { publisherId };
  const clientBidders = bidderSettings.getOwn(BIDDER_CODE, 'clientBidders');
  if (Array.isArray(clientBidders)) {
    ext.clientBidders = clientBidders.filter(isNonEmptyString);
  }
  if (isNonEmptyString(bidderRequest.pageViewId)) {
    ext.pvId = bidderRequest.pageViewId;
  }
  return ext;
}

function getResponseMediaType(bid, bidRequest: RingierBidRequest): MediaType | undefined {
  // ORTB 2.6 `mtype` is handled by the converter; Prebid Server also reports the type in `ext.prebid.type`.
  if (bid.mtype != null) return undefined;
  const pbsType = bid.ext?.prebid?.type;
  if ([BANNER, VIDEO, NATIVE].includes(pbsType)) return pbsType;
  const requestedTypes = Object.keys(bidRequest?.mediaTypes || {});
  return requestedTypes.length === 1 ? requestedTypes[0] as MediaType : undefined;
}

const converter = ortbConverter<typeof BIDDER_CODE>({
  context: { netRevenue: true, ttl: DEFAULT_TTL },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    imp.ext = imp.ext || {};
    imp.ext[BIDDER_CODE] = { placementId: bidRequest.params.placementId };
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);
    request.ext = request.ext || {};
    // set as a whole: nothing the page puts into ortb2.ext.ringier reaches the Bidlayer
    request.ext[BIDDER_CODE] = getRequestExt(context.bidRequests[0].params.publisherId, bidderRequest);
    return request;
  },
  bidResponse(buildBidResponse, bid, context) {
    const mediaType = getResponseMediaType(bid, context.bidRequest);
    const bidResponse = buildBidResponse(bid, mediaType ? { ...context, mediaType } : context);
    bidResponse.currency = bidResponse.currency || DEFAULT_CURRENCY;

    const ringierExt: RingierResponseExt | undefined = bid.ext?.[BIDDER_CODE];
    if (isNonEmptyString(ringierExt?.o)) {
      bidResponse.meta.demandSource = ringierExt.o;
    }
    if (isNonEmptyString(ringierExt?.t) && eventsEnabled()) {
      (bidResponse as RingierBid).ext = { [BIDDER_CODE]: { token: ringierExt.t } };
    }
    // Prebid.js core fires `burl` only for Prebid Server bids; client adapters hand it over as a billing tracker.
    // Like for Prebid Server bids, the URL is used as is: the Bidlayer resolves its macros with the original price.
    const burl = bid.burl;
    if (isNonEmptyString(burl)) {
      const trackers = bidResponse.eventtrackers || [];
      const known = trackers.some(({ event, method, url }) => event === EVENT_TYPE_IMPRESSION && method === TRACKER_METHOD_IMG && url === burl);
      if (!known) {
        bidResponse.eventtrackers = trackers.concat({ event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: burl });
      }
    }
    return bidResponse;
  },
});

function sendEvent(params: Record<string, string | number | undefined>) {
  if (!eventsEnabled()) return;
  const query = Object.entries(params)
    .filter(([, value]) => value != null && value !== '')
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  politeTriggerPixel(`${ORIGIN}${EVENT_PATH}?${query}`);
}

/** Win and render events of a bid, identified by the event token the Bidlayer issued for it. */
function fireBidEvent(bid: RingierBid, type: 'win' | 'render') {
  const token = bid?.ext?.[BIDDER_CODE]?.token;
  if (!isNonEmptyString(token)) return;
  sendEvent({ t: token, type });
}

/**
 * Timeout and error events of a request, which have no event token: one event per publisher,
 * with the placements of its ad units.
 */
function fireRequestEvent(params: Partial<RingierBidParams>[], type: 'timeout' | 'error', details: Record<string, number | undefined>) {
  const placementsByPublisher = new Map<string, Set<string>>();
  params
    .filter(param => isNonEmptyString(param?.publisherId) && isNonEmptyString(param?.placementId))
    .forEach(({ publisherId, placementId }) => {
      placementsByPublisher.set(publisherId, (placementsByPublisher.get(publisherId) || new Set()).add(placementId));
    });
  // onBidderError identifies the whole bidder request, so a split request has no reliable error attribution.
  if (type === 'error' && placementsByPublisher.size > 1) return;
  placementsByPublisher.forEach((placementIds, publisherId) => {
    sendEvent({
      type,
      pub: publisherId,
      pl: [...placementIds].join(','),
      ...details,
    });
  });
}

// bidderFactory passes the same response to interpretResponse and getUserSyncs, including for a 204.
const syncAccounts = new WeakMap<ServerResponse, string>();

// The loader chooses bidders and redirect pixels on the server. It cannot evaluate publisher rules for them.
function syncPermissions() {
  const filters = config.getConfig('userSync')?.filterSettings;
  const activity = config.getConfig('allowActivities')?.syncUser;
  const unrestricted = activity?.default !== false && !activity?.rules?.some(rule => rule.allow !== true);
  const open = (type: 'iframe' | 'image') => unrestricted && [filters?.all, filters?.[type]].every(filter =>
    filter == null || (filter.bidders === '*' && (filter.filter ?? 'include') === 'include')
  );
  return { image: open('image'), iframe: open('iframe') };
}

function getImageSyncs(response: ServerResponse): string[] {
  const syncs = response.body?.ext?.[BIDDER_CODE]?.syncs;
  if (!Array.isArray(syncs)) return [];
  const urls: string[] = syncs
    .filter(sync => sync?.type === 'image' && isNonEmptyString(sync.url) && sync.url.startsWith('https://'))
    .map(sync => sync.url);
  return [...new Set(urls)].slice(0, MAX_SYNC_COUNT);
}

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  supportedMediaTypes: [BANNER, VIDEO, NATIVE],

  isBidRequestValid(bid) {
    const { publisherId, placementId } = bid?.params || ({} as RingierBidParams);
    if (isNonEmptyString(publisherId) && isNonEmptyString(placementId)) return true;
    logWarn(`${BIDDER_CODE}: publisherId and placementId must be non-empty strings`, bid?.params);
    return false;
  },

  buildRequests(validBidRequests, bidderRequest) {
    // One request per auction; ad units of a different publisher (a misconfiguration) get their own request.
    const byPublisher = new Map<string, RingierBidRequest[]>();
    validBidRequests.forEach(bidRequest => {
      const publisherId = bidRequest.params.publisherId;
      byPublisher.set(publisherId, (byPublisher.get(publisherId) || []).concat(bidRequest));
    });
    if (byPublisher.size > 1) {
      logWarn(`${BIDDER_CODE}: ad units use different publisherIds (${[...byPublisher.keys()].join(', ')}), sending one request per publisherId`);
    }
    const groups = [...byPublisher.values()];
    if (groups.some(bids => bids.length > MAX_IMPRESSIONS)) {
      logWarn(`${BIDDER_CODE}: the Bidlayer processes only the first ${MAX_IMPRESSIONS} valid impressions per publisher`);
    }
    return groups.map(bidRequests => ({
      method: 'POST' as const,
      url: ENDPOINT,
      data: converter.toORTB({ bidRequests, bidderRequest }),
      options: {
        withCredentials: true,
        endpointCompression: true,
      },
    }));
  },

  interpretResponse(serverResponse, request: AdapterRequest) {
    const publisherId = request.data?.ext?.[BIDDER_CODE]?.publisherId;
    if (serverResponse && isNonEmptyString(publisherId)) syncAccounts.set(serverResponse, publisherId);
    if (!serverResponse?.body) return [];
    const response = converter.fromORTB({
      request: request.data as ORTBRequest,
      response: serverResponse.body,
    }) as ExtendedResponse;
    return response.bids || [];
  },

  getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent, coppa) {
    if (coppa === true || !canSync(gdprConsent) || !syncOptions.pixelEnabled) return [];
    // Even [] marks the bidder done for this page. Let a later auction retry after a transport failure.
    if (!serverResponses?.length) return undefined;
    if (serverResponses.length !== 1) return [];
    const [response] = serverResponses;
    const account = syncAccounts.get(response);
    if (!account) return [];
    if (!SYNC_ACCOUNT_PATTERN.test(account)) {
      logWarn(`${BIDDER_CODE}: publisherId cannot be used for user sync, skipping syncs`);
      return [];
    }

    // bidderFactory runs with bidder overrides. Those must not relax global exclusions for other bidders.
    const global = config.runWithBidder(null, syncPermissions);
    const scoped = syncPermissions();
    if (!global.image || !scoped.image) return [];
    if (syncOptions.iframeEnabled && global.iframe && scoped.iframe) {
      const params: Record<string, string> = {
        endpoint: `${ORIGIN}${COOKIE_SYNC_PATH}`,
        max_sync_count: String(MAX_SYNC_COUNT),
      };
      const args = [`account:${account}`];
      if (isNonEmptyString(uspConsent) && US_PRIVACY_PATTERN.test(uspConsent)) {
        args.push(`us_privacy:${uspConsent}`);
      }
      params.args = args.join(',');
      if (typeof gdprConsent?.gdprApplies === 'boolean') {
        params.gdpr = gdprConsent.gdprApplies ? '1' : '0';
      }
      if (isNonEmptyString(gdprConsent?.consentString)) {
        params.gdpr_consent = gdprConsent.consentString;
      }
      if (isNonEmptyString(gppConsent?.gppString)) {
        params.gpp = gppConsent.gppString;
        if (gppConsent.applicableSections?.length) {
          params.gpp_sid = gppConsent.applicableSections.join(',');
        }
      }
      const query = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
      return [{ type: 'iframe', url: `${ORIGIN}${SYNC_IFRAME_PATH}?${query}` }];
    }

    return getImageSyncs(response).map(url => ({ type: 'image' as const, url }));
  },

  onBidWon(bid) {
    fireBidEvent(bid, 'win');
  },

  onAdRenderSucceeded(bid) {
    fireBidEvent(bid, 'render');
  },

  onTimeout(timedOutBidRequests) {
    // Prebid.js hands over the ad unit's configured params of this bidder as a list here.
    const params = (timedOutBidRequests || []).flatMap(bidRequest => [].concat(bidRequest?.params || []));
    fireRequestEvent(params, 'timeout', { tmax: timedOutBidRequests?.[0]?.timeout });
  },

  onBidderError({ error, bidderRequest }) {
    const params = (bidderRequest?.bids || []).map(bidRequest => bidRequest?.params);
    fireRequestEvent(params, 'error', { status: error?.status ?? 0 });
  },
};

registerBidder(spec);
