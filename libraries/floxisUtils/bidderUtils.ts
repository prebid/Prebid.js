import type { BidderSpec, AdapterRequest, ExtendedResponse } from '../../src/adapters/bidderFactory.js';
import type { BidRequest } from '../../src/adapterManager.js';
import type { StorageManager } from '../../src/storageManager.js';
import type { UserSync } from '../../src/userSync.js';
import type { Currency } from '../../src/types/common.d.ts';
import type { TCFConsentData } from '../../src/types/consent/tcf.d.ts';
import type { USPConsentData } from '../../src/types/consent/usp.d.ts';
import type { GPPConsentData } from '../../src/types/consent/gpp.d.ts';
import { BANNER, NATIVE, VIDEO } from '../../src/mediaTypes.js';
import { ortbConverter } from '../ortbConverter/converter.js';
import { qualifiedFetcherFactory } from '../../src/ajax.js';
import { triggerPixel, politeTriggerPixel, runBackgroundTask, mergeDeep, replaceAuctionPrice, generateUUID, deepAccess } from '../../src/utils.js';
import { isActivityAllowed } from '../../src/activities/rules.js';
import { activityParams } from '../../src/activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from '../../src/activities/modules.js';
import { ACTIVITY_TRANSMIT_EIDS, ACTIVITY_TRANSMIT_UFPD } from '../../src/activities/activities.js';

const DEFAULT_BID_TTL = 300;
const DEFAULT_CURRENCY = 'USD';
const DEFAULT_NET_REVENUE = true;
const SYNC_PATH = '/sync';
const TELEMETRY_PATH = '/event';
const ID_COOKIE_EXP = 2592000000; // 30 days
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BID_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TIMEOUT_BID_IDS = 32;
const MAX_TRACKED_BID_IDS = 1024;
const MAX_AUCTION_ELAPSED_MS = 60000;

// partner/region are interpolated into the request host, so they must be valid DNS labels —
// otherwise a value with URL delimiters (e.g. 'evil.com/x?') would change the request origin.
const HOST_LABEL_REGEX = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
export function isValidHostLabel(label: string): boolean {
  return typeof label === 'string' && HOST_LABEL_REGEX.test(label);
}

// IAB consent query params for the trackers /sync endpoint.
function buildConsentQuery(
  gdprConsent?: TCFConsentData | null,
  uspConsent?: USPConsentData | null,
  gppConsent?: GPPConsentData | null
): string[] {
  const query: string[] = [];
  if (gdprConsent) {
    if (typeof gdprConsent.gdprApplies === 'boolean') {
      query.push('gdpr=' + Number(gdprConsent.gdprApplies));
    }
    if (gdprConsent.consentString) {
      query.push('gdpr_consent=' + encodeURIComponent(gdprConsent.consentString));
    }
  }
  if (uspConsent) {
    query.push('us_privacy=' + encodeURIComponent(uspConsent));
  }
  if (gppConsent?.gppString && gppConsent?.applicableSections?.length) {
    query.push('gpp=' + encodeURIComponent(gppConsent.gppString));
    query.push('gpp_sid=' + encodeURIComponent(gppConsent.applicableSections.join(',')));
  }
  return query;
}

// Parse the server-echoed sync header (`seat=<seat>&region=<label>`) into a sync target. Returns null
// for an absent or malformed header so a response without it simply contributes no sync.
function parseSyncHeader(headerValue: unknown): ({ seat: string; region: string } | null) {
  if (typeof headerValue !== 'string' || !headerValue) return null;
  const params = new URLSearchParams(headerValue);
  const seat = params.get('seat');
  const region = params.get('region');
  if (!seat || !region || !isValidHostLabel(region)) return null;
  return { seat, region };
}

export interface FloxisBaseBidParams {
  /** Seat identifier issued by the exchange. */
  seat: string;
  /** Static CPM floor when no Floors API applies and floor signaling is not suppressed. */
  bidFloor?: number;
  /** Currency of the static floor; defaults to USD. */
  bidFloorCur?: Currency;
}

export interface FloxisRoute {
  region: string;
  partner: string;
}

export interface FloxisSpecConfig<B extends 'floxis' | 'adapex'> {
  code: B;
  gvlid: number;
  storage: StorageManager;
  storageKey: string;
  fallbackIdField: string;
  resolveRoute(params: Partial<FloxisBaseBidParams & FloxisRoute>): FloxisRoute;
  getBidHost(region: string, partner: string): string | null;
  getSyncOrigin(region: string): string | null;
  telemetryOrigin: string;
  isTelemetryEnabled?(): boolean;
  syncHeader?: string;
}

export function createFloxisSpec<B extends 'floxis' | 'adapex'>(config: FloxisSpecConfig<B>): BidderSpec<B> {
  const {
    code, gvlid, storage, storageKey, fallbackIdField, resolveRoute, getBidHost, getSyncOrigin, telemetryOrigin, isTelemetryEnabled = () => true, syncHeader
  } = config;

  function normalizeBidParams(params: Partial<FloxisBaseBidParams & FloxisRoute> = {}) {
    return { seat: params.seat, ...resolveRoute(params) };
  }

  function getEndpointUrl(seat: string, region: string, partner: string) {
    const host = getBidHost(region, partner);
    return host ? `https://${host}/pbjs?seat=${encodeURIComponent(seat)}` : null;
  }

  function buildEventUrl(eventType: string, { seat, region }: { seat: string; region: string }, extras: Record<string, string | number>, consentSuffix: string) {
    const base = `${telemetryOrigin}${TELEMETRY_PATH}?event=${encodeURIComponent(eventType)}&seat=${encodeURIComponent(seat)}&region=${encodeURIComponent(region)}`;
    const extraParams = Object.entries(extras)
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&');
    return base + (extraParams ? '&' + extraParams : '') + consentSuffix;
  }

  function bodySyncUrl(url: string): string | null {
    try {
      return new URL(url).protocol === 'https:' ? url : null;
    } catch (e) {
      return null;
    }
  }

  // bidId (the imp.id sent) -> the seat|region it was sent to. Core rewrites a timed-out bid's params to every
  // param set the bidder has on the ad unit, so the timeout hook cannot attribute a bid to its seat on its own.
  const sentBidTargets = new Map<string, string>();

  function trackSentBid(bidId: unknown, target: string) {
    if (typeof bidId !== 'string' || !BID_ID_REGEX.test(bidId)) return;
    sentBidTargets.delete(bidId);
    sentBidTargets.set(bidId, target);
    if (sentBidTargets.size > MAX_TRACKED_BID_IDS) {
      sentBidTargets.delete(sentBidTargets.keys().next().value as string);
    }
  }

  // Flushed on page hide so a busy page that closes before the background task runs still reports.
  const pendingTimeoutBeacons = new Set<{ url: string; bidder: string }>();
  let flushOnHideRegistered = false;

  function sendTimeoutBeacon(beacon: { url: string; bidder: string }) {
    if (!pendingTimeoutBeacons.delete(beacon)) return;
    try {
      qualifiedFetcherFactory(MODULE_TYPE_BIDDER, beacon.bidder)(beacon.url, { method: 'GET', mode: 'no-cors', credentials: 'omit', keepalive: true }).catch(() => {});
    } catch (e) { }
  }

  function flushTimeoutBeacons() {
    pendingTimeoutBeacons.forEach(sendTimeoutBeacon);
  }

  function queueTimeoutBeacon(url: string, bidder: string) {
    if (!flushOnHideRegistered) {
      flushOnHideRegistered = true;
      window.addEventListener('pagehide', flushTimeoutBeacons);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushTimeoutBeacons();
      });
    }
    const beacon = { url, bidder };
    pendingTimeoutBeacons.add(beacon);
    runBackgroundTask(() => sendTimeoutBeacon(beacon));
  }

  function isValidStoredId(id: string | null): boolean {
    return typeof id === 'string' && UUID_REGEX.test(id);
  }

  function getOrCreatePersistedId(): string | null {
    try {
      const localOk = storage.localStorageIsEnabled();
      const cookieOk = storage.cookiesAreEnabled();
      if (!localOk && !cookieOk) return null;

      let id = localOk ? storage.getDataFromLocalStorage(storageKey) : null;
      if (!isValidStoredId(id) && cookieOk) {
        id = storage.getCookie(storageKey);
      }
      const minted = !isValidStoredId(id);
      if (minted) {
        id = generateUUID();
      }

      if (localOk) {
        storage.setDataInLocalStorage(storageKey, id);
      }
      if (cookieOk) {
        const expires = new Date(Date.now() + ID_COOKIE_EXP).toUTCString();
        storage.setCookie(storageKey, id, expires);
      }

      if (minted &&
          storage.getDataFromLocalStorage(storageKey) !== id &&
          storage.getCookie(storageKey) !== id) {
        return null;
      }
      return id;
    } catch (e) {
      return null;
    }
  }

  function createIdResolver() {
    let resolved = false;
    let id: string | null = null;
    return () => {
      if (!resolved) {
        resolved = true;
        id = getOrCreatePersistedId();
      }
      return id;
    };
  }

  const converter = ortbConverter<B>({
    context: {
      netRevenue: DEFAULT_NET_REVENUE,
      ttl: DEFAULT_BID_TTL,
      currency: DEFAULT_CURRENCY,
      nativeRequest: { eventtrackers: [{ event: 1, methods: [1, 2] }] }
    },
    imp(buildImp, bidRequest, context) {
      const imp = buildImp(bidRequest, context);

      // Placement identity for SSP-side reporting; ortb2Imp.tagid (already merged in by buildImp) wins.
      if (!imp.tagid && bidRequest.adUnitCode) {
        imp.tagid = bidRequest.adUnitCode;
      }

      // buildImp handles the Floors API; a skipped or suppressed floor must stay unsignaled.
      const floorData = deepAccess(bidRequest, 'floorData');
      const floorSuppressed = floorData?.noFloorSignaled || (floorData?.skipped && floorData.skippedReason !== 'not_found');
      if (imp.bidfloor == null && typeof bidRequest.getFloor !== 'function' &&
          !floorSuppressed && bidRequest.params?.bidFloor > 0) {
        imp.bidfloor = parseFloat(bidRequest.params.bidFloor);
        imp.bidfloorcur = bidRequest.params.bidFloorCur || DEFAULT_CURRENCY;
      }

      return imp;
    },
    request(buildRequest, imps, bidderRequest, context) {
      const req = buildRequest(imps, bidderRequest, context);
      if (!req.cur) {
        req.cur = [DEFAULT_CURRENCY];
      }
      mergeDeep(req, {
        at: 1,
        ext: {
          prebid: {
            adapter: code,
            version: '$prebid.version$'
          }
        }
      });
      // Client time spent before this request was built, so the exchange can tell it apart from network time.
      const auctionStart = bidderRequest.auctionStart;
      if (typeof auctionStart === 'number' && Number.isFinite(auctionStart)) {
        const elapsed = Math.round(Date.now() - auctionStart);
        if (elapsed >= 0 && elapsed <= MAX_AUCTION_ELAPSED_MS) {
          mergeDeep(req, { ext: { auction_elapsed_ms: elapsed } });
        }
      }
      const identityParams = activityParams(MODULE_TYPE_BIDDER, bidderRequest.bidderCode || code);
      const canTransmitId = isActivityAllowed(ACTIVITY_TRANSMIT_EIDS, identityParams) &&
        isActivityAllowed(ACTIVITY_TRANSMIT_UFPD, identityParams);
      // Core redaction does not cover these exchange-specific ID fields.
      if (!canTransmitId) {
        delete req.user?.ext?.wlid;
        delete req.user?.ext?.floxisId;
      } else if (!req.user?.ext?.[fallbackIdField]) {
        const fallbackId = (context.resolveFallbackId as () => string | null)();
        if (fallbackId) {
          // mergeDeep, not deepSetValue: it repairs a non-object user/user.ext, which publisher ortb2 can supply
          mergeDeep(req, { user: { ext: { [fallbackIdField]: fallbackId } } });
        }
      }
      return req;
    },
    bidResponse(buildBidResponse, bid, context) {
      const bidResponse = buildBidResponse(bid, context);
      const ext = bid.ext || {};
      bidResponse.meta = bidResponse.meta || {};
      if (typeof ext.dspid === 'number' || typeof ext.dspid === 'string') bidResponse.meta.networkId = ext.dspid;
      if (ext.advertiser_name) bidResponse.meta.advertiserName = ext.advertiser_name;
      if (ext.agency_name) bidResponse.meta.agencyName = ext.agency_name;
      if (ext.agency_id) bidResponse.meta.agencyId = ext.agency_id;
      if (bidResponse.mediaType) bidResponse.meta.mediaType = bidResponse.mediaType;
      return bidResponse;
    }
  });

  return {
    code,
    gvlid,
    supportedMediaTypes: [BANNER, VIDEO, NATIVE],

    isBidRequestValid(bid) {
      const seat = bid?.params?.seat;
      return typeof seat === 'string' && seat.length > 0;
    },

    buildRequests(validBidRequests = [], bidderRequest) {
      if (!validBidRequests.length) return [];
      const bidRequestsByParams = validBidRequests.reduce<Record<string, (BidRequest<B> & { params: FloxisBaseBidParams & FloxisRoute })[]>>((groups, bidRequest) => {
        const { seat, region, partner } = normalizeBidParams(bidRequest.params);
        const key = `${seat}|${region}|${partner}`;
        groups[key] = groups[key] || [];
        groups[key].push({
          ...bidRequest,
          params: {
            ...bidRequest.params,
            seat,
            region,
            partner
          }
        });
        return groups;
      }, {});

      const groups = Object.values(bidRequestsByParams);
      const resolveFallbackId = createIdResolver();

      return groups.map((groupedBidRequests): AdapterRequest | null => {
        const { seat, region, partner } = groupedBidRequests[0].params;
        const url = getEndpointUrl(seat, region, partner);
        if (!url) return null;
        groupedBidRequests.forEach((bidRequest) => trackSentBid(bidRequest.bidId, `${seat}|${region}`));
        return {
          method: 'POST',
          url,
          data: converter.toORTB({ bidRequests: groupedBidRequests, bidderRequest, context: { resolveFallbackId } }),
          options: {
            withCredentials: true,
            contentType: 'text/plain',
            endpointCompression: true
          }
        };
      }).filter(Boolean);
    },

    interpretResponse(response, request) {
      if (!response?.body || !request?.data) return [];
      return (converter.fromORTB({ request: request.data, response: response.body }) as ExtendedResponse)?.bids || [];
    },

    getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent) {
      if (!syncOptions.iframeEnabled && !syncOptions.pixelEnabled) return [];
      if (!serverResponses || !serverResponses.length) return [];
      const pixelType = syncOptions.iframeEnabled ? 'iframe' : 'image';
      // Only honor a body sync whose type is enabled here — core userSync drops a disabled-type sync.
      const isEnabledSync = (e) => e && typeof e.url === 'string' && e.url && bodySyncUrl(e.url) &&
        ((e.type === 'iframe' && syncOptions.iframeEnabled) || (e.type === 'image' && syncOptions.pixelEnabled));
      const seen = {};
      const syncs: UserSync[] = [];
      serverResponses.forEach((serverResponse) => {
        // body.ext.sync is primary; serverResponse.headers is not a real Headers object in every Prebid build.
        const bodySyncs = serverResponse?.body?.ext?.sync;
        if (Array.isArray(bodySyncs) && bodySyncs.length) {
          const entry = bodySyncs.find((e) => isEnabledSync(e) && e.type === pixelType) || bodySyncs.find(isEnabledSync);
          const url = entry && bodySyncUrl(entry.url);
          if (url) {
            if (!seen[url]) {
              seen[url] = true;
              syncs.push({ type: entry.type, url });
            }
            return;
          }
          // body carried no entry of an enabled sync type — fall through to the header path below
        }
        if (!syncHeader) return;
        const target = parseSyncHeader(serverResponse?.headers?.get?.(syncHeader));
        if (!target) return;
        const { seat, region } = target;
        const host = getSyncOrigin(region);
        if (!host) return;
        const query = buildConsentQuery(gdprConsent, uspConsent, gppConsent);
        const consentSuffix = query.length ? '&' + query.join('&') : '';
        // Dedupe on the final URL so a header sync collapses with a same-URL body.ext.sync entry in a mixed rollout.
        const url = `${host}${SYNC_PATH}?seat=${encodeURIComponent(seat)}${consentSuffix}`;
        if (seen[url]) return;
        seen[url] = true;
        syncs.push({ type: pixelType, url });
      });
      return syncs;
    },

    onDataDeletionRequest() {
      storage.removeDataFromLocalStorage(storageKey);
      storage.setCookie(storageKey, '', 'Thu, 01 Jan 1970 00:00:01 GMT');
    },

    onBidBillable(bid) {
      // Fire the DSP billing notice on billing (which respects bidViewability's deferral), substituting
      // the cleared price into the ${AUCTION_PRICE} macro. originalCpm is pre-currency-conversion.
      if (bid.burl) {
        triggerPixel(replaceAuctionPrice(bid.burl, bid.originalCpm || bid.cpm));
      }
    },

    onTimeout(timeoutData) {
      // Report client-observed auction timeouts as cookieless operational telemetry.
      // One beacon per distinct (seat, region); no consent exposed in timeout entries.
      try {
        if (!isTelemetryEnabled() || !Array.isArray(timeoutData)) return;
        const beacons = new Map<string, { seat: string; region: string; timeout: number | undefined; bidIds: string[] }>();
        timeoutData.forEach((entry) => {
          if (!entry) return;
          const bidParams = Array.isArray(entry.params) ? entry.params : [entry.params];
          bidParams.forEach((params) => {
            if (!params) return;
            const { seat, region } = normalizeBidParams(params);
            if (!seat) return;
            const key = `${seat}|${region}`;
            if (!beacons.has(key)) beacons.set(key, { seat, region, timeout: entry.timeout, bidIds: [] });
          });
        });
        timeoutData.forEach((entry) => {
          const bidId = entry?.bidId;
          const target = typeof bidId === 'string' ? sentBidTargets.get(bidId) : undefined;
          const beacon = target != null ? beacons.get(target) : undefined;
          if (!beacon) return;
          sentBidTargets.delete(bidId);
          if (beacon.bidIds.length < MAX_TIMEOUT_BID_IDS && !beacon.bidIds.includes(bidId)) beacon.bidIds.push(bidId);
        });
        beacons.forEach(({ seat, region, timeout, bidIds }) => {
          const extras = {
            ...(timeout != null ? { duration: timeout } : {}),
            ...(bidIds.length ? { bidIds: bidIds.join(',') } : {})
          };
          queueTimeoutBeacon(buildEventUrl('timeout', { seat, region }, extras, ''), timeoutData[0]?.bidder || code);
        });
      } catch (e) { }
    },

    onBidderError({ error, bidderRequest }) {
      // Report client-observed bidder transport errors as cookieless operational telemetry.
      // One beacon per distinct (seat, region); status/timedout are constant across the call.
      try {
        if (!isTelemetryEnabled()) return;
        const bids = bidderRequest?.bids;
        if (!Array.isArray(bids)) return;
        const status = error?.status != null ? error.status : undefined;
        const timedout = error?.timedOut ? 1 : 0;
        // domain (not page): refererInfo.page carries the location query string, which can hold
        // identifiers — the domain is enough to know which publisher errored and keeps the beacon identifier-free.
        const puburl = bidderRequest?.refererInfo?.domain;
        const consentQuery = buildConsentQuery(
          bidderRequest?.gdprConsent,
          bidderRequest?.uspConsent,
          bidderRequest?.gppConsent
        );
        const consentSuffix = consentQuery.length ? '&' + consentQuery.join('&') : '';
        const targets = new Map<string, { seat: string; region: string; partner: string }>();
        bids.forEach((bid) => {
          const { seat, region, partner } = normalizeBidParams(bid?.params);
          if (typeof seat !== 'string' || !seat) return;
          const url = getEndpointUrl(seat, region, partner);
          if (url) targets.set(url, { seat, region, partner });
        });
        let failedTargets = Array.from(targets.values());
        // Core passes the whole auction to this hook, even when just one split request failed.
        if (failedTargets.length > 1) {
          if (!error?.responseURL) return;
          const url = new URL(error.responseURL);
          failedTargets = failedTargets.filter(({ seat, region, partner }) =>
            url.protocol === 'https:' && url.host === getBidHost(region, partner)?.toLowerCase() &&
            url.pathname === '/pbjs' && url.searchParams.get('seat') === seat);
        }
        failedTargets.forEach(({ seat, region }) => {
          const extras = {
            ...(status != null ? { status } : {}),
            timedout,
            ...(puburl ? { puburl } : {})
          };
          politeTriggerPixel(buildEventUrl('bidder-error', { seat, region }, extras, consentSuffix), 'omit');
        });
      } catch (e) { }
    }
  };
}
