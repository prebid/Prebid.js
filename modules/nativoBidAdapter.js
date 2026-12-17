import { isEmpty, parseUrl, extractDomainFromHost, logWarn, politeTriggerPixel, replaceAuctionPrice } from '../src/utils.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, VIDEO, NATIVE } from '../src/mediaTypes.js';
import { getGlobal } from '../src/prebidGlobal.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { EVENT_TYPE_IMPRESSION, TRACKER_METHOD_IMG } from '../src/eventTrackers.js';

/**
 * @typedef {import('./nativoBidAdapter.d.ts').NativoBidParams} NativoBidParams
 */

const BIDDER_CODE = 'nativo';
const BIDDER_ALIASES = ['ntv'];
const BIDDER_ENDPOINT = 'https://exchange.postrelease.com/esi.json?ntv_epid=39';

const GVLID = 263;

const SUPPORTED_AD_TYPES = [BANNER, VIDEO, NATIVE];

const localPbjsRef = getGlobal();

const adUnitsRequested = {};
const extData = {};
const responseCache = {};

// Filtering
const adsToFilter = new Set();
const advertisersToFilter = new Set();
const campaignsToFilter = new Set();

const converter = ortbConverter({
  context: {
    // `netRevenue` and `ttl` are required properties of bid responses - provide a default for them
    netRevenue: true, // or false if your adapter should set bidResponse.netRevenue = false
    ttl: 30, // default bidResponse.ttl (when not specified in ORTB response.seatbid[].bid[].exp)
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    imp.tagid = bidRequest.adUnitCode;
    if (!imp.ext) imp.ext = {};
    if (bidRequest?.params?.placementId !== undefined) {
      imp.ext.placementId = bidRequest.params.placementId;
    }
    if (bidRequest?.params?.publisherId !== undefined) {
      imp.ext.publisherId = bidRequest.params.publisherId;
    }

    return imp;
  },
  bidResponse(buildBidResponse, bid, context) {
    const bidResponse = buildBidResponse(bid, context);
    if (bid.nurl) bidResponse.nurl = bid.nurl;
    // Creatives carry billable pixels (banner nurl, VAST impressions, native trackers): with deferBilling, hold the render until pbjs.triggerBilling
    // (core would otherwise render at once because this adapter has onBidBillable)
    bidResponse.deferRendering = true;
    // Core points vastUrl at the nurl pixel even when the VAST is inline; a player preferring vastUrl would fetch (and so fire) it
    if (bidResponse.mediaType === VIDEO && bid.adm && bidResponse.vastUrl === bid.nurl) delete bidResponse.vastUrl;
    return bidResponse;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);

    // Add Nativo-specific extensions
    if (!request.ext) request.ext = {};
    request.ext.nativo = {
      prebid: {
        version: localPbjsRef.version || '0.0.0'
      },
      duplicateRequests: adUnitsRequested,
      filtering: {
        adFilterIds: Array.from(adsToFilter),
        advertiserFilterIds: Array.from(advertisersToFilter),
        campaignFilterIds: Array.from(campaignsToFilter)
      }
    };

    return request;
  }
});

// Prebid adapter referrence doc: https://docs.prebid.org/dev-docs/bidder-adaptor.html

// Validity checks for optional parameters
const validParameter = {
  placementId: (value) => {
    const isString = typeof value === 'string';
    const isNumber = typeof value === 'number';
    return isString || isNumber;
  },
  publisherId: (value) => typeof value === 'string' || typeof value === 'number',
  url: (value) => typeof value === 'string',
};

export const spec = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  aliases: BIDDER_ALIASES,
  supportedMediaTypes: SUPPORTED_AD_TYPES,

  /**
   * Determines whether or not the given bid request is valid.
   *
   * @param {Object} bid The bid params to validate.
   * @return boolean True if this is a valid bid, and false otherwise.
   */
  isBidRequestValid: function (bid) {
    // We don't need any specific parameters to make a bid request
    if (!bid.params) return true;

    // Check if any supplied parameters are invalid
    const hasInvalidParameters = Object.keys(bid.params).some((key) => {
      const value = bid.params[key];
      const validityCheck = validParameter[key];

      // We don't have a test for this so it's not a parameter we care about
      if (!validityCheck) return false;

      // Return if the check is not passed
      return !validityCheck(value);
    });

    return !hasInvalidParameters;
  },

  /**
   * Called when the page asks Prebid.js for bids
   * Make a server request from the list of BidRequests
   *
   * @param {Array} validBidRequests - An array of bidRequest objects, one for each AdUnit that your module is involved in. This array has been processed for special features like sizeConfig, so it’s the list that you should be looping through
   * @param {Object} bidderRequest - The master bidRequest object. This object is useful because it carries a couple of bid parameters that are global to all the bids.
   * @return ServerRequest Info describing the request to the server.
   */
  buildRequests: function (validBidRequests, bidderRequest) {
    // Track duplicate ad unit requests
    validBidRequests.forEach((bidRequest) => {
      adUnitsRequested[bidRequest.adUnitCode] =
        adUnitsRequested[bidRequest.adUnitCode] !== undefined
          ? adUnitsRequested[bidRequest.adUnitCode] + 1
          : 0;
    });

    // Override site data in ortb2 if url parameter is provided
    // This ensures the ortbConverter uses the custom URL when building the request
    const urlParam = validBidRequests.length > 0 ? validBidRequests[0]?.params?.url : null;
    if (urlParam && typeof urlParam === 'string') {
      // Clone bidderRequest to avoid mutating the original
      bidderRequest = { ...bidderRequest };
      bidderRequest.ortb2 = { ...(bidderRequest.ortb2 || {}) };

      const existingSite = bidderRequest.ortb2.site || {};
      const siteData = buildSite(urlParam, existingSite);
      if (siteData) {
        bidderRequest.ortb2.site = siteData;
      }
    }

    // Generate OpenRTB request
    const openRTBData = converter.toORTB({
      bidRequests: validBidRequests,
      bidderRequest,
    });

    const serverRequest = {
      method: 'POST',
      url: BIDDER_ENDPOINT,
      data: openRTBData,
      bidderRequest: bidderRequest,
    };

    return serverRequest;
  },

  /**
   * Will be called when the browser has received the response from your server.
   * The function will parse the response and create a bidResponse object containing one or more bids.
   * The adapter should indicate no valid bids by returning an empty array.
   *
   * @param {Object} response - Data returned from the bidding server request endpoint
   * @param {Object} request - The request object used to call the server request endpoint
   * @return {Array} An array of bids which were nested inside the server.
   */
  interpretResponse: function (response, request) {
    // If the bid response was empty, return []
    if (!response || !response.body || isEmpty(response.body)) return [];

    try {
      // Normalize the response body
      const body = typeof response.body === 'string'
        ? JSON.parse(response.body)
        : response.body;

      // Cache response data temporarily for onBidWon to retrieve
      // Store by both bid.id and bid.impid to handle different converter mappings
      body.seatbid?.forEach(seatbid => {
        seatbid.bid?.forEach(bid => {
          if (bid.ext) {
            // Store by bid.id (UUID) if present
            if (bid.id) {
              responseCache[bid.id] = bid.ext;
            }
            // Store by bid.impid (maps to Prebid requestId) if present
            if (bid.impid) {
              responseCache[bid.impid] = bid.ext;
            }
          }
        });
      });

      // Use ortbConverter to parse the response
      const converted = converter.fromORTB({
        response: body,
        request: request.data
      });
      const bids = converted.bids;
      return bids;
    } catch (error) {
      // If there is an error, return []
      logWarn('[Nativo] Error parsing bid response:', error);
      return [];
    }
  },

  /**
   * All user ID sync activity should be done using the getUserSyncs callback of the BaseAdapter model.
   * Given an array of all the responses from the server, getUserSyncs is used to determine which user syncs should occur.
   * The order of syncs in the serverResponses array matters. The most important ones should come first, since publishers may limit how many are dropped on their page.
   * @param {Object} syncOptions - Which user syncs are allowed?
   * @param {Array} serverResponses - Array of server's responses
   * @param {Object} gdprConsent - GDPR consent data
   * @param {Object} uspConsent - USP consent data
   * @param {Object} gppConsent - GPP consent data
   * @return {Array} The user syncs which should be dropped.
   */
  getUserSyncs: function (
    syncOptions,
    serverResponses,
    gdprConsent,
    uspConsent,
    gppConsent
  ) {
    // Generate consent qs string
    let params = '';
    // GDPR
    if (gdprConsent) {
      params = appendQSParamString(
        params,
        'gdpr',
        gdprConsent.gdprApplies ? 1 : 0
      );
      params = appendQSParamString(
        params,
        'gdpr_consent',
        encodeURIComponent(gdprConsent.consentString || '')
      );
    }
    // CCPA
    if (uspConsent) {
      params = appendQSParamString(
        params,
        'us_privacy',
        encodeURIComponent(uspConsent.uspConsent)
      );
    }
    // GPP
    if (gppConsent?.gppString) {
      params = appendQSParamString(
        params,
        'gpp',
        encodeURIComponent(gppConsent.gppString)
      );
      if (gppConsent.applicableSections?.length > 0) {
        params = appendQSParamString(
          params,
          'gpp_sid',
          encodeURIComponent(gppConsent.applicableSections.join(','))
        );
      }
    }

    // Get sync urls from the response and inject consent params
    const types = {
      iframe: syncOptions.iframeEnabled,
      image: syncOptions.pixelEnabled,
    };
    const syncs = [];

    let body;
    serverResponses.forEach((response) => {
      // If the bid response was empty, skip
      if (!response || !response.body || isEmpty(response.body)) {
        return;
      }

      try {
        body =
          typeof response.body === 'string'
            ? JSON.parse(response.body)
            : response.body;
      } catch (err) {
        return;
      }

      // Make sure we have valid content
      if (!body || !body.seatbid || body.seatbid.length === 0) return;

      body.seatbid.forEach((seatbid) => {
        // Validate seatbid structure
        if (!seatbid || !Array.isArray(seatbid.syncUrls)) {
          return;
        }
        // Grab the syncs for each seatbid
        seatbid.syncUrls.forEach((sync) => {
          if (types[sync.type]) {
            if (sync.url.trim() !== '') {
              syncs.push({
                type: sync.type,
                url: sync.url.replace('{GDPR_params}', params),
              });
            }
          }
        });
      });
    });

    return syncs;
  },

  /**
   * Will be called when a bid from the adapter won the auction.
   * @param {Object} bid - The bid that won the auction
   */
  onBidWon: function (bid) {
    // Validate input
    if (!bid || typeof bid !== 'object') return;

    // Banner nurl is already a pixel in the ad markup (ortbConverter)
    if (bid.mediaType !== BANNER) fireTracker(bid, bid.nurl);

    // Primary key for bid lookup is requestId (mapped from ORTB impid)
    const bidKey = bid.requestId;

    if (!bidKey) {
      logWarn('[Nativo] onBidWon: bid.requestId is missing', bid);
      return;
    }

    // ALWAYS check responseCache first for fresh ext data from the latest response
    let ext = responseCache[bidKey];

    if (ext) {
      // Move to extData for this winning bid only (selective storage)
      extData[bidKey] = ext;

      // Clean up responseCache: delete by key and by reference
      delete responseCache[bidKey];

      // Also clean up the ORTB bid.id UUID we might have stored during interpretResponse
      // Since we store the same ext object by both bid.id and bid.impid, we need to find and delete both
      Object.keys(responseCache).forEach(key => {
        if (responseCache[key] === ext) {
          delete responseCache[key];
        }
      });
    } else {
      // Fall back to extData for repeat wins with no new response
      ext = extData[bidKey];
    }

    if (!ext) {
      logWarn('[Nativo] onBidWon: ext data not found for requestId:', bidKey);
      return;
    }

    appendFilterData(adsToFilter, ext.adsToFilter);
    appendFilterData(advertisersToFilter, ext.advertisersToFilter);
    appendFilterData(campaignsToFilter, ext.campaignsToFilter);
  },

  /**
   * Called when the bid is billable (on win, or at pbjs.triggerBilling when billing is deferred).
   * @param {Object} bid - The billable bid
   */
  onBidBillable: function (bid) {
    if (!bid || typeof bid !== 'object') return;
    // A burl identical to the nurl is already covered by the nurl (ad markup for banner, onBidWon otherwise)
    if (bid.burl !== bid.nurl) fireTracker(bid, bid.burl);
  },
};
registerBidder(spec);

// Utils

/**
 * Whether Prebid or the creative itself already fires this URL: core sends impression image
 * eventtrackers at billing, and native/VAST responses carry their own trackers.
 * @param {Object} bid - The bid
 * @param {String} url - Macro-resolved tracker URL
 * @returns {Boolean}
 */
function isTrackedByCore(bid, url, rawUrl = url) {
  const isImpressionImg = (t) => t?.event === EVENT_TYPE_IMPRESSION && t?.method === TRACKER_METHOD_IMG && t.url === url;
  if ((bid.eventtrackers || []).some(isImpressionImg)) return true;
  if ((bid.native?.ortb?.eventtrackers || []).some(isImpressionImg)) return true;
  if ((bid.native?.ortb?.imptrackers || []).includes(url)) return true;
  // With no inline VAST the nurl is the ad tag the player fetches
  if (bid.vastUrl && (bid.vastUrl === url || bid.vastUrl === rawUrl)) return true;
  return typeof bid.vastXml === 'string' && bid.vastXml.includes(url);
}

/**
 * Fire a win/billing notice unless Prebid or the creative already does
 * @param {Object} bid - The bid
 * @param {String} [rawUrl] - nurl or burl, which may contain ${AUCTION_PRICE}
 */
function fireTracker(bid, rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return;
  const url = replaceAuctionPrice(rawUrl, bid.originalCpm ?? bid.cpm);
  if (isTrackedByCore(bid, url, rawUrl) || isTrackedByCore(bid, rawUrl)) return;
  politeTriggerPixel(url);
}

/**
 * Append QS param to existing string
 * @param {String} str - String to append to
 * @param {String} key - Key to append
 * @param {String} value - Value to append
 * @returns {String} Updated query string
 */
function appendQSParamString(str, key, value) {
  return str + `${str.length ? '&' : ''}${key}=${value}`;
}

/**
 * Save any filter data from winning bid requests for subsequent requests
 * @param {Array} filter - The filter data bucket currently stored
 * @param {Array} filterData - The filter data to add
 */
function appendFilterData(filter, filterData) {
  if (filterData && Array.isArray(filterData) && filterData.length) {
    filterData.forEach((ad) => filter.add(ad));
  }
}

/**
 * Build site object from URL parameter
 * Preserves existing site data while overriding URL-related fields
 * @param {string} urlParam - URL from params.url
 * @param {Object} existingSite - Existing site object from ortb2/FPD
 * @returns {Object|null} Updated site object or null on error
 */
function buildSite(urlParam, existingSite = {}) {
  try {
    const parsedUrl = parseUrl(urlParam);
    const rootDomain = extractDomainFromHost(parsedUrl.hostname);

    // Start with existing site data to preserve FPD
    const site = { ...existingSite };

    // Override URL-related fields
    site.page = urlParam;  // Full URL with path
    site.domain = rootDomain || parsedUrl.hostname;  // Root domain

    // Preserve existing publisher object, only override domain
    site.publisher = { ...(site.publisher || {}) };
    site.publisher.domain = site.domain;

    // DO NOT override site.ref - preserve referrer from FPD

    return site;
  } catch (err) {
    logWarn('[Nativo] Failed to parse params.url:', urlParam, err);
    return null;
  }
}
