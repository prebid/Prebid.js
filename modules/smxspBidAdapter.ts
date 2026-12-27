import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER } from '../src/mediaTypes.js';
import { deepSetValue } from '../src/utils.js';

export interface SmartXSPBidParams {
  /**
   * SmartXSP publisher account ID, given during onboarding.
   */
  accountId: number | string;
  /**
   * Ad unit path declared in SmartXSP (for example `home/top`). Defaults to the
   * ad unit's `ortb2Imp.tagid`, then to its code.
   */
  unit?: string;
  /**
   * Key-values used by the SmartXSP line item targeting.
   */
  kv?: Record<string, string | string[]>;
  /**
   * Always returns a fixed, non billable test bid.
   */
  test?: boolean;
}

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: SmartXSPBidParams;
  }
}

const BIDDER_CODE = 'smxsp';
const GVLID = 1338;
const ENDPOINT_URL = 'https://ads.deepsmx.com/openrtb/prebid';
const DEFAULT_TTL = 300;
const DEFAULT_CURRENCY = 'EUR';

const converter = ortbConverter<typeof BIDDER_CODE>({
  context: {
    netRevenue: true,
    ttl: DEFAULT_TTL,
    currency: DEFAULT_CURRENCY,
    mediaType: BANNER,
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    const params = bidRequest.params;
    imp.tagid = imp.tagid || bidRequest.adUnitCode;
    deepSetValue(imp, 'ext.bidder', {
      accountId: params.accountId,
      ...(params.unit ? { unit: params.unit } : {}),
      ...(params.kv ? { kv: params.kv } : {}),
      ...(params.test === true ? { test: true } : {}),
    });
    return imp;
  },
});

const isAccountId = (value: unknown): boolean =>
  (typeof value === 'number' && Number.isInteger(value) && value > 0) ||
  (typeof value === 'string' && /^[1-9][0-9]*$/.test(value));

const isBidRequestValid: BidderSpec<typeof BIDDER_CODE>['isBidRequestValid'] = (bid) => {
  const params = bid?.params;
  if (!params) {
    return false;
  }
  if (params.unit !== undefined && (typeof params.unit !== 'string' || params.unit.length === 0)) {
    return false;
  }
  return params.test === true || isAccountId(params.accountId);
};

const buildRequests: BidderSpec<typeof BIDDER_CODE>['buildRequests'] = (validBidRequests, bidderRequest) => {
  const data = converter.toORTB({ bidRequests: validBidRequests, bidderRequest });
  return {
    method: 'POST',
    url: ENDPOINT_URL,
    data,
    // SmartXSP sets no cookies and registers no user syncs: the request is sent
    // uncredentialed, as text/plain to avoid a CORS preflight.
    options: { withCredentials: false, contentType: 'text/plain' },
  };
};

const interpretResponse: BidderSpec<typeof BIDDER_CODE>['interpretResponse'] = (serverResponse, request) => {
  if (!serverResponse?.body) {
    return [];
  }
  return converter.fromORTB({ response: serverResponse.body, request: request.data });
};

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  supportedMediaTypes: [BANNER],
  isBidRequestValid,
  buildRequests,
  interpretResponse,
  getUserSyncs: () => [],
};

registerBidder(spec);
