import { registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, VIDEO } from '../src/mediaTypes.js';
import { deepAccess, isFn, isStr, isNumber, isArray, isEmpty, isPlainObject, generateUUID, logInfo, logWarn } from '../src/utils.js';
import { config } from '../src/config.js';
import { Renderer } from '../src/Renderer.js';
import { hasPurpose1Consent } from '../src/utils/gdpr.js';

/**
 * @typedef {import('./yahooAdsBidAdapter.d.ts').YahooAdsBidParams} YahooAdsBidParams
 */

const INTEGRATION_METHOD = 'prebid.js';
const BIDDER_CODE = 'yahooAds';
const GVLID = 25;
const BIDDER_ALIASES = [
  { code: 'yahoossp', gvlid: GVLID },
  { code: 'yahooAdvertising', gvlid: GVLID }
];
const ADAPTER_VERSION = '2.2.0';
const PREBID_VERSION = '$prebid.version$';
const DEFAULT_BID_TTL = 300;
const TEST_MODE_DCN = '8a969516017a7a396ec539d97f540011';
const TEST_MODE_PUBID_DCN = '1234567';
const TEST_MODE_BANNER_POS = '8a969978017a7aaabab4ab0bc01a0009';
const TEST_MODE_VIDEO_POS = '8a96958a017a7a57ac375d50c0c700cc';
const DEFAULT_RENDERER_TIMEOUT = 700;
const DEFAULT_CURRENCY = 'USD';
const SSP_ENDPOINT_DCN_POS = 'https://c2shb.pubgw.yahoo.com/bidRequest';
const SSP_ENDPOINT_PUBID = 'https://c2shb.pubgw.yahoo.com/admax/bid/partners/PBJS';
const SUPPORTED_USER_ID_SOURCES = [
  'admixer.net',
  'adserver.org',
  'adtelligent.com',
  'amxdt.net',
  'audigent.com',
  'britepool.com',
  'criteo.com',
  'crwdcntrl.net',
  'deepintent.com',
  'epsilon.com',
  'hcn.health',
  'id5-sync.com',
  'idx.lat',
  'intentiq.com',
  'intimatemerger.com',
  'liveintent.com',
  'liveramp.com',
  'mediawallahscript.com',
  'merkleinc.com',
  'netid.de',
  'neustar.biz',
  'nextroll.com',
  'novatiq.com',
  'pubcid.org',
  'quantcast.com',
  'tapad.com',
  'uidapi.com',
  'yahoo.com',
  'zeotap.com'
];

/* Utility functions */

function getConfigValue(bid, key) {
  const bidderCode = bid.bidder || bid.bidderCode;
  return config.getConfig(`${bidderCode}.${key}`);
}

function getSize(size) {
  return {
    w: parseInt(size[0]),
    h: parseInt(size[1])
  };
}

function transformSizes(sizes) {
  if (isArray(sizes) && sizes.length === 2 && !isArray(sizes[0])) {
    return [getSize(sizes)];
  }
  return sizes.map(getSize);
}

function extractUserSyncUrls(syncOptions, pixels) {
  // [^<]*? (rather than [\s\S]*?) keeps the gap between the tag name and its src
  // attribute inside a single element, so src binds to the tag that owns it even when
  // tags are adjacent (e.g. `</iframe><img src=...>`). Group 1 = tag, group 3 = url.
  const itemsRegExp = /(img|iframe)[^<]*?src\s*=\s*("|')(.*?)\2/gi;
  const userSyncObjects = [];

  if (pixels) {
    const matchedItems = pixels.match(itemsRegExp);
    if (matchedItems) {
      matchedItems.forEach(item => {
        itemsRegExp.lastIndex = 0;
        const match = itemsRegExp.exec(item);
        const tagName = match && match[1];
        const url = match && match[3];

        if (tagName && url) {
          const tagType = tagName.toLowerCase() === 'img' ? 'image' : 'iframe';
          if ((!syncOptions.iframeEnabled && tagType === 'iframe') ||
                (!syncOptions.pixelEnabled && tagType === 'image')) {
            return;
          }
          userSyncObjects.push({
            type: tagType,
            url: url
          });
        }
      });
    }
  }

  return userSyncObjects;
}

/**
 * @param {string} url
 * @param {object} consentData
 * @param {object} consentData.gpp
 * @param {string} consentData.gpp.gppConsent
 * @param {Array} consentData.gpp.applicableSections
 * @param {object} consentData.gdpr
 * @param {object} consentData.gdpr.consentString
 * @param {object} consentData.gdpr.gdprApplies
 * @param {string} consentData.uspConsent
 */
function updateConsentQueryParams(url, consentData) {
  const parameterMap = {
    'gdpr_consent': consentData.gdpr ? consentData.gdpr.consentString : '',
    'gdpr': consentData.gdpr && consentData.gdpr.gdprApplies ? '1' : '0',
    'us_privacy': consentData.uspConsent ? consentData.uspConsent : '',
    'gpp': consentData.gpp ? consentData.gpp.gppString : '',
    'gpp_sid': consentData.gpp && Array.isArray(consentData.gpp.applicableSections)
      ? consentData.gpp.applicableSections.join(',') : ''
  };

  const existingUrl = new URL(url);
  const params = existingUrl.searchParams;

  for (const [key, value] of Object.entries(parameterMap)) {
    params.set(key, value);
  }

  existingUrl.search = params.toString();
  return existingUrl.toString();
};

function getSupportedEids(bid) {
  if (isArray(deepAccess(bid, 'userIdAsEids'))) {
    return bid.userIdAsEids.filter(eid => {
      return SUPPORTED_USER_ID_SOURCES.indexOf(eid.source) !== -1;
    });
  }
  return [];
}

function isSecure(bid) {
  return deepAccess(bid, 'params.bidOverride.imp.secure') ?? bid.ortb2Imp?.secure ?? 1;
};

function getPubIdMode(bid) {
  let pubIdMode;
  if (deepAccess(bid, 'params.pubId')) {
    pubIdMode = true;
  } else if (deepAccess(bid, 'params.dcn') && deepAccess(bid, 'params.pos')) {
    pubIdMode = false;
  };
  return pubIdMode;
};

function getAdapterMode(bid) {
  let adapterMode = getConfigValue(bid, 'mode');
  adapterMode = adapterMode ? adapterMode.toLowerCase() : undefined;
  if (typeof adapterMode === 'undefined' || adapterMode === BANNER) {
    return BANNER;
  } else if (adapterMode === VIDEO) {
    return VIDEO;
  } else if (adapterMode === 'all') {
    return '*';
  }
};

function getResponseFormat(bid) {
  const adm = bid.adm;
  if (adm.indexOf('o2playerSettings') !== -1 || adm.indexOf('YAHOO.VideoPlatform.VideoPlayer') !== -1 || adm.indexOf('AdPlacement') !== -1) {
    return BANNER;
  } else if (adm.indexOf('VAST') !== -1) {
    return VIDEO;
  }
};

function getFloorModuleData(bid) {
  const adapterMode = getAdapterMode(bid);
  const getFloorRequestObject = {
    currency: deepAccess(bid, 'params.bidOverride.cur') || DEFAULT_CURRENCY,
    mediaType: adapterMode,
    size: '*'
  };
  return (isFn(bid.getFloor)) ? bid.getFloor(getFloorRequestObject) : false;
};

function filterBidRequestByMode(validBidRequests) {
  const mediaTypesMode = getAdapterMode(validBidRequests[0]);
  let result = [];
  if (mediaTypesMode === BANNER) {
    result = validBidRequests.filter(bid => {
      return Object.keys(bid.mediaTypes).some(item => item === BANNER);
    });
  } else if (mediaTypesMode === VIDEO) {
    result = validBidRequests.filter(bid => {
      return Object.keys(bid.mediaTypes).some(item => item === VIDEO);
    });
  } else if (mediaTypesMode === '*') {
    result = validBidRequests.filter(bid => {
      return Object.keys(bid.mediaTypes).some(item => item === BANNER || item === VIDEO);
    });
  };
  return result;
};

function validateAppendObject(validationType, allowedKeys, inputObject, appendToObject) {
  const outputObject = {
    ...appendToObject
  };

  for (const objectKey in inputObject) {
    switch (validationType) {
      case 'string':
        if (allowedKeys.indexOf(objectKey) !== -1 && isStr(inputObject[objectKey])) {
          outputObject[objectKey] = inputObject[objectKey];
        };
        break;
      case 'number':
        if (allowedKeys.indexOf(objectKey) !== -1 && isNumber(inputObject[objectKey])) {
          outputObject[objectKey] = inputObject[objectKey];
        };
        break;

      case 'array':
        if (allowedKeys.indexOf(objectKey) !== -1 && isArray(inputObject[objectKey])) {
          outputObject[objectKey] = inputObject[objectKey];
        };
        break;
      case 'object':
        if (allowedKeys.indexOf(objectKey) !== -1 && isPlainObject(inputObject[objectKey])) {
          outputObject[objectKey] = inputObject[objectKey];
        };
        break;
      case 'objectAllKeys':
        if (isPlainObject(inputObject)) {
          outputObject[objectKey] = inputObject[objectKey];
        };
        break;
    };
  };
  return outputObject;
};

/**
 * The bid request a server bid answers: in singleRequestMode, the bidder request's bid whose bidId is the bid's impid;
 * otherwise (one server request per bid) the request itself.
 */
function getBidRequestForResponse(bidderRequest, impid) {
  return (Array.isArray(bidderRequest?.bids) && bidderRequest.bids.find(bid => bid.bidId === impid)) || bidderRequest;
}

function getTtl(bidderRequest) {
  const globalTTL = getConfigValue(bidderRequest, 'ttl');
  return globalTTL ? validateTTL(globalTTL) : validateTTL(deepAccess(bidderRequest, 'params.ttl'));
};

function validateTTL(ttl) {
  return (isNumber(ttl) && ttl > 0 && ttl <= 3600) ? ttl : DEFAULT_BID_TTL;
};

function isNotEmptyStr(value) {
  return (isStr(value) && value.length > 0);
};

function generateOpenRtbObject(bidderRequest, bid) {
  if (bidderRequest) {
    let outBoundBidRequest = {
      id: generateUUID(),
      cur: [getFloorModuleData(bid)?.currency || deepAccess(bid, 'params.bidOverride.cur') || DEFAULT_CURRENCY],
      cattax: bidderRequest.ortb2?.cattax || 1,
      ...(bidderRequest.ortb2?.wlangb && { wlangb: bidderRequest.ortb2.wlangb }),
      imp: [],
      site: {
        page: deepAccess(bidderRequest, 'refererInfo.page'),
      },
      device: {
        dnt: 0,
        ua: navigator.userAgent,
        ip: deepAccess(bid, 'params.bidOverride.device.ip') || deepAccess(bid, 'params.ext.ip') || undefined,
        w: window.screen.width,
        h: window.screen.height,
        ...(bidderRequest.ortb2?.device?.sua && { sua: bidderRequest.ortb2.device.sua })
      },
      regs: {
        gdpr: bidderRequest.gdprConsent && bidderRequest.gdprConsent.gdprApplies ? 1 : 0,
        // Only emit gpp/gpp_sid when GPP applies; spec says fields should be absent otherwise.
        ...(bidderRequest.gppConsent && {
          gpp: bidderRequest.gppConsent.gppString,
          gpp_sid: bidderRequest.gppConsent.applicableSections || []
        }),
        // OpenRTB 2.6: us_privacy promoted to top-level (was regs.ext.us_privacy in 2.5)
        us_privacy: bidderRequest.uspConsent ? bidderRequest.uspConsent : '',
        ext: {
          // Keep in ext for backward compat with 2.5 consumers
          'us_privacy': bidderRequest.uspConsent ? bidderRequest.uspConsent : ''
        }
      },
      source: {
        tid: bidderRequest.ortb2?.source?.tid,
        ext: {
          hb: 1,
          adapterver: ADAPTER_VERSION,
          prebidver: PREBID_VERSION,
          integration: {
            name: INTEGRATION_METHOD,
            ver: PREBID_VERSION
          }
        },
        fd: 1
      },
      user: {
        consent: bidderRequest.gdprConsent && bidderRequest.gdprConsent.gdprApplies
          ? bidderRequest.gdprConsent.consentString : '',
        eids: getSupportedEids(bid),
        ext: {}
      }
    };

    if (getPubIdMode(bid) === true) {
      outBoundBidRequest.site.publisher = {
        id: bid.params.pubId
      };
      if (deepAccess(bid, 'params.bidOverride.site.id') || deepAccess(bid, 'params.siteId')) {
        outBoundBidRequest.site.id = deepAccess(bid, 'params.bidOverride.site.id') || bid.params.siteId;
      }
    } else {
      outBoundBidRequest.site.id = bid.params.dcn;
    };

    if (bidderRequest.ortb2?.regs?.gpp || bidderRequest.ortb2?.regs?.ext?.gpp) {
      outBoundBidRequest.regs.gpp = bidderRequest.ortb2.regs.gpp || bidderRequest.ortb2.regs.ext.gpp;
      outBoundBidRequest.regs.gpp_sid = bidderRequest.ortb2.regs.gpp_sid || bidderRequest.ortb2.regs.ext.gpp_sid;
    };

    // Backward compat: allow ortb2.regs.gdpr (2.6) or ortb2.regs.ext.gdpr (2.5) to override
    if (bidderRequest.ortb2?.regs?.gdpr !== undefined) {
      outBoundBidRequest.regs.gdpr = bidderRequest.ortb2.regs.gdpr;
    } else if (bidderRequest.ortb2?.regs?.ext?.gdpr !== undefined) {
      outBoundBidRequest.regs.gdpr = bidderRequest.ortb2.regs.ext.gdpr;
    };

    // Backward compat: allow ortb2.regs.us_privacy (2.6) or ortb2.regs.ext.us_privacy (2.5) to override
    const uspFromOrtb2 = bidderRequest.ortb2?.regs?.us_privacy || bidderRequest.ortb2?.regs?.ext?.us_privacy;
    if (uspFromOrtb2) {
      outBoundBidRequest.regs.us_privacy = uspFromOrtb2;
      outBoundBidRequest.regs.ext.us_privacy = uspFromOrtb2;
    };

    // COPPA: populated by Prebid's FPD enrichment from pbjs.setConfig({coppa: true})
    if (bidderRequest.ortb2?.regs?.coppa !== undefined) {
      outBoundBidRequest.regs.coppa = bidderRequest.ortb2.regs.coppa;
    };

    if (bidderRequest.ortb2) {
      outBoundBidRequest = appendFirstPartyData(outBoundBidRequest, bid);
    };

    // Prefer canonical bidderRequest.ortb2.source.schain (where the Prebid Schain module and
    // pbjs.setConfig({ortb2:{source:{schain:...}}}) inject); fall back to bid-level ortb2,
    // then 2.5 ext locations for backward compat.
    const schain = bidderRequest?.ortb2?.source?.schain ||
      bid?.ortb2?.source?.schain ||
      bidderRequest?.ortb2?.source?.ext?.schain ||
      bid?.ortb2?.source?.ext?.schain;
    if (schain && isArray(schain.nodes) && schain.nodes.length > 0) {
      outBoundBidRequest.source.schain = deepAccess(schain, 'nodes') ? { ...schain } : schain;
      outBoundBidRequest.source.schain.nodes = schain.nodes.map((n, i) => i === 0 ? { ...n, rid: outBoundBidRequest.id } : { ...n });
    };

    return outBoundBidRequest;
  };
};

function appendImpObject(bid, openRtbObject) {
  const mediaTypeMode = getAdapterMode(bid);

  if (openRtbObject && bid) {
    const impObject = {
      id: bid.bidId,
      secure: isSecure(bid),
      bidfloor: getFloorModuleData(bid)?.floor || deepAccess(bid, 'params.bidOverride.imp.bidfloor')
    };

    if (bid.mediaTypes.banner && (typeof mediaTypeMode === 'undefined' || mediaTypeMode === BANNER || mediaTypeMode === '*')) {
      impObject.banner = {
        mimes: bid.mediaTypes.banner.mimes || ['text/html', 'text/javascript', 'application/javascript', 'image/jpg'],
        format: transformSizes(bid.sizes)
      };
      if (bid.mediaTypes.banner.pos) {
        impObject.banner.pos = bid.mediaTypes.banner.pos;
      };
    };

    if (bid.mediaTypes.video && (mediaTypeMode === VIDEO || mediaTypeMode === '*')) {
      const playerSize = transformSizes(bid.mediaTypes.video.playerSize);
      impObject.video = {
        mimes: deepAccess(bid, 'params.bidOverride.imp.video.mimes') || bid.mediaTypes.video.mimes || ['video/mp4', 'application/javascript'],
        w: deepAccess(bid, 'params.bidOverride.imp.video.w') || playerSize[0].w,
        h: deepAccess(bid, 'params.bidOverride.imp.video.h') || playerSize[0].h,
        maxbitrate: deepAccess(bid, 'params.bidOverride.imp.video.maxbitrate') || bid.mediaTypes.video.maxbitrate || undefined,
        maxduration: deepAccess(bid, 'params.bidOverride.imp.video.maxduration') || bid.mediaTypes.video.maxduration || undefined,
        minduration: deepAccess(bid, 'params.bidOverride.imp.video.minduration') || bid.mediaTypes.video.minduration || undefined,
        api: deepAccess(bid, 'params.bidOverride.imp.video.api') || bid.mediaTypes.video.api || [2],
        delivery: deepAccess(bid, 'params.bidOverride.imp.video.delivery') || bid.mediaTypes.video.delivery || undefined,
        pos: deepAccess(bid, 'params.bidOverride.imp.video.pos') || bid.mediaTypes.video.pos || undefined,
        playbackmethod: deepAccess(bid, 'params.bidOverride.imp.video.playbackmethod') || bid.mediaTypes.video.playbackmethod || undefined,
        placement: deepAccess(bid, 'params.bidOverride.imp.video.placement') || bid.mediaTypes.video.placement || undefined,
        plcmt: deepAccess(bid, 'params.bidOverride.imp.video.plcmt') || bid.mediaTypes.video.plcmt || undefined,
        linearity: deepAccess(bid, 'params.bidOverride.imp.video.linearity') || bid.mediaTypes.video.linearity || 1,
        protocols: deepAccess(bid, 'params.bidOverride.imp.video.protocols') || bid.mediaTypes.video.protocols || [2, 5],
        startdelay: deepAccess(bid, 'params.bidOverride.imp.video.startdelay') || bid.mediaTypes.video.startdelay || 0,
        rewarded: deepAccess(bid, 'params.bidOverride.imp.video.rewarded') || undefined
      };

      // Add video pod fields only if they have values (OpenRTB 2.6)
      const podid = deepAccess(bid, 'params.bidOverride.imp.video.podid') || bid.mediaTypes.video.podid;
      const podseq = deepAccess(bid, 'params.bidOverride.imp.video.podseq') || bid.mediaTypes.video.podseq;
      const maxseq = deepAccess(bid, 'params.bidOverride.imp.video.maxseq') || bid.mediaTypes.video.maxseq;
      const poddur = deepAccess(bid, 'params.bidOverride.imp.video.poddur') || bid.mediaTypes.video.poddur;
      const slotinpod = deepAccess(bid, 'params.bidOverride.imp.video.slotinpod') || bid.mediaTypes.video.slotinpod;
      const mincpmpersec = deepAccess(bid, 'params.bidOverride.imp.video.mincpmpersec') || bid.mediaTypes.video.mincpmpersec;

      if (podid !== undefined) impObject.video.podid = podid;
      if (podseq !== undefined) impObject.video.podseq = podseq;
      if (maxseq !== undefined) impObject.video.maxseq = maxseq;
      if (poddur !== undefined) impObject.video.poddur = poddur;
      if (slotinpod !== undefined) impObject.video.slotinpod = slotinpod;
      if (mincpmpersec !== undefined) impObject.video.mincpmpersec = mincpmpersec;
    }

    impObject.ext = {
      dfp_ad_unit_code: bid.adUnitCode
    };

    if (deepAccess(bid, 'params.kvp') && isPlainObject(bid.params.kvp)) {
      impObject.ext.kvs = {};
      for (const key in bid.params.kvp) {
        if (isStr(bid.params.kvp[key]) || isNumber(bid.params.kvp[key])) {
          impObject.ext.kvs[key] = bid.params.kvp[key];
        } else if (isArray(bid.params.kvp[key])) {
          const array = bid.params.kvp[key];
          if (array.every(value => isStr(value)) || array.every(value => isNumber(value))) {
            impObject.ext.kvs[key] = bid.params.kvp[key];
          }
        }
      }
    };

    const impData = deepAccess(bid, 'ortb2Imp.data') || deepAccess(bid, 'ortb2Imp.ext.data');
    if (impData && isPlainObject(impData)) {
      impObject.data = impData;
    };

    if (deepAccess(bid, 'ortb2Imp.instl') && isNumber(bid.ortb2Imp.instl) && (bid.ortb2Imp.instl === 1)) {
      impObject.instl = bid.ortb2Imp.instl;
    };

    if (getPubIdMode(bid) === false) {
      impObject.tagid = bid.params.pos;
    } else if (deepAccess(bid, 'params.placementId')) {
      impObject.tagid = bid.params.placementId;
    };

    openRtbObject.imp.push(impObject);
  };
};

function appendFirstPartyData(outBoundBidRequest, bid) {
  const ortb2Object = bid.ortb2;
  const siteObject = deepAccess(ortb2Object, 'site') || undefined;
  const siteContentObject = deepAccess(siteObject, 'content') || undefined;
  const sitePublisherObject = deepAccess(siteObject, 'publisher') || undefined;
  const siteContentDataArray = deepAccess(siteObject, 'content.data') || undefined;
  const appContentObject = deepAccess(ortb2Object, 'app.content') || undefined;
  const appContentDataArray = deepAccess(ortb2Object, 'app.content.data') || undefined;
  const userObject = deepAccess(ortb2Object, 'user') || undefined;

  if (siteObject && isPlainObject(siteObject)) {
    const allowedSiteStringKeys = ['name', 'domain', 'page', 'ref', 'keywords', 'search', 'inventorypartnerdomain'];
    const allowedSiteArrayKeys = ['cat', 'sectioncat', 'pagecat'];
    const allowedSiteObjectKeys = ['ext'];
    outBoundBidRequest.site = validateAppendObject('string', allowedSiteStringKeys, siteObject, outBoundBidRequest.site);
    outBoundBidRequest.site = validateAppendObject('array', allowedSiteArrayKeys, siteObject, outBoundBidRequest.site);
    outBoundBidRequest.site = validateAppendObject('object', allowedSiteObjectKeys, siteObject, outBoundBidRequest.site);

    // Backward compat: site.ext.inventoryPartnerDomain (2.5) → site.inventorypartnerdomain (2.6)
    if (!outBoundBidRequest.site.inventorypartnerdomain) {
      const legacyIpd = deepAccess(siteObject, 'ext.inventoryPartnerDomain');
      if (legacyIpd) outBoundBidRequest.site.inventorypartnerdomain = legacyIpd;
    }
  };

  if (sitePublisherObject && isPlainObject(sitePublisherObject)) {
    const allowedPublisherObjectKeys = ['ext'];
    outBoundBidRequest.site.publisher = validateAppendObject('object', allowedPublisherObjectKeys, sitePublisherObject, outBoundBidRequest.site.publisher);
  }

  if (siteContentObject && isPlainObject(siteContentObject)) {
    const allowedContentStringKeys = ['id', 'title', 'series', 'season', 'genre', 'contentrating', 'language'];
    const allowedContentNumberkeys = ['episode', 'prodq', 'context', 'livestream', 'len'];
    const allowedContentArrayKeys = ['cat'];
    const allowedContentObjectKeys = ['ext'];
    outBoundBidRequest.site.content = validateAppendObject('string', allowedContentStringKeys, siteContentObject, outBoundBidRequest.site.content);
    outBoundBidRequest.site.content = validateAppendObject('number', allowedContentNumberkeys, siteContentObject, outBoundBidRequest.site.content);
    outBoundBidRequest.site.content = validateAppendObject('array', allowedContentArrayKeys, siteContentObject, outBoundBidRequest.site.content);
    outBoundBidRequest.site.content = validateAppendObject('object', allowedContentObjectKeys, siteContentObject, outBoundBidRequest.site.content);

    // Transform content.network from string to object for OpenRTB 2.6
    if (siteContentObject.network) {
      if (isStr(siteContentObject.network)) {
        outBoundBidRequest.site.content.network = {
          id: siteContentObject.network,
          name: siteContentObject.network
        };
      } else if (isPlainObject(siteContentObject.network)) {
        outBoundBidRequest.site.content.network = siteContentObject.network;
      }
    }

    // Transform content.channel from string to object for OpenRTB 2.6
    if (siteContentObject.channel) {
      if (isStr(siteContentObject.channel)) {
        outBoundBidRequest.site.content.channel = {
          id: siteContentObject.channel,
          name: siteContentObject.channel
        };
      } else if (isPlainObject(siteContentObject.channel)) {
        outBoundBidRequest.site.content.channel = siteContentObject.channel;
      }
    }

    if (siteContentDataArray && isArray(siteContentDataArray)) {
      if (!isArray(outBoundBidRequest.site.content.data)) {
        outBoundBidRequest.site.content.data = [];
      }
      siteContentDataArray.forEach(dataObject => {
        let newDataObject = {};
        const allowedContentDataStringKeys = ['id', 'name'];
        const allowedContentDataArrayKeys = ['segment'];
        const allowedContentDataObjectKeys = ['ext'];
        newDataObject = validateAppendObject('string', allowedContentDataStringKeys, dataObject, newDataObject);
        newDataObject = validateAppendObject('array', allowedContentDataArrayKeys, dataObject, newDataObject);
        newDataObject = validateAppendObject('object', allowedContentDataObjectKeys, dataObject, newDataObject);
        outBoundBidRequest.site.content.data.push(newDataObject);
      });
    };
  };

  if (appContentObject && isPlainObject(appContentObject)) {
    if (appContentDataArray && isArray(appContentDataArray)) {
      outBoundBidRequest.app = outBoundBidRequest.app || {};
      outBoundBidRequest.app.content = outBoundBidRequest.app.content || {};
      if (!isArray(outBoundBidRequest.app.content.data)) {
        outBoundBidRequest.app.content.data = [];
      }
      appContentDataArray.forEach(dataObject => {
        let newDataObject = {};
        const allowedContentDataStringKeys = ['id', 'name'];
        const allowedContentDataArrayKeys = ['segment'];
        const allowedContentDataObjectKeys = ['ext'];
        newDataObject = validateAppendObject('string', allowedContentDataStringKeys, dataObject, newDataObject);
        newDataObject = validateAppendObject('array', allowedContentDataArrayKeys, dataObject, newDataObject);
        newDataObject = validateAppendObject('object', allowedContentDataObjectKeys, dataObject, newDataObject);
        outBoundBidRequest.app.content.data.push(newDataObject);
      });
    };
  };

  if (userObject && isPlainObject(userObject)) {
    const allowedUserStrings = ['id', 'buyeruid', 'gender', 'keywords', 'customdata'];
    const allowedUserNumbers = ['yob'];
    const allowedUserArrays = ['data', 'kwarray'];
    outBoundBidRequest.user = validateAppendObject('string', allowedUserStrings, userObject, outBoundBidRequest.user);
    outBoundBidRequest.user = validateAppendObject('number', allowedUserNumbers, userObject, outBoundBidRequest.user);
    outBoundBidRequest.user = validateAppendObject('array', allowedUserArrays, userObject, outBoundBidRequest.user);

    // Backward compat: user.ext.kwarray (2.5) → user.kwarray (2.6)
    if (!outBoundBidRequest.user.kwarray) {
      const legacyKwarray = deepAccess(userObject, 'ext.kwarray');
      if (isArray(legacyKwarray) && legacyKwarray.length > 0) outBoundBidRequest.user.kwarray = legacyKwarray;
    }

    // FPD fallback for user.consent: ortb2.user.consent (2.6) → ortb2.user.ext.consent (2.5).
    // Only applied when bidderRequest.gdprConsent did not already populate it (rare; consent
    // normally arrives via Prebid's consentManagement module, not FPD).
    if (!outBoundBidRequest.user.consent) {
      const fpdConsent = deepAccess(userObject, 'consent') || deepAccess(userObject, 'ext.consent');
      if (isStr(fpdConsent) && fpdConsent.length > 0) outBoundBidRequest.user.consent = fpdConsent;
    }

    // Merge EIDs supplied via FPD: ortb2.user.eids (2.6) and ortb2.user.ext.eids (2.5)
    // de-duplicated against eids already collected from bid.userIdAsEids.
    const fpdEids = deepAccess(userObject, 'eids');
    const legacyEids = deepAccess(userObject, 'ext.eids');
    const extraEids = (isArray(fpdEids) ? fpdEids : []).concat(isArray(legacyEids) ? legacyEids : []);
    if (extraEids.length) {
      const merged = isArray(outBoundBidRequest.user.eids) ? [...outBoundBidRequest.user.eids] : [];
      const seen = new Set(merged.map(e => `${e.source}|${JSON.stringify(e.uids)}`));
      extraEids.forEach(eid => {
        if (!eid || SUPPORTED_USER_ID_SOURCES.indexOf(eid.source) === -1) return;
        const key = `${eid.source}|${JSON.stringify(eid.uids)}`;
        if (!seen.has(key)) {
          merged.push(eid);
          seen.add(key);
        }
      });
      outBoundBidRequest.user.eids = merged;
    }

    // Merge ext properties from ortb2.user.ext into existing user.ext instead of nesting
    if (userObject.ext && isPlainObject(userObject.ext)) {
      const extToMerge = { ...userObject.ext };
      // Don't duplicate fields that moved to top-level in OpenRTB 2.6
      delete extToMerge.consent;
      delete extToMerge.eids;
      delete extToMerge.kwarray;

      outBoundBidRequest.user.ext = {
        ...outBoundBidRequest.user.ext,
        ...extToMerge
      };
    }
  };

  return outBoundBidRequest;
};

function generateServerRequest({ payload, requestOptions, bidderRequest, bidRequest }) {
  // `bidRequest` is the individual/representative bid and carries the per-bid params
  // (pubId/dcn/pos, testing.e2etest) needed to pick the endpoint and e2etest behaviour.
  // `bidderRequest` is the auction-level request kept for response matching in interpretResponse().
  // In the per-bid path `bidRequest` is omitted and `bidderRequest` is the bid itself, so
  // `bidRequest || bidderRequest` preserves the existing behaviour there.
  const paramSource = bidRequest || bidderRequest;
  const pubIdMode = getPubIdMode(paramSource);
  const overrideEndpoint = getConfigValue(paramSource, 'endpoint');
  let sspEndpoint = overrideEndpoint || SSP_ENDPOINT_DCN_POS;

  if (pubIdMode === true) {
    sspEndpoint = overrideEndpoint || SSP_ENDPOINT_PUBID;
  };

  if (deepAccess(paramSource, 'params.testing.e2etest') === true) {
    logInfo('Adapter e2etest mode is active');
    requestOptions.withCredentials = false;

    if (pubIdMode === true) {
      payload.site.id = TEST_MODE_PUBID_DCN;
    } else {
      const mediaTypeMode = getAdapterMode(paramSource);
      payload.site.id = TEST_MODE_DCN;
      payload.imp.forEach(impObject => {
        impObject.ext.e2eTestMode = true;
        if (mediaTypeMode === BANNER) {
          impObject.tagid = TEST_MODE_BANNER_POS; // banner passback
        } else if (mediaTypeMode === VIDEO) {
          impObject.tagid = TEST_MODE_VIDEO_POS; // video passback
        } else {
          const bidderCode = bidderRequest.bidderCode;
          logWarn(`e2etest mode does not support ${bidderCode}.mode="all". \n Please specify either "banner" or "video"`);
          logWarn(`Adapter e2etest mode: Please make sure your adUnit matches the ${bidderCode}.mode video or banner`);
        }
      });
    }
  };

  return {
    url: sspEndpoint,
    method: 'POST',
    data: payload,
    options: requestOptions,
    bidderRequest // Additional data for use in interpretResponse()
  };
};

function createRenderer(bidderRequest, bidResponse) {
  const renderer = Renderer.install({
    url: 'https://s.yimg.com/kp/prebid-outstream-renderer/renderer.js',
    loaded: false,
    adUnitCode: bidderRequest.adUnitCode
  });

  try {
    renderer.setRender(function(bidResponse) {
      setTimeout(function() {
        // eslint-disable-next-line no-undef
        o2PlayerRender(bidResponse);
      }, deepAccess(bidderRequest, 'params.testing.renderer.setTimeout') || DEFAULT_RENDERER_TIMEOUT);
    });
  } catch (error) {
    logWarn('Renderer error: setRender() failed', error);
  }
  return renderer;
}

/* Utility functions */

export const spec = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  aliases: BIDDER_ALIASES,
  supportedMediaTypes: [BANNER, VIDEO],

  isBidRequestValid: function(bid) {
    const params = bid.params;
    if (deepAccess(params, 'testing.e2etest') === true) {
      return true;
    } else if (
      isPlainObject(params) &&
      (isNotEmptyStr(params.pubId) || (isNotEmptyStr(params.dcn) && isNotEmptyStr(params.pos)))
    ) {
      return true;
    } else {
      logWarn('Bidder params missing or incorrect, please pass object with either: dcn & pos OR pubId');
      return false;
    }
  },

  buildRequests: function(validBidRequests, bidderRequest) {
    if (isEmpty(validBidRequests) || isEmpty(bidderRequest)) {
      logWarn('buildRequests called with either empty "validBidRequests" or "bidderRequest"');
      return undefined;
    };

    const requestOptions = {
      contentType: 'text/plain'
    };

    requestOptions.withCredentials = hasPurpose1Consent(bidderRequest.gdprConsent);

    const filteredBidRequests = filterBidRequestByMode(validBidRequests);

    if (isEmpty(filteredBidRequests)) {
      logWarn('buildRequests: all bids were filtered out by mode; returning no requests');
      return [];
    }

    if (getConfigValue(bidderRequest, 'singleRequestMode') === true) {
      const representativeBid = filteredBidRequests[0];
      const payload = generateOpenRtbObject(bidderRequest, representativeBid);
      filteredBidRequests.forEach(bid => {
        appendImpObject(bid, payload);
      });
      return [generateServerRequest({ payload, requestOptions, bidderRequest, bidRequest: representativeBid })];
    }

    return filteredBidRequests.map(bid => {
      const payloadClone = generateOpenRtbObject(bidderRequest, bid);
      appendImpObject(bid, payloadClone);
      return generateServerRequest({ payload: payloadClone, requestOptions, bidderRequest: bid });
    });
  },

  interpretResponse: function(serverResponse, { bidderRequest }) {
    const response = [];
    if (!serverResponse.body || !Array.isArray(serverResponse.body.seatbid)) {
      return response;
    }
    const seatbids = serverResponse.body.seatbid;
    const usedAdIds = new Set();
    seatbids.forEach(seatbid => {
      // skip malformed seats and bids without losing the valid ones
      if (!Array.isArray(seatbid?.bid)) {
        return;
      }

      seatbid.bid.forEach(bid => {
        if (!isPlainObject(bid)) {
          return;
        }
        const cpm = (bid.ext && bid.ext.encp) ? bid.ext.encp : bid.price;
        // In singleRequestMode the server request carries the whole bidder request, not this bid's own request;
        // per-bid settings (params.ttl, the ad unit's video context and renderer) come from the bid request it answers.
        const bidRequest = getBidRequestForResponse(bidderRequest, bid.impid);

        const bidResponse = {
          requestId: bid.impid,
          cpm: cpm,
          width: bid.w,
          height: bid.h,
          creativeId: bid.crid || 0,
          currency: bid.cur || DEFAULT_CURRENCY,
          dealId: bid.dealid ? bid.dealid : null,
          netRevenue: true,
          ttl: getTtl(bidRequest),
          meta: {
            advertiserDomains: bid.adomain,
          }
        };

        // adId falls back to impid, which repeats when the server answers one imp with several bids;
        // on a repeat, leave adId unset so Prebid assigns a unique one and each bid stays renderable.
        const adId = bid.adId || bid.impid || bid.crid;
        if (!usedAdIds.has(adId)) {
          usedAdIds.add(adId);
          bidResponse.adId = adId;
        }

        const responseAdmFormat = getResponseFormat(bid);
        if (responseAdmFormat === BANNER) {
          bidResponse.mediaType = BANNER;
          bidResponse.ad = bid.adm;
          bidResponse.meta.mediaType = BANNER;
        } else if (responseAdmFormat === VIDEO) {
          bidResponse.mediaType = VIDEO;
          bidResponse.meta.mediaType = VIDEO;
          bidResponse.vastXml = bid.adm;
        }

        if (deepAccess(bidRequest, 'mediaTypes.video.context') === 'outstream' && !bidRequest.renderer && bidResponse.mediaType === VIDEO) {
          bidResponse.renderer = createRenderer(bidRequest, bidResponse) || undefined;
        }

        response.push(bidResponse);
      });
    });

    return response;
  },

  getUserSyncs: function(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent) {
    const bidResponse = !isEmpty(serverResponses) && serverResponses[0].body;

    if (bidResponse && bidResponse.ext && bidResponse.ext.pixels) {
      const userSyncObjects = extractUserSyncUrls(syncOptions, bidResponse.ext.pixels);
      userSyncObjects.forEach(userSyncObject => {
        userSyncObject.url = updateConsentQueryParams(userSyncObject.url, {
          gpp: gppConsent,
          gdpr: gdprConsent,
          uspConsent: uspConsent
        });
      });
      return userSyncObjects;
    }

    return [];
  }
};

registerBidder(spec);
