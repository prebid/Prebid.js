import { registerBidder, type AdapterRequest, type BidderSpec, type ExtendedResponse, type ServerResponse } from '../src/adapters/bidderFactory.js';
import { BANNER, NATIVE, VIDEO, type MediaType } from '../src/mediaTypes.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { toOrtb26 } from '../libraries/ortb2.5Translator/translator.js';
import { hasPurpose1Consent } from '../src/utils/gdpr.js';
import { MODULE_TYPE_BIDDER } from '../src/activities/modules.js';
import { qualifiedPoliteTriggerPixel } from '../src/pixels.js';
import adapterManager from '../src/adapterManager.js';
import type { BidRequest, ClientBidderRequest } from '../src/adapterManager.js';
import type { ORTBImp, ORTBRequest } from '../src/prebid.public.js';

/**
 * Riptide bid adapter: OpenRTB 2.6 to `POST https://<host>/ortb` for banner, video and native.
 * Every white-label partner on Riptide is an alias with its own row in ALIASES; a request goes to
 * the host of the bidder code that made it, and a code without a row makes no request.
 */

export const BIDDER_CODE = 'riptide';
const CURRENCY = 'USD';

export type RiptideBidParams = {
  /** The publisher's public id in Riptide; defaults to `ortb2.site.publisher.id` or `ortb2.app.publisher.id`. */
  publisherId?: string;
  /** The placement's public id; defaults to `ortb2Imp.tagid`. */
  placementId?: string;
  /** Floor, USD CPM; the price floors module's floor takes precedence. */
  bidfloor?: number;
};

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: RiptideBidParams;
  }
}

type AliasRow = { host: string; syncHost?: string; gvlid?: number };

/**
 * Bidder code -> serving host, sync host and IAB TCF Global Vendor List id. A partner alias is
 * one more row. The parent has no sync host, so it asks for no user sync. `gvlid` stays undefined
 * until the code has a registered GVL id.
 */
export const ALIASES: Record<string, AliasRow> = {
  riptide: { host: 'serve.riptideserve.com', gvlid: undefined },
};

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

// The ids a bid uses: its params, else the ids already on the request's ORTB data.
function publisherIdOf(bid: BidRequest<typeof BIDDER_CODE>): string | undefined {
  return [bid.params?.publisherId, bid.ortb2?.site?.publisher?.id, bid.ortb2?.app?.publisher?.id].find(isNonEmptyString);
}

function placementIdOf(bid: BidRequest<typeof BIDDER_CODE>): string | undefined {
  return [bid.params?.placementId, bid.ortb2Imp?.tagid].find(isNonEmptyString);
}

// The ALIASES row of a bidder code, or of the code a publisher alias (`pbjs.aliasBidder`) was made from.
function aliasRow(code: string | undefined): AliasRow | undefined {
  if (!code) return undefined;
  return ALIASES[code] ?? ALIASES[adapterManager.aliasRegistry[code]];
}
const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (typeof v === 'object' && Object.keys(v).length === 0);

// imp.video.plcmt for the ad unit's video context when the ad unit sets none.
const PLCMT_BY_CONTEXT = { outstream: 4, instream: 1 } as const;

function floorOf(bidRequest: BidRequest<typeof BIDDER_CODE>): number | undefined {
  if (typeof bidRequest.getFloor === 'function') {
    const floor = bidRequest.getFloor({ currency: CURRENCY, mediaType: '*', size: '*' });
    if (floor && floor.currency === CURRENCY && Number.isFinite(floor.floor)) return floor.floor;
  }
  return bidRequest.params.bidfloor;
}

// The one media type an imp asks for; a bid without `mtype` on a multi-format imp stays untyped
// and the converter drops it.
function impMediaType(imp: ORTBImp | undefined): MediaType | undefined {
  const present = ([BANNER, VIDEO, NATIVE] as const).filter((m) => imp?.[m]);
  return present.length === 1 ? present[0] : undefined;
}

// Fills the consent fields the request lacks. Prebid writes consent into first-party data once, so an
// answer that arrives later (a slow lookup, then a user id delay) is only on the bidder request.
function fillConsent(request: Record<string, any>, { gdprConsent, uspConsent, gppConsent }: ClientBidderRequest<typeof BIDDER_CODE>) {
  const consent = {
    regs: {
      gdpr: typeof gdprConsent?.gdprApplies === 'boolean' ? Number(gdprConsent.gdprApplies) : undefined,
      us_privacy: uspConsent,
      gpp: gppConsent?.gppString,
      gpp_sid: gppConsent?.applicableSections,
    },
    user: { consent: gdprConsent?.consentString },
  };
  for (const [section, fields] of Object.entries(consent)) {
    for (const [key, value] of Object.entries(fields)) {
      if (isEmpty(request[section]?.[key]) && !isEmpty(value)) request[section] = { ...request[section], [key]: value };
    }
  }
}

const converter = ortbConverter({
  context: { netRevenue: true, ttl: 300, currency: CURRENCY },
  imp(buildImp, bidRequest: BidRequest<typeof BIDDER_CODE>, context) {
    const imp = buildImp(bidRequest, context);
    imp.tagid = placementIdOf(bidRequest);
    const plcmt = PLCMT_BY_CONTEXT[bidRequest.mediaTypes?.video?.context as keyof typeof PLCMT_BY_CONTEXT];
    if (imp.video && imp.video.plcmt == null && plcmt !== undefined) imp.video.plcmt = plcmt;
    const floor = floorOf(bidRequest);
    if (floor !== undefined) {
      imp.bidfloor = floor;
      imp.bidfloorcur = CURRENCY;
    }
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);
    request.id = bidderRequest.bidderRequestId;
    request.cur = [CURRENCY];
    const inventory = (['app', 'dooh'] as const).find((key) => request[key]) || 'site';
    const publisherId = publisherIdOf(context.bidRequests[0]);
    request[inventory] = { ...request[inventory], publisher: { ...request[inventory]?.publisher, id: publisherId } };
    // Prebid places consent, the supply chain and user ids at their 2.5 `ext` locations.
    toOrtb26(request);
    fillConsent(request, bidderRequest as ClientBidderRequest<typeof BIDDER_CODE>);
    return request;
  },
  bidResponse(buildBidResponse, bid, context) {
    // Riptide's nurl is a win notice, sent from onBidWon; kept from the converter so it is never
    // drawn into the banner markup or taken as a VAST URL.
    const { nurl, ...markup } = bid;
    const bidResponse = buildBidResponse(markup, bid.mtype != null ? context : { ...context, mediaType: impMediaType(context.imp) });
    if (nurl) Object.assign(bidResponse, { nurl });
    return bidResponse;
  },
});

function syncQuery(gdprConsent, uspConsent, gppConsent) {
  const params: [string, string][] = [];
  if (typeof gdprConsent?.gdprApplies === 'boolean') params.push(['gdpr', gdprConsent.gdprApplies ? '1' : '0']);
  if (isNonEmptyString(gdprConsent?.consentString)) params.push(['gdpr_consent', gdprConsent.consentString]);
  if (isNonEmptyString(uspConsent)) params.push(['us_privacy', uspConsent]);
  if (isNonEmptyString(gppConsent?.gppString)) params.push(['gpp', gppConsent.gppString]);
  if (Array.isArray(gppConsent?.applicableSections) && gppConsent.applicableSections.length) {
    params.push(['gpp_sid', gppConsent.applicableSections.join(',')]);
  }
  return params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: ALIASES[BIDDER_CODE].gvlid,
  // The adapter stores nothing in the browser; the disclosure is empty.
  disclosureURL: 'local://modules/riptideBidAdapter.json',
  aliases: Object.entries(ALIASES)
    .filter(([code]) => code !== BIDDER_CODE)
    .map(([code, row]) => ({ code, gvlid: row.gvlid })),
  supportedMediaTypes: [BANNER, VIDEO, NATIVE],

  isBidRequestValid(bid) {
    const p = bid?.params || {};
    return isNonEmptyString(publisherIdOf(bid)) && isNonEmptyString(placementIdOf(bid)) &&
      (p.bidfloor === undefined || (typeof p.bidfloor === 'number' && p.bidfloor >= 0));
  },

  // One request per publisher. Cookies (the id a user sync set on the code's own domain) go only
  // when device access is permitted: TCF purpose 1 where GDPR applies.
  buildRequests(validBidRequests, bidderRequest) {
    const row = aliasRow(bidderRequest.bidderCode);
    if (!row || !validBidRequests.length) return [];
    const byPublisher = new Map<string | undefined, BidRequest<typeof BIDDER_CODE>[]>();
    for (const bid of validBidRequests) {
      const publisherId = publisherIdOf(bid);
      byPublisher.set(publisherId, [...(byPublisher.get(publisherId) || []), bid]);
    }
    return [...byPublisher.values()].map((bidRequests): AdapterRequest => ({
      method: 'POST',
      url: `https://${row.host}/ortb`,
      data: converter.toORTB({ bidRequests, bidderRequest }),
      options: { contentType: 'text/plain', withCredentials: hasPurpose1Consent(bidderRequest.gdprConsent) },
    }));
  },

  // A 204 (no body) and a coded no-bid (`{id, nbr}`, no seatbid) are both an empty bid list.
  interpretResponse(serverResponse: ServerResponse, request: AdapterRequest) {
    if (!serverResponse || isEmpty(serverResponse.body)) return [];
    return (converter.fromORTB({ request: request.data as ORTBRequest, response: serverResponse.body }) as ExtendedResponse).bids;
  },

  // `this.code` is the syncing code. Only an alias with a sync host syncs (with
  // `userSync.aliasSyncEnabled`): an image sync unless only iframes are allowed.
  getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent) {
    const syncHost = aliasRow(this?.code)?.syncHost;
    const type = syncOptions.pixelEnabled ? 'image' : (syncOptions.iframeEnabled ? 'iframe' : undefined);
    if (!type || !syncHost) return [];
    const query = syncQuery(gdprConsent, uspConsent, gppConsent);
    return [{ type, url: `https://${syncHost}/usersync${query ? `?${query}` : ''}` }];
  },

  // The win notice, once, after the bid wins; never on the rendering path.
  onBidWon(bid) {
    const { nurl } = (bid || {}) as { nurl?: unknown };
    if (isNonEmptyString(nurl)) qualifiedPoliteTriggerPixel(MODULE_TYPE_BIDDER, bid.bidder)(nurl);
  },

  // The billing notice, when Prebid bills the bid.
  onBidBillable(bid) {
    if (isNonEmptyString(bid?.burl)) qualifiedPoliteTriggerPixel(MODULE_TYPE_BIDDER, bid.bidder)(bid.burl);
  },
};

registerBidder(spec);
