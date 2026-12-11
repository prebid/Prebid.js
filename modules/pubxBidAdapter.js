import { deepSetValue, deepAccess } from '../src/utils.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { getMeta, getPageDocument, getTitle } from '../src/activities/pageDetail.js';
import { activityParams } from '../src/activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from '../src/activities/modules.js';
import { getRefererInfo } from '../src/refererDetection.js';

const BIDDER_CODE = 'pubx';
const BID_ENDPOINT = 'https://api.primecaster.net/adlogue/api/slot/bid';
const USER_SYNC_URL = 'https://api.primecaster.net/primecaster_dmppv.html';
export const spec = {
  code: BIDDER_CODE,
  isBidRequestValid: function(bid) {
    if (!(bid.params.sid)) {
      return false;
    } else { return true; }
  },
  buildRequests: function(validBidRequests) {
    return validBidRequests.map(bidRequest => {
      const bidId = bidRequest.bidId;
      const params = bidRequest.params;
      const sid = params.sid;
      const pageUrl = deepAccess(bidRequest, 'ortb2.site.page').replace(/\?.*$/, '');
      const pageEnc = encodeURIComponent(pageUrl);
      const payload = {
        sid: sid,
        pu: pageEnc,
      };
      return {
        id: bidId,
        method: 'GET',
        url: BID_ENDPOINT,
        data: payload,
      };
    });
  },
  interpretResponse: function(serverResponse, bidRequest) {
    const body = serverResponse.body;
    const bidResponses = [];
    if (body.cid) {
      const bidResponse = {
        requestId: bidRequest.id,
        cpm: body.cpm,
        currency: body.currency,
        width: body.width,
        height: body.height,
        creativeId: body.cid,
        netRevenue: true,
        ttl: body.TTL,
        ad: body.adm
      };
      if (body.adomains) {
        deepSetValue(bidResponse, 'meta.advertiserDomains', Array.isArray(body.adomains) ? body.adomains : [body.adomains]);
      }
      bidResponses.push(bidResponse);
    }
    return bidResponses;
  },
  /**
   * Determine which user syncs should occur
   * @param {object} syncOptions
   * @param {Array} serverResponses
   * @returns {Array} User sync pixels
   */
  getUserSyncs: function (syncOptions, serverResponses) {
    // `this` is the (possibly aliased) spec that registers the syncs
    const pageDetailParams = activityParams(MODULE_TYPE_BIDDER, this?.code || BIDDER_CODE);
    const pageDoc = getPageDocument(pageDetailParams);
    const kwContents = pageDoc ? getMeta(pageDoc, { name: 'keywords' }) : '';
    let kwString;
    let kwEnc = '';
    let titleContent = pageDoc ? getTitle(pageDoc) : '';
    let titleEnc = '';
    let descContent = pageDoc ? getMeta(pageDoc, { name: 'description' }) : '';
    let descEnc = '';
    const refererInfo = getRefererInfo(pageDetailParams);
    // the frame's own location, as before (location.href); you may prefer refererInfo.page (the page) here
    const pageUrl = (refererInfo.frameLocation || '').replace(/\?.*$/, '');
    const pageEnc = encodeURIComponent(pageUrl);
    const refUrl = (refererInfo.ref || '').replace(/\?.*$/, '');
    const refEnc = encodeURIComponent(refUrl);
    if (kwContents) {
      if (kwContents.length > 20) {
        const kwArray = kwContents.substr(0, 20).split(',');
        kwArray.pop();
        kwString = kwArray.join();
      } else {
        kwString = kwContents;
      }
      kwEnc = encodeURIComponent(kwString);
    }
    if (titleContent) {
      if (titleContent.length > 30) {
        titleContent = titleContent.substr(0, 30);
      }
      titleEnc = encodeURIComponent(titleContent);
    }
    if (descContent) {
      if (descContent.length > 60) {
        descContent = descContent.substr(0, 60);
      }
      descEnc = encodeURIComponent(descContent);
    }
    return (syncOptions.iframeEnabled) ? [{
      type: 'iframe',
      url: USER_SYNC_URL + '?pkw=' + kwEnc + '&pd=' + descEnc + '&pu=' + pageEnc + '&pref=' + refEnc + '&pt=' + titleEnc
    }] : [];
  }
};
registerBidder(spec);
