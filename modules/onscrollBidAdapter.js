// Prebid.js bid adapter for the OnScroll SSP.
// File location in the Prebid.js repository: modules/onscrollBidAdapter.js
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, VIDEO } from '../src/mediaTypes.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { deepSetValue, deepAccess, politeTriggerPixel, isStr, isNumber, logWarn } from '../src/utils.js';

/**
 * @typedef {import('../src/adapters/bidderFactory.js').BidRequest} BidRequest
 * @typedef {import('./onscrollBidAdapter.d.ts').OnscrollBidParams} OnscrollBidParams
 * @typedef {BidRequest & { params: OnscrollBidParams }} OnscrollBidRequest
 */

const BIDDER_CODE = 'onscroll';
const ENDPOINT = 'https://ssp.onscrollmedia.com/openrtb2/auction';
const ADAPTER_VERSION = '1.0.0';

const converter = ortbConverter({
  context: {
    netRevenue: true,
    ttl: 300,
    currency: 'USD',
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    const placementId = String(bidRequest.params.placementId);
    imp.tagid = placementId;
    deepSetValue(imp, 'ext.onscroll.placementId', placementId);
    // Static floor from params, only when the Prebid floors module did not set one.
    const floor = Number(bidRequest.params.bidFloor);
    if (!imp.bidfloor && floor > 0) {
      imp.bidfloor = floor;
      imp.bidfloorcur = 'USD';
    }
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);
    if (!request.tmax && bidderRequest.timeout) request.tmax = bidderRequest.timeout;
    deepSetValue(request, 'ext.onscroll.adapterVersion', ADAPTER_VERSION);
    return request;
  },
  bidResponse(buildBidResponse, bid, context) {
    // OnScroll always returns the ad markup in adm. The nurl is our win notice, so it
    // is kept out of the converter (which would treat it as a VAST URL for video)
    // and fired from onBidWon instead.
    const { nurl, ...rest } = bid;
    const bidResponse = buildBidResponse(rest, context);
    if (nurl) bidResponse.nurl = nurl;
    return bidResponse;
  },
});

export const spec = {
  code: BIDDER_CODE,
  supportedMediaTypes: [BANNER, VIDEO],

  /**
   * @param {OnscrollBidRequest} bid
   * @returns {boolean}
   */
  isBidRequestValid(bid) {
    const id = deepAccess(bid, 'params.placementId');
    const valid = (isStr(id) && id.length > 0) || isNumber(id);
    if (!valid) logWarn(`${BIDDER_CODE}: params.placementId is required`);
    return valid;
  },

  buildRequests(validBidRequests, bidderRequest) {
    if (!validBidRequests.length) return [];
    const endpoint = deepAccess(validBidRequests[0], 'params.endpoint') || ENDPOINT;
    return {
      method: 'POST',
      url: endpoint,
      data: converter.toORTB({ bidRequests: validBidRequests, bidderRequest }),
      options: { contentType: 'text/plain', withCredentials: true },
    };
  },

  interpretResponse(serverResponse, request) {
    if (!serverResponse || !serverResponse.body || !serverResponse.body.seatbid) return [];
    return converter.fromORTB({ response: serverResponse.body, request: request.data }).bids;
  },

  // User syncs with demand partners are added in a later release.
  getUserSyncs() {
    return [];
  },

  // Win notice: the OnScroll bid won the publisher's ad server auction.
  // Sent as a background keepalive request so it stays off the critical path.
  onBidWon(bid) {
    if (bid && bid.nurl) politeTriggerPixel(bid.nurl);
  },

  // Billing notice: the ad rendered (or the publisher called pbjs.triggerBilling).
  onBidBillable(bid) {
    if (bid && bid.burl) politeTriggerPixel(bid.burl);
  },
};

registerBidder(spec);
