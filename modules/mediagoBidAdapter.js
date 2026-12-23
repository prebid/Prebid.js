/**
 * gulp serve --modules=mediagoBidAdapter,pubCommonId --nolint   --notest
 */

import * as utils from '../src/utils.js';
import { qualifiedPoliteTriggerPixel } from '../src/pixels.js';
import { getStorageManager } from '../src/storageManager.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, NATIVE } from '../src/mediaTypes.js';
import { getPageTitle, getPageDescription, getPageKeywords, getConnectionDownLink, getReferrer } from '../libraries/fpdUtils/pageInfo.js';
import { activityParams } from '../src/activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from '../src/activities/modules.js';
import { getDevice } from '../libraries/fpdUtils/deviceInfo.js';
import { getBidFloor } from '../libraries/currencyUtils/floor.js';
import { transformSizesOrtb, normalAdSize } from '../libraries/sizeUtils/tranformSize.js';
import { getHLen } from '../libraries/navigatorData/navigatorData.js';
import { getOsInfo } from '../libraries/nexverseUtils/index.js';
import { cookieSync } from '../libraries/cookieSync/cookieSync.js';
import { detectDeviceType } from '../libraries/userAgentUtils/detailed.js';

/**
 * @typedef {import('../src/adapters/bidderFactory.js').BidRequest} BidRequest
 * @typedef {import('../src/adapters/bidderFactory.js').Bid} Bid
 * @typedef {import('../src/adapters/bidderFactory.js').AdapterRequest} AdapterRequest
 * @typedef {import('../src/adapters/bidderFactory.js').ServerResponse} ServerResponse
 * @typedef {import('../src/adapters/bidderFactory.js').mediaType} mediaType
 */

const BIDDER_CODE = 'mediago';
const TIME_TO_LIVE = 500;
const GVLID = 1020;

const BIDDER_ENDPOINTS = {
  mediago: {
    bidUrl: 'https://gbid.mediago.io/api/bid?tn=',
    cookieOrigin: 'https://cdn.mediago.io',
    cookieSyncUrl: 'https://cdn.mediago.io/js/cookieSync.html',
  },
  mgtechnology: {
    bidUrl: 'https://gbid.mediagotechnology.com/api/bid?tn=',
    cookieOrigin: 'https://static.mediagotechnology.com',
    cookieSyncUrl: 'https://static.mediagotechnology.com/js/mediagotechnology/cookieSync.html',
  },
};

function getEndpointConfig(bidderCode) {
  return BIDDER_ENDPOINTS[bidderCode] || BIDDER_ENDPOINTS[BIDDER_CODE];
}

export const THIRD_PARTY_COOKIE_ORIGIN = BIDDER_ENDPOINTS[BIDDER_CODE].cookieOrigin;

export const storage = getStorageManager({ bidderCode: BIDDER_CODE });

export const COOKIE_KEY_MGUID = '__mguid_';
const COOKIE_KEY_PMGUID = '__pmguid_';
const COOKIE_RETENTION_TIME = 365 * 24 * 60 * 60 * 1000; // 1 year
let reqTimes = 0;

/**
 * Get or generate pmg uid
 *
 * @return {string}
 */
export const getPmgUID = () => {
  if (!storage.cookiesAreEnabled()) return;

  let pmgUid = storage.getCookie(COOKIE_KEY_PMGUID);
  if (!pmgUid) {
    pmgUid = utils.generateUUID();
    try {
      storage.setCookie(COOKIE_KEY_PMGUID, pmgUid, getCurrentTimeToUTCString());
    } catch (e) {}
  }
  return pmgUid;
};

/* ----- pmguid:end ------ */

/**
 * Extract uid from eids array by source
 *
 * @param  {Array}  eids   userIdAsEids array
 * @param  {string} source eid source domain
 * @return {string|undefined}
 */
function getEidUid(eids, source) {
  if (!Array.isArray(eids)) return;
  const eid = eids.find(e => e && e.source === source);
  return eid && eid.uids && eid.uids[0] && eid.uids[0].id;
}

/**
 * Get a nested property value from object, return empty string if not found
 *
 * @param  {Object}    obj  object
 * @param  {...string} keys key path
 * @return {any}
 */
function getProperty(obj, ...keys) {
  let o = obj;

  for (const key of keys) {
    // console.log(key, o);
    if (o && o[key]) {
      o = o[key];
    } else {
      return '';
    }
  }
  return o;
}

/**
 * Retrieve device OS, priority order: ortb2.device.os > ortb2.device.sua.platform.brand > UA parsing
 * @param {Object} [ortb2Device]
 * @returns {string}
 */
function getDeviceOs(ortb2Device) {
  return (
    ortb2Device?.os ||
    ortb2Device?.sua?.platform?.brand ||
    getOsInfo().os ||
    ''
  );
}

/**
 * Get bid floor
 * @param {*} bid
 * @param {*} mediaType
 * @param {*} sizes
 * @returns
 */
// function getBidFloor(bid, mediaType, sizes) {
//   var floor;
//   var size = sizes.length === 1 ? sizes[0] : '*';
//   if (typeof bid.getFloor === 'function') {
//     const floorInfo = bid.getFloor({ currency: 'USD', mediaType, size });
//     if (
//       typeof floorInfo === 'object' &&
//       floorInfo.currency === 'USD' &&
//       !isNaN(parseFloat(floorInfo.floor))
//     ) {
//       floor = parseFloat(floorInfo.floor);
//     }
//   }
//   return floor;
// }

// Supported ad sizes
const mediagoAdSize = normalAdSize;

/**
 * Get ad slot config
 * @param {Array}  validBidRequests an an array of bids
 * @param {Object} bidderRequest  The master bidRequest object
 * @return {Object}
 */
function getItems(validBidRequests, bidderRequest) {
  let items;
  items = validBidRequests.map((req, i) => {
    let ret;
    const mediaTypes = req.mediaTypes || { banner: { sizes: req.sizes } };

    const bidFloor = getBidFloor(req);
    const gpid =
      utils.deepAccess(req, 'ortb2Imp.ext.gpid') ||
      utils.deepAccess(req, 'params.placementId', '');

    const gdprConsent = {};
    if (bidderRequest && bidderRequest.gdprConsent) {
      gdprConsent.consent = bidderRequest.gdprConsent.consentString;
      if (typeof bidderRequest.gdprConsent.gdprApplies === 'boolean') {
        gdprConsent.gdpr = Number(bidderRequest.gdprConsent.gdprApplies);
      }
    }

    const id = getProperty(req, 'bidId') || ('' + (i + 1) + Math.random().toString(36).substring(2, 15));
    const ext = {
      adUnitCode: req.adUnitCode,
      referrer: getReferrer(req, bidderRequest),
      ortb2Imp: utils.deepAccess(req, 'ortb2Imp'),
      gpid: gpid + '',
      adslot: utils.deepAccess(req, 'ortb2Imp.ext.data.adserver.adslot', '', ''),
      publisher: req.params.publisher || '',
      transactionId: utils.deepAccess(req, 'ortb2Imp.ext.tid') || req.transactionId || '',
      ...gdprConsent
    };

    if (mediaTypes.banner) {
      const rawSizes = utils.deepAccess(req, 'mediaTypes.banner.sizes') || getProperty(req, 'sizes');
      let sizes = transformSizesOrtb(rawSizes);
      let matchSize;

      for (let size of sizes) {
        matchSize = mediagoAdSize.find(item => size.w === item.w && size.h === item.h);
        if (matchSize) {
          break;
        }
      }
      if (!matchSize) {
        matchSize = sizes[0] ? { h: sizes[0].h || 0, w: sizes[0].w || 0 } : { h: 0, w: 0 };
      }

      ret = {
        id: id,
        bidfloor: bidFloor,
        banner: {
          h: matchSize.h,
          w: matchSize.w,
          pos: 1,
          format: sizes
        },
        ext: ext,
        tagid: req.params && req.params.tagid
      };
    } else if (mediaTypes.native) {
      const nativeOrtbRequest = req.nativeOrtbRequest;
      if (nativeOrtbRequest) {
        ret = {
          id: id,
          bidfloor: bidFloor,
          native: {
            request: JSON.stringify(nativeOrtbRequest),
            ver: '1.2'
          },
          ext: ext,
          tagid: req.params && req.params.tagid
        };
      }
    }

    return ret;
  }).filter(Boolean);
  return items;
}

/**
 * get current time to UTC string
 * @returns utc string
 */
export function getCurrentTimeToUTCString() {
  const date = new Date();
  date.setTime(date.getTime() + COOKIE_RETENTION_TIME);
  return date.toUTCString();
}

/**
 * Get RTB request params
 *
 * @param {Array}  validBidRequests an an array of bids
 * @param {Object} bidderRequest  The master bidRequest object
 * @return {Object}
 */
function getParam(validBidRequests, bidderRequest) {
  const bidsUserIdAsEids = validBidRequests[0].userIdAsEids;
  const ortb2Eids = utils.deepAccess(bidderRequest, 'ortb2.user.ext.eids');
  const reqEids = bidderRequest && bidderRequest.userIdAsEids;
  const eids = [bidsUserIdAsEids, ortb2Eids, reqEids].find(arr => Array.isArray(arr) && arr.length) || bidsUserIdAsEids;

  const pubcid = utils.deepAccess(validBidRequests[0], 'crumbs.pubcid') ||
    getEidUid(eids, 'pubcid.org') ||
    getEidUid(eids, 'sharedid.org');
  const content = utils.deepAccess(bidderRequest, 'ortb2.site.content');
  const cat = utils.deepAccess(bidderRequest, 'ortb2.site.cat');
  reqTimes += 1;

  const isMobile = getDevice() ? 1 : 0;
  // input test status by Publisher. more frequently for test true req
  const isTest = validBidRequests[0].params.test || 0;
  const bidderRequestId = getProperty(bidderRequest, 'bidderRequestId');
  const items = getItems(validBidRequests, bidderRequest);

  const domain = utils.deepAccess(bidderRequest, 'refererInfo.domain') || document.domain;
  const location = utils.deepAccess(bidderRequest, 'refererInfo.location');
  const page = utils.deepAccess(bidderRequest, 'refererInfo.page');
  const referer = utils.deepAccess(bidderRequest, 'refererInfo.ref');

  const timeout = bidderRequest.timeout || 2000;
  const firstPartyData = bidderRequest.ortb2;
  const pageDetailParams = activityParams(MODULE_TYPE_BIDDER, bidderRequest?.bidderCode || BIDDER_CODE);
  const title = getPageTitle(pageDetailParams);
  const desc = getPageDescription(pageDetailParams);
  const keywords = getPageKeywords(pageDetailParams);

  if (items && items.length) {
    const pmguid = getPmgUID();
    const ortb2Device = utils.deepAccess(bidderRequest, 'ortb2.device') || {};
    const device = {
      ...ortb2Device,
      connectiontype: ortb2Device.connectiontype ?? 0,
      js: ortb2Device.js ?? 1,
      os: getDeviceOs(ortb2Device),
      ...(ortb2Device.devicetype != null ? {} : { devicetype: detectDeviceType() }),
    };

    const gdprConsent = bidderRequest && bidderRequest.gdprConsent;
    const regs = utils.deepAccess(bidderRequest, 'ortb2.regs') ? utils.deepClone(bidderRequest.ortb2.regs) : {};
    if (typeof gdprConsent?.gdprApplies === 'boolean') {
      const gdprApplies = Number(gdprConsent.gdprApplies);
      regs.gdpr = regs.gdpr ?? gdprApplies;
      utils.deepSetValue(regs, 'ext.gdpr', utils.deepAccess(regs, 'ext.gdpr') ?? gdprApplies);
    }

    const userExt = {};
    const consentString =
      (gdprConsent && gdprConsent.consentString) ||
      utils.deepAccess(bidderRequest, 'ortb2.user.consent') ||
      utils.deepAccess(bidderRequest, 'ortb2.user.ext.consent');
    if (consentString) {
      userExt.consent = consentString;
    }
    if (Array.isArray(eids) && eids.length) {
      userExt.eids = eids;
    }

    const c = {
      id: 'mgprebidjs_' + bidderRequestId,
      test: +isTest,
      at: 1,
      cur: ['USD'],
      device,
      ext: {
        pbjsversion: '$prebid.version$',
        eids,
        bidsUserIdAsEids,
        firstPartyData,
        content,
        cat,
        reqTimes,
        pmguid: pmguid,
        page: {
          title: title ? title.slice(0, 100) : undefined,
          desc: desc ? desc.slice(0, 300) : undefined,
          keywords: keywords ? keywords.slice(0, 100) : undefined,
          hLen: getHLen(),
        },
        device: {
          nbw: getConnectionDownLink(),
        },
      },
      user: {
        buyeruid: storage.getCookie(COOKIE_KEY_MGUID) || undefined,
        id: pubcid,
        ...(consentString ? { consent: consentString } : {}),
        ...(Object.keys(userExt).length ? { ext: userExt } : {}),
      },
      eids,
      ...(Object.keys(regs).length ? { regs } : {}),
      site: {
        name: domain,
        domain: domain,
        page: page || location,
        ref: referer,
        mobile: isMobile,
        cat: Array.isArray(cat) ? cat : [],
        publisher: {
          id: validBidRequests[0].params.publisher
        }
      },
      imp: items,
      tmax: timeout
    };
    return c;
  } else {
    return null;
  }
}

export const spec = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  aliases: [{ code: 'mgtechnology', gvlid: 1575, skipPbsAliasing: true }],
  supportedMediaTypes: [BANNER, NATIVE],

  /**
   * Determines whether or not the given bid request is valid.
   *
   * @param {BidRequest} bid The bid params to validate.
   * @return boolean True if this is a valid bid, and false otherwise.
   */
  isBidRequestValid: function (bid) {
    return !!bid?.params?.token;
  },

  /**
   * Make a server request from the list of BidRequests.
   *
   * @param {Array}  validBidRequests an an array of bids
   * @param {Object} bidderRequest  The master bidRequest object
   * @return {AdapterRequest|AdapterRequest[]} Requests grouped by token and publisher, or an empty array.
   */
  buildRequests: function (validBidRequests, bidderRequest) {
    const endpointConfig = getEndpointConfig(bidderRequest.bidderCode);
    const groups = new Map();
    validBidRequests.forEach(req => {
      const token = req?.params?.token;
      const mediaTypes = req?.mediaTypes;
      if (!token || !(mediaTypes?.banner || (mediaTypes?.native && req.nativeOrtbRequest) || (!mediaTypes && req.sizes?.length))) return;
      const key = JSON.stringify([String(token), req.params.publisher || '']);
      if (!groups.has(key)) groups.set(key, { token, bids: [] });
      groups.get(key).bids.push(req);
    });

    const requests = Array.from(groups.values()).map(({ token, bids }) => {
      const payload = getParam(bids, bidderRequest);
      const mediaTypeMap = {};
      bids.forEach((req, index) => {
        const impId = payload.imp[index].id;
        mediaTypeMap[impId] = req.mediaTypes?.banner || !req.mediaTypes ? BANNER : NATIVE;
      });
      return {
        method: 'POST',
        url: endpointConfig.bidUrl + token,
        data: JSON.stringify(payload),
        _mediaTypeMap: mediaTypeMap,
      };
    });
    return requests.length === 1 ? requests[0] : requests;
  },

  /**
   * Unpack the response from the server into a list of bids.
   * @param {ServerResponse} serverResponse A successful response from the server.
   * @return {Bid[]} An array of bids which were nested inside the server.
   */
  interpretResponse: function (serverResponse, bidRequest) {
    const seatbids = serverResponse?.body?.seatbid;
    const bids = Array.isArray(seatbids)
      ? seatbids.flatMap(seat => Array.isArray(seat?.bid) ? seat.bid : [])
      : [];
    const cur = getProperty(serverResponse, 'body', 'cur');
    const mediaTypeMap = (bidRequest && bidRequest._mediaTypeMap) || {};

    const bidResponses = [];
    for (const bid of bids) {
      const impid = getProperty(bid, 'impid');
      if (impid) {
        const mediaType = mediaTypeMap[impid] || BANNER;
        const bidResponse = {
          requestId: impid,
          cpm: getProperty(bid, 'price'),
          creativeId: getProperty(bid, 'crid'),
          dealId: bid.dealid ?? '',
          currency: cur,
          netRevenue: true,
          ttl: TIME_TO_LIVE,
          nurl: getProperty(bid, 'nurl'),
          meta: {
            advertiserDomains: getProperty(bid, 'adomain') || []
          }
        };

        if (mediaType === NATIVE) {
          bidResponse.mediaType = NATIVE;
          try {
            const admObj = JSON.parse(bid.adm);
            const nativeObj = admObj.native || admObj;
            bidResponse.native = { ortb: nativeObj };
          } catch (e) {
            continue;
          }
          bidResponse.width = 1;
          bidResponse.height = 1;
        } else {
          bidResponse.mediaType = BANNER;
          bidResponse.ad = getProperty(bid, 'adm');
          bidResponse.width = getProperty(bid, 'w');
          bidResponse.height = getProperty(bid, 'h');
        }

        bidResponses.push(bidResponse);
      }
    }

    return bidResponses;
  },

  getUserSyncs: function (syncOptions, serverResponse, gdprConsent, uspConsent, gppConsent) {
    const bidderCode = this.code || BIDDER_CODE;
    const endpointConfig = getEndpointConfig(bidderCode);
    return cookieSync(syncOptions, gdprConsent, uspConsent, bidderCode, endpointConfig.cookieOrigin, endpointConfig.cookieSyncUrl, getCurrentTimeToUTCString());
  },

  /**
   * Register bidder specific code, which will execute if a bid from this bidder won the auction
   * @param {Object} bid The bid that won the auction
   */
  onBidWon: function (bid) {
    if (bid['nurl']) {
      qualifiedPoliteTriggerPixel(MODULE_TYPE_BIDDER, bid.bidder)(bid['nurl']);
    }
  }
};
registerBidder(spec);
