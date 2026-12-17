import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { pbsExtensions } from '../libraries/pbsExtensions/pbsExtensions.js';
import { type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, VIDEO } from '../src/mediaTypes.js';

const BIDDER_CODE = 'phaistos' as const;
const GVLID = 47;
const ENDPOINT = 'https://pbs.phaistos.eu/openrtb2/auction';
const COOKIE_SYNC_ENDPOINT = 'https://pbs.phaistos.eu/cookie_sync';
const COOKIE_SYNC_IFRAME = 'https://pbs.phaistos.eu/static/cookie_sync.html';
const DEFAULT_CURRENCY = 'EUR';
const DEFAULT_TTL = 300;
const MAX_SYNC_COUNT = 8;
const MAX_TRACKED_ACCOUNTS = 20;

/** OpenRTB request id → publisher account, so sync can match the auction it belongs to. */
const accountByRequestId = new Map<string, string>();

export type PhaistosBidParams = {
  /** Phaistos Grxchange ad unit id. */
  id: string | number;
  /** Optional Grxchange origin (e.g. `https://x.grxchange.gr`). */
  host?: string;
  /** Publisher account. Sent on the bidder params. */
  accountId: string;
};

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: PhaistosBidParams;
  }
}

export function clearSyncAccounts(): void {
  accountByRequestId.clear();
}

function hasPlacementId(params: PhaistosBidParams | undefined): boolean {
  if (!params) {
    return false;
  }
  return params.id != null && params.id !== '';
}

function accountIdOf(params: PhaistosBidParams | undefined): string {
  const accountId = params?.accountId;
  return typeof accountId === 'string' ? accountId.trim() : '';
}

function resolveAccountId(bidRequests: { params?: PhaistosBidParams }[]): string {
  return accountIdOf(bidRequests[0]?.params);
}

const converter = ortbConverter<typeof BIDDER_CODE>({
  processors: pbsExtensions,
  context: {
    netRevenue: true,
    ttl: DEFAULT_TTL,
    currency: DEFAULT_CURRENCY,
  },
});

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  // Expand sets the host `uids` cookie via credentialed auction + iframe sync.
  disclosureURL: 'https://static.adman.gr/phaistos_ads_cookies_disclosure.json',
  supportedMediaTypes: FEATURES.VIDEO ? [BANNER, VIDEO] : [BANNER],

  isBidRequestValid(bid) {
    return hasPlacementId(bid?.params) && accountIdOf(bid?.params) !== '';
  },

  buildRequests(validBidRequests, bidderRequest) {
    if (!validBidRequests?.length || !bidderRequest) {
      return [];
    }
    const account = resolveAccountId(validBidRequests);
    const data = converter.toORTB({ bidRequests: validBidRequests, bidderRequest });
    if (data?.id && account) {
      if (accountByRequestId.size >= MAX_TRACKED_ACCOUNTS) {
        const oldest = accountByRequestId.keys().next().value;
        if (oldest != null) {
          accountByRequestId.delete(oldest);
        }
      }
      accountByRequestId.set(data.id, account);
    }
    return [{
      method: 'POST',
      url: ENDPOINT,
      data,
      options: {
        contentType: 'text/plain',
        withCredentials: true,
      },
    }];
  },

  interpretResponse(serverResponse, request) {
    const body = serverResponse?.body;
    if (!body || typeof body !== 'object') {
      return [];
    }
    return (converter.fromORTB({
      response: body,
      request: request.data,
    }) as { bids: any[] }).bids;
  },

  getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent, coppa) {
    const account = takeSyncAccount(serverResponses);
    if (coppa || !syncOptions.iframeEnabled || !account) {
      return [];
    }
    const { gdprApplies, consentString } = gdprConsent || {};
    const qs = new URLSearchParams({
      endpoint: COOKIE_SYNC_ENDPOINT,
      max_sync_count: String(MAX_SYNC_COUNT),
      bidders: BIDDER_CODE,
    });
    if (typeof gdprApplies === 'boolean') {
      qs.set('gdpr', gdprApplies ? '1' : '0');
    }
    if (consentString) {
      qs.set('gdpr_consent', consentString);
    }
    if (uspConsent) {
      qs.set('us_privacy', uspConsent);
    }
    if (gppConsent?.gppString) {
      qs.set('gpp', gppConsent.gppString);
      if (Array.isArray(gppConsent.applicableSections)) {
        qs.set('gpp_sid', gppConsent.applicableSections.toString());
      }
    }
    // Core only checks this outer iframe. The loader fires PBS's returned
    // pixels itself, so an image-sync ban has to travel with the URL.
    if (syncOptions.pixelEnabled === false) {
      qs.set('pixel_enabled', '0');
    }
    qs.set('account', account);
    return [{ type: 'iframe', url: `${COOKIE_SYNC_IFRAME}?${qs}` }];
  },
};

/**
 * Account for the response whose OpenRTB id we stored at build time.
 * A body with no id (HTTP 204) is not matched: it must not be sent under
 * whatever other auction is still tracked.
 */
function takeSyncAccount(serverResponses: { body?: any }[] | undefined): string {
  for (const resp of serverResponses || []) {
    const requestId = resp?.body?.id;
    if (requestId && accountByRequestId.has(requestId)) {
      const account = accountByRequestId.get(requestId) || '';
      accountByRequestId.delete(requestId);
      return account;
    }
  }
  return '';
}

registerBidder(spec);
