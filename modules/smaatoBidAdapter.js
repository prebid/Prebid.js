import { deepAccess, deepSetValue, isEmpty, isNumber, logError, logInfo } from '../src/utils.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { config } from '../src/config.js';
import { getFrameLocationPart } from '../libraries/urlUtils/urlUtils.js';
import { parseDomain } from '../src/refererDetection.js';
import { BANNER, NATIVE, VIDEO } from '../src/mediaTypes.js';
import { NATIVE_IMAGE_TYPES } from '../src/constants.js';
import { getAdUnitSizes } from '../libraries/sizeUtils/sizeUtils.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { getDNT } from '../libraries/dnt/index.js';
import { ORTB_MTYPES } from '../libraries/ortbConverter/processors/mediaType.js';
import { convertCurrency } from '../libraries/currencyUtils/currency.js';

/**
 * @typedef {import('../src/adapters/bidderFactory.js').BidRequest} BidRequest
 * @typedef {import('../src/adapters/bidderFactory.js').Bid} Bid
 * @typedef {import('../src/adapters/bidderFactory.js').ServerResponse} ServerResponse
 * @typedef {import('../src/adapters/bidderFactory.js').SyncOptions} SyncOptions
 * @typedef {import('../src/adapters/bidderFactory.js').UserSync} UserSync
 * @typedef {import('./smaatoBidAdapter.d.ts').SmaatoBidderParams} SmaatoBidderParams
 * @typedef {BidRequest & {params: SmaatoBidderParams}} SmaatoBidRequest
 */

const BIDDER_CODE = 'smaato';
const SMAATO_ENDPOINT = 'https://prebid.ad.smaato.net/oapi/prebid';
const SMAATO_CLIENT = 'prebid_js_$prebid.version$_3.4';
const TTL = 300;
const CURRENCY = 'USD';
const SUPPORTED_MEDIA_TYPES = [BANNER, VIDEO, NATIVE];
const IMAGE_SYNC_URL = 'https://s.ad.smaato.net/c/?adExInit=p';
const IFRAME_SYNC_URL = 'https://s.ad.smaato.net/i/?adExInit=p';

export const spec = {
  code: BIDDER_CODE,
  supportedMediaTypes: SUPPORTED_MEDIA_TYPES,
  gvlid: 82,

  /**
   * Determines whether the given bid request is valid.
   *
   * @param {SmaatoBidRequest} bid The bid params to validate.
   * @return boolean True if this is a valid bid, and false otherwise.
   */
  isBidRequestValid: (bid) => {
    if (bid.params == null || typeof bid.params !== 'object') {
      logError('[SMAATO] Missing params object');
      return false;
    }

    if (typeof bid.params.publisherId !== 'string') {
      logError('[SMAATO] Missing mandatory publisherId param');
      return false;
    }

    if (typeof bid.params.adspaceId !== 'string') {
      logError('[SMAATO] Missing mandatory adspaceId param');
      return false;
    }

    if (bid.params.adbreakId) {
      logError('[SMAATO] The adbreakId param is not supported');
      return false;
    }

    logInfo('[SMAATO] Verification done, all good');
    return true;
  },

  buildRequests: (bidRequests, bidderRequest) => {
    logInfo('[SMAATO] Client version:', SMAATO_CLIENT);

    const requests = [];
    bidRequests.forEach(bid => {
      // separate requests per mediaType
      SUPPORTED_MEDIA_TYPES.forEach(mediaType => {
        if ((bid.mediaTypes && bid.mediaTypes[mediaType]) || (mediaType === NATIVE && bid.nativeOrtbRequest)) {
          const data = converter.toORTB({ bidderRequest, bidRequests: [bid], context: { mediaType } });
          requests.push({
            method: 'POST',
            url: bid.params.endpoint || SMAATO_ENDPOINT,
            data: JSON.stringify(data),
            options: {
              withCredentials: true,
              crossOrigin: true
            },
            bidderRequest
          });
        }
      });
    });

    return requests;
  },
  /**
   * Unpack the response from the server into a list of bids.
   *
   * @param {ServerResponse} serverResponse A successful response from the server.
   * @param {BidRequest} bidRequest
   * @return {Bid[]} An array of bids which were nested inside the server.
   */
  interpretResponse: (serverResponse, bidRequest) => {
    // response is empty (HTTP 204)
    if (isEmpty(serverResponse.body)) {
      logInfo('[SMAATO] Empty response body HTTP 204, no bids');
      return []; // no bids
    }

    const serverResponseHeaders = serverResponse.headers;

    const smtExpires = serverResponseHeaders.get('X-SMT-Expires');
    logInfo('[SMAATO] Expires:', smtExpires);
    const ttlInSec = smtExpires ? Math.floor((smtExpires - Date.now()) / 1000) : 300;

    const response = serverResponse.body;
    logInfo('[SMAATO] OpenRTB Response:', response);

    const bids = [];
    (response.seatbid || []).forEach(seatbid => {
      (seatbid.bid || []).forEach(bid => {
        const resultingBid = {
          requestId: bid.impid,
          cpm: bid.price || 0,
          width: bid.w,
          height: bid.h,
          ttl: ttlInSec,
          creativeId: bid.crid,
          dealId: bid.dealid || null,
          netRevenue: deepAccess(bid, 'ext.net', true),
          currency: CURRENCY,
          meta: {
            advertiserDomains: bid.adomain,
            networkName: bid.bidderName,
            agencyId: seatbid.seat,
            ...(bid.ext?.dsa && { dsa: bid.ext.dsa })
          }
        };

        switch (ORTB_MTYPES[bid.mtype]) {
          case BANNER:
            resultingBid.ad = createBannerAd(bid);
            resultingBid.mediaType = BANNER;
            bids.push(resultingBid);
            break;
          case VIDEO:
            resultingBid.vastXml = bid.adm;
            resultingBid.mediaType = VIDEO;
            bids.push(resultingBid);
            break;
          case NATIVE:
            resultingBid.native = createNativeAd(bid.adm);
            resultingBid.mediaType = NATIVE;
            bids.push(resultingBid);
            break;
          default:
            logInfo('[SMAATO] Invalid mtype:', bid.mtype);
        }
        resultingBid.meta.mediaType = resultingBid.mediaType;
      });
    });

    logInfo('[SMAATO] Prebid bids:', bids);
    return bids;
  },

  /**
   * Register the user sync pixels which should be dropped after the auction.
   *
   * @param {SyncOptions} syncOptions Which user syncs are allowed?
   * @param {ServerResponse[]} serverResponses List of server's responses.
   * @return {UserSync[]} The user syncs which should be dropped.
   */
  getUserSyncs: (syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent, coppa) => {
    if (syncOptions) {
      let consentParams = '';
      if (gdprConsent && gdprConsent.consentString) {
        if (typeof gdprConsent.gdprApplies === 'boolean') {
          consentParams = `&gdpr=${Number(gdprConsent.gdprApplies)}&gdpr_consent=${gdprConsent.consentString}`;
        } else {
          consentParams = `&gdpr_consent=${gdprConsent.consentString}`;
        }
      }
      if (uspConsent) {
        consentParams += `&us_privacy=${encodeURIComponent(uspConsent)}`;
      }
      if (gppConsent?.gppString) {
        consentParams += `&gpp=${encodeURIComponent(gppConsent.gppString)}`;
        consentParams += `&gpp_sid=${encodeURIComponent((gppConsent.applicableSections || []).join(','))}`;
      }
      if (coppa) {
        consentParams += '&coppa=1';
      }

      if (syncOptions.iframeEnabled) {
        let maxUrlsParam = '';
        if (config.getConfig('userSync') && config.getConfig('userSync').syncsPerBidder) {
          maxUrlsParam = `&maxUrls=${config.getConfig('userSync').syncsPerBidder}`;
        }

        return [{
          type: 'iframe',
          url: IFRAME_SYNC_URL + consentParams + maxUrlsParam
        }];
      } else if (syncOptions.pixelEnabled) {
        return [{
          type: 'image',
          url: IMAGE_SYNC_URL + consentParams
        }];
      }
    }

    return [];
  }
};
registerBidder(spec);

const converter = ortbConverter({
  context: {
    netRevenue: true,
    ttl: TTL,
    currency: CURRENCY
  },
  request(buildRequest, imps, bidderRequest, context) {
    function isGdprApplicable() {
      return bidderRequest.gdprConsent && bidderRequest.gdprConsent.gdprApplies;
    }

    function setPublisherId(node) {
      deepSetValue(node, 'publisher.id', bidRequest.params.publisherId);
    }

    const request = buildRequest(imps, bidderRequest, context);
    const bidRequest = context.bidRequests[0];

    request.at = 1;

    if (request.user) {
      if (isGdprApplicable()) {
        deepSetValue(request.user, 'ext.consent', bidderRequest.gdprConsent.consentString);
      }
    } else {
      const eids = deepAccess(bidRequest, 'userIdAsEids');
      request.user = {
        ext: {
          consent: isGdprApplicable() ? bidderRequest.gdprConsent.consentString : null,
          eids: (eids && eids.length) ? eids : null
        }
      };
    }

    const frameHostname = getFrameLocationPart(bidderRequest.refererInfo, 'hostname');
    if (request.site) {
      request.site.id = frameHostname;
      setPublisherId(request.site);
    } else if (request.dooh) {
      request.dooh.id = frameHostname;
      setPublisherId(request.dooh);
    } else {
      request.site = {
        id: frameHostname,
        domain: bidderRequest.refererInfo.domain || parseDomain(bidderRequest.refererInfo?.topmostLocation, { noPort: true }),
        page: bidderRequest.refererInfo.page || bidderRequest.refererInfo.topmostLocation,
        ref: bidderRequest.refererInfo.ref,
        content: null
      };
      setPublisherId(request.site);
    }

    if (request.regs) {
      if (isGdprApplicable()) {
        deepSetValue(request.regs, 'ext.gdpr', bidderRequest.gdprConsent.gdprApplies ? 1 : 0);
      }
      if (bidderRequest.uspConsent !== undefined) {
        deepSetValue(request.regs, 'ext.us_privacy', bidderRequest.uspConsent);
      }
      if (request.regs?.gpp) {
        deepSetValue(request.regs, 'ext.gpp', request.regs.gpp);
        deepSetValue(request.regs, 'ext.gpp_sid', request.regs.gpp_sid);
      }
    } else {
      request.regs = {
        coppa: bidderRequest.ortb2?.regs?.coppa === 1 ? 1 : 0,
        ext: {
          gdpr: isGdprApplicable() ? bidderRequest.gdprConsent.gdprApplies ? 1 : 0 : null,
          us_privacy: bidderRequest.uspConsent
        }
      };
    }

    if (!request.device) {
      request.device = {
        language: (navigator && navigator.language) ? navigator.language.split('-')[0] : '',
        ua: navigator.userAgent,
        dnt: getDNT() ? 1 : 0,
        h: screen.height,
        w: screen.width
      };
    }
    if (bidRequest.params.app) {
      if (!deepAccess(request.device, 'geo')) {
        const geo = deepAccess(bidRequest, 'params.app.geo');
        deepSetValue(request.device, 'geo', geo);
      }
      if (!deepAccess(request.device, 'ifa')) {
        const ifa = deepAccess(bidRequest, 'params.app.ifa');
        deepSetValue(request.device, 'ifa', ifa);
      }
    }

    deepSetValue(request, 'source.ext.schain', bidRequest?.ortb2?.source?.ext?.schain);
    request.ext = {
      client: SMAATO_CLIENT
    };
    return request;
  },

  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    deepSetValue(imp, 'tagid', bidRequest.params.adspaceId);
    if (imp.bidfloorcur && imp.bidfloorcur !== CURRENCY) {
      try {
        imp.bidfloor = convertCurrency(imp.bidfloor, imp.bidfloorcur, CURRENCY, false);
        imp.bidfloorcur = CURRENCY;
      } catch (e) {
        delete imp.bidfloor;
        delete imp.bidfloorcur;
      }
    }
    return imp;
  },

  overrides: {
    imp: {
      banner(orig, imp, bidRequest, context) {
        const mediaType = context.mediaType;
        if (mediaType === BANNER) {
          setBidFloor(imp, bidRequest, BANNER, getAdUnitSizes(bidRequest));
        }

        orig(imp, bidRequest, context);
      },

      video(orig, imp, bidRequest, context) {
        const mediaType = context.mediaType;
        if (mediaType === VIDEO) {
          const videoParams = bidRequest.mediaTypes[VIDEO];
          setBidFloor(imp, bidRequest, VIDEO, videoParams.playerSize);
          deepSetValue(imp, 'video.ext', {
            rewarded: videoParams.ext && videoParams.ext.rewarded ? videoParams.ext.rewarded : 0
          });
        }

        orig(imp, bidRequest, context);
      },

      native(orig, imp, bidRequest, context) {
        const mediaType = context.mediaType;
        if (mediaType === NATIVE) {
          setBidFloor(imp, bidRequest, NATIVE, getNativeMainImageSize(bidRequest.nativeOrtbRequest));
        }

        orig(imp, bidRequest, context);
      }
    },
  }
});

const createBannerAd = (bid) => {
  let clickEvent = '';
  if (bid.ext && bid.ext.curls) {
    let clicks = '';
    bid.ext.curls.forEach(src => {
      clicks += `fetch(decodeURIComponent('${encodeURIComponent(src).replace(/'/g, '%27')}'), {cache: 'no-cache'});`;
    });
    clickEvent = `onclick="${clicks}"`;
  }

  return `<div style="cursor:pointer" ${clickEvent}>${bid.adm}</div>`;
};

const createNativeAd = (adm) => {
  const nativeResponse = JSON.parse(adm).native;
  return {
    ortb: nativeResponse
  };
};

function getNativeMainImageSize(nativeRequest) {
  const mainImage = ((nativeRequest.assets) || []).find(asset => asset.hasOwnProperty('img') && asset.img.type === NATIVE_IMAGE_TYPES.MAIN);
  if (mainImage) {
    if (isNumber(mainImage.img.w) && isNumber(mainImage.img.h)) {
      return [[mainImage.img.w, mainImage.img.h]];
    }
    if (isNumber(mainImage.img.wmin) && isNumber(mainImage.img.hmin)) {
      return [[mainImage.img.wmin, mainImage.img.hmin]];
    }
  }
  return [];
}

function setBidFloor(imp, bidRequest, mediaType, sizes) {
  const floor = getBidFloor(bidRequest, mediaType, sizes);
  if (floor !== undefined) {
    imp.bidfloor = floor;
    imp.bidfloorcur = CURRENCY;
  }
}

function getBidFloor(bidRequest, mediaType, sizes) {
  if (typeof bidRequest.getFloor === 'function') {
    const size = sizes.length === 1 ? sizes[0] : '*';
    const floor = bidRequest.getFloor({ currency: CURRENCY, mediaType: mediaType, size: size });
    if (floor && !isNaN(floor.floor) && (floor.currency === CURRENCY)) {
      return floor.floor;
    }
  }
}
