import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, VIDEO } from '../src/mediaTypes.js';
import { deepSetValue, isStr, logError, politeTriggerPixel } from '../src/utils.js';

export interface AxonBidParams {
  /** Publisher ID, assigned by Adtech Lab. */
  publisherId: string;
  /** Optional placement ID within the publisher, assigned by Adtech Lab. */
  placementId?: string;
}

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: AxonBidParams;
  }
}

const BIDDER_CODE = 'axon';
const GVLID = 1679;
export const ENDPOINT_URL = 'https://bid.adtechlab.eu/v1/prebid';
const ADAPTER_VERSION = '1.0.0';
const ENDPOINT_ORIGIN = new URL(ENDPOINT_URL).origin;

function ownUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith(ENDPOINT_ORIGIN + '/');
}

function targetingPixel(bid: unknown): unknown {
  return (bid as { ext?: { axon?: { st?: unknown } } } | undefined)?.ext?.axon?.st;
}
const DEFAULT_CURRENCY = 'EUR';
const DEFAULT_TTL = 300;

const converter = ortbConverter<typeof BIDDER_CODE>({
  context: {
    netRevenue: true,
    ttl: DEFAULT_TTL,
    currency: DEFAULT_CURRENCY,
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    const { publisherId, placementId } = bidRequest.params;
    deepSetValue(imp, 'ext.axon.publisherId', publisherId);
    if (isStr(placementId) && placementId.length > 0) {
      deepSetValue(imp, 'ext.axon.placementId', placementId);
    }
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);
    if (!Array.isArray(request.cur) || request.cur.length === 0) {
      request.cur = [DEFAULT_CURRENCY];
    }
    deepSetValue(request, 'ext.axon.adapterVersion', ADAPTER_VERSION);
    return request;
  },
  bidResponse(buildBidResponse, bid, context) {
    const bidResponse = buildBidResponse(bid, context);
    const st = targetingPixel(bid);
    if (ownUrl(st)) {
      deepSetValue(bidResponse, 'ext.axon.st', st);
    }
    return bidResponse;
  },
});

const isBidRequestValid: BidderSpec<typeof BIDDER_CODE>['isBidRequestValid'] = (bid) => {
  const publisherId = bid?.params?.publisherId;
  if (!isStr(publisherId) || publisherId.length === 0) {
    logError(`${BIDDER_CODE}: params.publisherId must be a non-empty string`);
    return false;
  }
  const placementId = bid.params.placementId;
  if (placementId != null && !isStr(placementId)) {
    logError(`${BIDDER_CODE}: params.placementId must be a string`);
    return false;
  }
  return true;
};

const buildRequests: BidderSpec<typeof BIDDER_CODE>['buildRequests'] = (validBidRequests, bidderRequest) => {
  const data = converter.toORTB({ bidRequests: validBidRequests, bidderRequest });
  return {
    method: 'POST',
    url: ENDPOINT_URL,
    data,
    options: { withCredentials: false },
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
  supportedMediaTypes: [BANNER, VIDEO],
  isBidRequestValid,
  buildRequests,
  interpretResponse,
  getUserSyncs: () => [],
  onSetTargeting(bid) {
    const st = targetingPixel(bid);
    if (ownUrl(st)) {
      politeTriggerPixel(st, 'omit');
    }
  },
};

registerBidder(spec);
