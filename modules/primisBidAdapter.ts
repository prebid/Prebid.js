import { deepSetValue, generateUUID, logError } from '../src/utils.js';
import { AdapterRequest, BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, NATIVE, VIDEO } from '../src/mediaTypes.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';

import { interpretResponse, enrichImp, enrichRequest, getGzipSetting, getUserSyncs as getNexx360UserSyncs } from '../libraries/nexx360Utils/index.js';
import { BidRequest, ClientBidderRequest } from '../src/adapterManager.js';
import { ORTBImp, ORTBRequest } from '../src/prebid.public.js';
import type { RequireAtLeastOne } from '../src/types/objects.d.ts';

const BIDDER_CODE = 'primis';
const REQUEST_URL = 'https://fast.nexx360.io/primis';
const PAGE_VIEW_ID = generateUUID();
const BIDDER_VERSION = '1.0';
// Primis' own GVL ID, plus Nexx360's, which owns the endpoint
const GVLID = [228, 965];

export type PrimisBidParams = RequireAtLeastOne<{
  tagId?: string;
  placement?: string;
  customId?: string;
}, "tagId" | "placement">;

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: PrimisBidParams;
  }
}

const converter = ortbConverter({
  context: {
    netRevenue: true,
    ttl: 120,
  },
  imp(buildImp, bidRequest: BidRequest<typeof BIDDER_CODE>, context) {
    let imp:ORTBImp = buildImp(bidRequest, context);
    const { tagid } = imp;
    imp = enrichImp(imp, bidRequest);
    // enrichImp always sets the ad unit code: keep the publisher's tagid when there is one
    if (tagid) imp.tagid = tagid;
    deepSetValue(imp, 'ext.primis', bidRequest.params);
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    let request:ORTBRequest = buildRequest(imps, bidderRequest, context);
    const { cur } = request;
    request = enrichRequest(request, null, PAGE_VIEW_ID, BIDDER_VERSION);
    // enrichRequest always sets USD: keep the currency resolved by the converter when there is one
    if (cur?.length) request.cur = cur;
    return request;
  },
});

const isNonEmptyString = (value: unknown): boolean => typeof value === 'string' && value !== '';

const isBidRequestValid = (bid:BidRequest<typeof BIDDER_CODE>): boolean => {
  if (!isNonEmptyString(bid.params?.tagId) && !isNonEmptyString(bid.params?.placement)) {
    logError('bid.params.tagId or bid.params.placement must be a non-empty string');
    return false;
  }
  return true;
};

const buildRequests = (
  bidRequests: BidRequest<typeof BIDDER_CODE>[],
  bidderRequest: ClientBidderRequest<typeof BIDDER_CODE>,
): AdapterRequest => {
  const data:ORTBRequest = converter.toORTB({ bidRequests, bidderRequest });
  const adapterRequest:AdapterRequest = {
    method: 'POST',
    url: REQUEST_URL,
    data,
    options: {
      endpointCompression: getGzipSetting(BIDDER_CODE, true),
    },
  };
  return adapterRequest;
};

const getUserSyncs: BidderSpec<typeof BIDDER_CODE>['getUserSyncs'] = (syncOptions, responses, gdprConsent, uspConsent, gppConsent, coppa) => {
  if (coppa) return [];
  return getNexx360UserSyncs(syncOptions, responses, gdprConsent, uspConsent);
};

export const spec:BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  supportedMediaTypes: [BANNER, VIDEO, NATIVE],
  isBidRequestValid,
  buildRequests,
  interpretResponse,
  getUserSyncs,
};

registerBidder(spec);
