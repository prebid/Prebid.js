import { _each, isArray, deepClone, getUniqueIdentifierStr, getBidIdParameter, getWindowTop, getParentWindow, getWinDimensions, sizesToSizeTuples } from '../src/utils.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { isActivityAllowed } from '../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from '../src/activities/activities.js';
import { activityParams } from '../src/activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from '../src/activities/modules.js';

/**
 * @typedef {import('../src/adapters/bidderFactory.js').BidRequest} BidRequest
 * @typedef {import('../src/adapters/bidderFactory.js').Bid} Bid
 * @typedef {import('../src/adapters/bidderFactory.js').BidderRequest} BidderRequest
 * @typedef {import('../src/adapters/bidderFactory.js').ServerRequest} ServerRequest
 * @typedef {import('../src/adapters/bidderFactory.js').ServerResponse} ServerResponse
 */

const BIDDER_CODE = 'bidglass';

const originOf = (url) => /^https?:\/\/[^/?#]+/i.exec(url || '')?.[0].toLowerCase() ?? null;

/**
 * What to send for a document that cannot be read. `url` is Prebid's address for it: the referrer of the frame below
 * it. When the browser names a different origin for that ancestor, the frame has navigated itself and the referrer
 * is its own earlier page, so only the ancestor's origin is known. A bare origin tells Bid Glass that the site is
 * known and the page is not, which is also all that a referrer trimmed to the origin plus "/" says.
 */
function disclosed(url, ancestorOrigin) {
  const origin = originOf(url);
  const ancestor = originOf(ancestorOrigin);
  if (ancestor && ancestor !== origin) return ancestor;
  return origin && url.length <= origin.length + 1 ? origin : url;
}

/**
 * Candidates for the referer (the page the ad is shown on), most preferred first. Bid Glass records the first one
 * on a domain registered for the site, by the same rule its own ad tags use, so every integration reports alike.
 *  1. the nearest document that can be read, starting with Prebid's own, that is a page rather than an ad slot
 *  2. what the browser disclosed about a document that cannot be read: see `disclosed`
 *  3. the documents passed over in 1 for being ad-slot sized
 * Every URL comes from `bidderRequest.refererInfo` (`frameLocation`, `stack`), so the list follows
 * `transmitPageDetail`. Where that activity is denied, each URL has been replaced with its
 * site's home page; the bare origin is sent instead, so the home page is not credited with visits to other pages.
 * Window sizes are only compared here; none is sent.
 *
 * @param {BidderRequest} [bidderRequest]
 * @param {number[]} adSize [width, height] of the largest ad in the request
 * @param {Window} win the window Prebid runs in
 * @return {string[]}
 */
export function getRefererCandidates(bidderRequest, adSize, win = window) {
  const refererInfo = bidderRequest?.refererInfo;
  const stack = refererInfo?.stack ?? [];
  const top = getWindowTop(win);
  const adArea = adSize[0] * adSize[1];
  const pageWithheld = !isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, activityParams(MODULE_TYPE_BIDDER, bidderRequest?.bidderCode || BIDDER_CODE));
  const pages = [];
  const slots = [];
  let ancestorOrigins;
  try {
    ancestorOrigins = win.location.ancestorOrigins;
  } catch (e) {
    // left undefined: Prebid's address is then taken as it is
  }
  let frame = win;

  // `stack` runs from the top window down to this one
  for (let level = 0; level < stack.length; level++) {
    const url = level === 0 ? refererInfo.frameLocation : stack[stack.length - 1 - level];
    let isPage = null;
    try {
      const { innerWidth, innerHeight, screen } = getWinDimensions(frame);
      // a frame holding only the ad has little room beyond it; a page has plenty, or fills the screen
      isPage = frame === top || innerWidth * innerHeight - adArea >= 150000 ||
        (innerWidth >= screen.width * 0.9 && innerHeight >= screen.height * 0.6);
    } catch (e) {
      // a cross-origin frame cannot be measured
    }
    if (isPage == null) {
      // in AMP this entry comes from the AMP runtime, not from the browser
      if (url && !refererInfo.isAmp) pages.push(disclosed(url, ancestorOrigins?.[level - 1]));
    } else if (/^https?:/i.test(url)) {
      (isPage ? pages : slots).push(pageWithheld ? originOf(url) : url);
    }
    frame = getParentWindow(frame);
  }

  return [...new Set(pages.concat(slots))];
}

/**
 * [width, height] of the largest ad any of the bids can show; [0, 0] when none names a size.
 *
 * @param {{sizes: *}[]} bids
 * @return {number[]}
 */
export function largestAdSize(bids) {
  return bids.flatMap(bid => sizesToSizeTuples(bid.sizes))
    .reduce((largest, size) => size[0] * size[1] > largest[0] * largest[1] ? size : largest, [0, 0]);
}

export const spec = {
  code: BIDDER_CODE,
  aliases: ['bg'], // short code
  /**
   * Determines whether or not the given bid request is valid.
   *
   * @param {BidRequest} bid The bid params to validate.
   * @return boolean True if this is a valid bid, and false otherwise.
   */
  isBidRequestValid: function(bid) {
    return !!bid.params.adUnitId; // only adUnitId is required
  },
  /**
   * Make a server request from the list of BidRequests.
   *
   * @param {BidRequest[]} validBidRequests an array of bids
   * @param {BidderRequest} bidderRequest request by bidder
   * @return {ServerRequest} Info describing the request to the server.
   */
  buildRequests: function(validBidRequests, bidderRequest) {
    /*
    Sample array entry for validBidRequests[]:
    [{
      "bidder": "bidglass",
      "bidId": "51ef8751f9aead",
      "params": {
      "adUnitId": 11,
      ...
      },
      "adUnitCode": "div-gpt-ad-1460505748561-0",
      "transactionId": "d7b773de-ceaa-484d-89ca-d9f51b8d61ec",
      "sizes": [[320,50],[300,250],[300,600]],
      "bidderRequestId": "418b37f85e772c",
      "auctionId": "18fd8b8b0bd757",
      "bidRequestsCount": 1
    }]
    */

    const imps = [];
    const getOrigins = function() {
      var ori = [window.location.protocol + '//' + window.location.hostname];

      if (window.location.ancestorOrigins) {
        for (var i = 0; i < window.location.ancestorOrigins.length; i++) {
          ori.push(window.location.ancestorOrigins[i]);
        }
      } else if (window !== getWindowTop()) {
        // Derive the parent origin
        var parts = document.referrer.split('/');

        ori.push(parts[0] + '//' + parts[2]);

        if (getParentWindow(window) !== getWindowTop()) {
          // Additional unknown origins exist
          ori.push('null');
        }
      }

      return ori;
    };

    const bidglass = window['bidglass'];

    _each(validBidRequests, function(bid) {
      bid.sizes = ((isArray(bid.sizes) && isArray(bid.sizes[0])) ? bid.sizes : [bid.sizes]);
      bid.sizes = bid.sizes.filter(size => isArray(size));

      var adUnitId = getBidIdParameter('adUnitId', bid.params);
      var options = deepClone(bid.params);

      delete options.adUnitId;

      // Merge externally set targeting params
      if (typeof bidglass === 'object' && bidglass.getTargeting) {
        const targeting = bidglass.getTargeting(adUnitId, options.targeting);

        if (targeting && Object.keys(targeting).length > 0) options.targeting = targeting;
      }

      // Stuff to send: [bid id, sizes, adUnitId, options]
      imps.push({
        bidId: bid.bidId,
        sizes: bid.sizes,
        adUnitId: adUnitId,
        options: options
      });
    });

    const refs = getRefererCandidates(bidderRequest, largestAdSize(imps));

    // Consent data
    const gdprConsentObj = bidderRequest && bidderRequest.gdprConsent;
    const gppConsentObj = bidderRequest && bidderRequest.gppConsent;
    const gppApplicableSections = gppConsentObj && gppConsentObj.applicableSections;
    const ortb2Regs = bidderRequest && bidderRequest.ortb2 && bidderRequest.ortb2.regs;
    const ortb2Gpp = ortb2Regs && ortb2Regs.gpp;

    // Build bid request data to be sent to ad server
    const bidReq = {
      reqId: getUniqueIdentifierStr(),
      imps: imps,
      // `ref` is the first candidate, for Bid Glass servers from before `refs`
      ref: refs[0] ?? null,
      refs: refs,
      ori: getOrigins(),

      // GDPR applies? numeric boolean
      gdprApplies: (gdprConsentObj && gdprConsentObj.gdprApplies) ? 1 : '',
      // IAB TCF consent string
      gdprConsent: (gdprConsentObj && gdprConsentObj.consentString) || '',

      // IAB GPP consent string
      gppString: (gppConsentObj && gppConsentObj.gppString) || ortb2Gpp || '',
      // GPP Applicable Section IDs
      gppSid: (isArray(gppApplicableSections) && gppApplicableSections.length)
        ? gppApplicableSections.join(',')
        : ((ortb2Gpp && ortb2Regs.gpp_sid) || '')
    };

    const url = 'https://bid.glass/ad/hb.php?' +
      `src=$$REPO_AND_VERSION$$`;

    return {
      method: 'POST',
      url: url,
      data: JSON.stringify(bidReq),
      options: {
        contentType: 'text/plain',
        withCredentials: false
      }
    };
  },

  /**
   * Unpack the response from the server into a list of bids.
   *
   * @param {ServerResponse} serverResponse A successful response from the server.
   * @param {ServerRequest} serverRequest The original server request for this bid
   * @return {Bid[]} An array of bids which were nested inside the server.
   */
  interpretResponse: function(serverResponse, serverRequest) {
    const bidResponses = [];
    const bidReq = JSON.parse(serverRequest.data);

    _each(serverResponse.body.bidResponses, function(serverBid) {
      const bidResponse = {
        requestId: serverBid.requestId,
        cpm: parseFloat(serverBid.cpm),
        width: parseInt(serverBid.width, 10),
        height: parseInt(serverBid.height, 10),
        creativeId: serverBid.creativeId,
        dealId: serverBid.dealId || null,
        currency: serverBid.currency || 'USD',
        mediaType: serverBid.mediaType || 'banner',
        netRevenue: true,
        ttl: serverBid.ttl || 10,
        // Replace the &replaceme placeholder in the returned <script> URL with
        // URL-encoded GDPR/GPP params from the bid request. If no relevant values
        // are present, &replaceme is removed entirely.
        ad: serverBid.ad.replace(
          '&replaceme',
          () => {
            const urlEncodedExtras = ['gdprApplies', 'gdprConsent', 'gppString', 'gppSid']
              .filter(key => bidReq[key] != null)
              .map(key => `${key}=${encodeURIComponent(bidReq[key])}`)
              .join('&');
            return urlEncodedExtras ? ('&' + urlEncodedExtras) : '';
          }
        ),
        meta: {}
      };

      if (serverBid.meta) {
        const meta = serverBid.meta;

        if (meta.advertiserDomains && meta.advertiserDomains.length) {
          bidResponse.meta.advertiserDomains = meta.advertiserDomains;
        }
      }

      bidResponses.push(bidResponse);
    });

    return bidResponses;
  }

};

registerBidder(spec);
