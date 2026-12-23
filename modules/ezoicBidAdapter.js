import { registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, NATIVE, VIDEO } from '../src/mediaTypes.js';
import { getWinDimensions, isPlainObject } from '../src/utils.js';

const BIDDER_CODE = 'ezoic';
const GVL_ID = 347;
const DEFAULT_TTL = 120;
const DEFAULT_CURRENCY = 'USD';
const ADAPTER_ENDPOINT = 'https://g.ezoic.net/ezoic/prebid/adapter';
const USER_SYNC_ENDPOINT = 'https://g.ezoic.net/ezoic/prebid/adapter/usersync-frame';
const ADAPTER_NAMESPACE = '__ezoicPrebidAdapter';
const PAGEVIEW_SOURCE_ADAPTER_GENERATED = 'adapter_generated';
const PAGEVIEW_SOURCE_PREBID_CORE = 'prebid_core';
const FORM_FACTOR_DESKTOP = 1;
const FORM_FACTOR_PHONE = 2;
const FORM_FACTOR_TABLET = 3;

// Mirrors the prebid-server Ezoic adapter's param contract
// (static/bidder-params/ezoic.json): a single optional placementId. No params
// are required for a valid bid request; see ezoicBidAdapter.md.
const ALLOWED_IMPRESSION_PARAM_KEYS = [
  'placementId',
];

function parseInteger(value) {
  const parsed = parseInt(value, 10);
  return isNaN(parsed) ? undefined : parsed;
}

function getImpressionParams(params = {}) {
  return ALLOWED_IMPRESSION_PARAM_KEYS.reduce((memo, key) => {
    if (params[key] != null) {
      memo[key] = params[key];
    }
    return memo;
  }, {});
}

function cloneJSON(value) {
  if (value == null) {
    return undefined;
  }

  try {
    return JSON.parse(JSON.stringify(value));
  } catch (e) {
    return undefined;
  }
}

function getPageMetadata(bidderRequest) {
  return {
    url: bidderRequest?.refererInfo?.page || bidderRequest?.refererInfo?.topmostLocation || '',
  };
}

function currentPageviewEpoch() {
  return Math.floor(Date.now() / 1000);
}

function getAdapterState() {
  window[ADAPTER_NAMESPACE] = window[ADAPTER_NAMESPACE] || {};
  return window[ADAPTER_NAMESPACE];
}

function randomPageviewId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

// Every pageview gets one stable id. Prebid core's pageViewId (SPA refreshes)
// takes precedence; otherwise generate once and cache in the adapter namespace
// so repeat auctions on the same pageview report the same id.
function getPageviewMetadata(bidderRequest) {
  const state = getAdapterState();
  const corePageViewId = bidderRequest?.pageViewId;

  if (corePageViewId) {
    if (state.corePageViewId !== corePageViewId) {
      state.corePageViewId = corePageViewId;
      state.pageviewEpoch = currentPageviewEpoch();
    } else if (state.pageviewEpoch == null) {
      state.pageviewEpoch = currentPageviewEpoch();
    }

    return {
      pageviewId: corePageViewId,
      pageviewIdSource: PAGEVIEW_SOURCE_PREBID_CORE,
      pageviewEpoch: state.pageviewEpoch,
    };
  }

  if (!state.pageviewId) {
    state.pageviewId = randomPageviewId();
    state.pageviewEpoch = currentPageviewEpoch();
  }

  return {
    pageviewId: state.pageviewId,
    pageviewIdSource: PAGEVIEW_SOURCE_ADAPTER_GENERATED,
    pageviewEpoch: state.pageviewEpoch,
  };
}

function getViewportWidth() {
  return getWinDimensions()?.innerWidth;
}

function inferFormFactorId() {
  const width = parseInteger(getViewportWidth());
  if (!width) {
    return undefined;
  }
  if (width <= 767) {
    return FORM_FACTOR_PHONE;
  }
  if (width <= 1023) {
    return FORM_FACTOR_TABLET;
  }
  return FORM_FACTOR_DESKTOP;
}

function normalizeCountry(country) {
  return typeof country === 'string' && country ? country.toUpperCase() : undefined;
}

function getCountry(ortb2) {
  return normalizeCountry(ortb2?.device?.geo?.country) ||
    normalizeCountry(ortb2?.user?.geo?.country) ||
    normalizeCountry(ortb2?.site?.geo?.country);
}

function getORTB2Metadata(bidderRequest, validBidRequests) {
  const ortb2 = cloneJSON(bidderRequest?.ortb2) || {};
  const existingEids = ortb2?.user?.ext?.eids;
  const eids = existingEids?.length ? existingEids : validBidRequests.find((bid) => bid.userIdAsEids?.length)?.userIdAsEids;

  if (eids?.length) {
    ortb2.user = ortb2.user || {};
    ortb2.user.ext = ortb2.user.ext || {};
    ortb2.user.ext.eids = cloneJSON(eids);
  }

  return ortb2;
}

function getEzoicMetadata(bidderRequest, ortb2) {
  return {
    ...getPageviewMetadata(bidderRequest),
    formFactorId: inferFormFactorId(),
    country: getCountry(ortb2),
  };
}

function getPrimaryBannerSize(bid) {
  const sizes = bid.mediaTypes?.banner?.sizes || bid.sizes;
  if (!Array.isArray(sizes) || !sizes.length) {
    return '*';
  }
  if (Array.isArray(sizes[0])) {
    return sizes[0];
  }
  return sizes.length >= 2 ? sizes : '*';
}

function getPrimaryVideoSize(bid) {
  let size = bid.mediaTypes?.video?.playerSize;
  if (Array.isArray(size) && Array.isArray(size[0])) {
    size = size[0];
  }
  const width = Number(size?.[0]);
  const height = Number(size?.[1]);
  if (width > 0 && height > 0) {
    return [width, height];
  }
  if (Number(bid.mediaTypes?.video?.w) > 0 && Number(bid.mediaTypes?.video?.h) > 0) {
    return [Number(bid.mediaTypes.video.w), Number(bid.mediaTypes.video.h)];
  }
  return '*';
}

function isVideoBidRequest(bid) {
  return !!bid?.mediaTypes?.video;
}

function isNativeBidRequest(bid) {
  return !!bid?.mediaTypes?.native;
}

function getBidFloor(bid) {
  if (typeof bid.getFloor !== 'function') {
    return undefined;
  }

  // Multiformat impressions carry a single floor, so query the wildcard rule
  // rather than letting one format's floor suppress the others' demand.
  const formats = [BANNER, VIDEO, NATIVE].filter((mediaType) => bid?.mediaTypes?.[mediaType]);
  const single = formats.length === 1 ? formats[0] : undefined;
  let size = '*';
  if (single === BANNER) {
    size = getPrimaryBannerSize(bid);
  } else if (single === VIDEO) {
    size = getPrimaryVideoSize(bid);
  }
  try {
    const floor = bid.getFloor({
      currency: DEFAULT_CURRENCY,
      mediaType: single || '*',
      size,
    });
    const value = Number(floor?.floor);
    if (!Number.isFinite(value) || value <= 0) {
      return undefined;
    }
    return {
      floor: value,
      currency: floor.currency || DEFAULT_CURRENCY,
    };
  } catch (e) {
    return undefined;
  }
}

function getImpressionMediaTypes(bid) {
  const mediaTypes = bid?.mediaTypes;
  if (!mediaTypes?.banner && !mediaTypes?.video && !mediaTypes?.native) {
    return undefined;
  }
  const proxied = {};
  if (mediaTypes.banner) {
    proxied.banner = mediaTypes.banner;
  }
  if (mediaTypes.video) {
    proxied.video = mediaTypes.video;
  }
  if (mediaTypes.native) {
    proxied.native = mediaTypes.native;
  }
  return proxied;
}

function getImpression(bid) {
  const impression = {
    requestId: bid.bidId,
    adUnitCode: bid.adUnitCode,
    sizes: bid.sizes || bid.mediaTypes?.banner?.sizes || [],
    mediaTypes: getImpressionMediaTypes(bid),
    params: getImpressionParams(bid.params),
    ortb2Imp: bid.ortb2Imp,
  };
  const floorInfo = getBidFloor(bid);
  if (floorInfo) {
    impression.floor = floorInfo.floor;
    impression.floorCur = floorInfo.currency;
  }
  return impression;
}

function originalBidByRequestId(request) {
  const bids = request?.bidderRequest?.bids || [];
  return bids.reduce((memo, bid) => {
    memo[bid.bidId] = bid;
    return memo;
  }, {});
}

function buildBidMeta(rawMeta) {
  const meta = isPlainObject(rawMeta) ? { ...rawMeta } : {};
  const rawDomains = rawMeta?.advertiserDomains;
  if (Array.isArray(rawDomains) && rawDomains.length) {
    const advertiserDomains = rawDomains.filter((domain) => typeof domain === 'string' && domain);
    if (advertiserDomains.length) {
      meta.advertiserDomains = advertiserDomains;
    } else {
      delete meta.advertiserDomains;
    }
  } else {
    delete meta.advertiserDomains;
  }
  return meta;
}

function getFallbackSize(sourceBid, isVideo) {
  if (isVideo) {
    const videoSize = getPrimaryVideoSize(sourceBid);
    if (videoSize !== '*') {
      return videoSize;
    }
    return sourceBid.sizes?.[0] || sourceBid.mediaTypes?.banner?.sizes?.[0] || [];
  }

  return sourceBid.sizes?.[0] || sourceBid.mediaTypes?.banner?.sizes?.[0] || [];
}

function normalizeBid(rawBid, sourceBid) {
  if (!rawBid || !sourceBid || !rawBid.requestId || !rawBid.creativeId) {
    return;
  }

  const cpm = Number(rawBid.cpm);
  if (!Number.isFinite(cpm) || cpm < 0) {
    return;
  }

  const mediaType = rawBid.mediaType;
  const offered =
    (mediaType === BANNER && sourceBid.mediaTypes?.banner) ||
    (mediaType === VIDEO && isVideoBidRequest(sourceBid)) ||
    (mediaType === NATIVE && isNativeBidRequest(sourceBid));
  if (!offered) {
    return;
  }

  const isVideo = mediaType === VIDEO;
  const isNative = mediaType === NATIVE;

  // Outstream setup (publisher renderer vs cache/useCacheKey) is validated by
  // core's checkVideoBidSetup hook, which drops invalid bids with a clear
  // error; the adapter does not pre-empt that (it would silently break valid
  // cache-based configurations and hooked overrides).
  const firstSize = getFallbackSize(sourceBid, isVideo);
  const width = rawBid.width || firstSize[0];
  const height = rawBid.height || firstSize[1];

  if (isNative) {
    if (!rawBid.native) {
      return;
    }
  } else if (!width || !height || (!rawBid.ad && !rawBid.adUrl && !(isVideo && (rawBid.vastUrl || rawBid.vastXml)))) {
    return;
  }

  const bidResponse = {
    requestId: rawBid.requestId,
    cpm,
    currency: rawBid.currency || DEFAULT_CURRENCY,
    creativeId: String(rawBid.creativeId),
    netRevenue: rawBid.netRevenue !== false,
    ttl: rawBid.ttl || DEFAULT_TTL,
    mediaType,
    meta: buildBidMeta(rawBid.meta),
  };
  if (!isNative || rawBid.width || rawBid.height) {
    bidResponse.width = width;
    bidResponse.height = height;
  }

  [
    'ad',
    'adUrl',
    'vastUrl',
    'vastXml',
    'dealId',
    'native',
  ].forEach((key) => {
    if (rawBid[key] != null) {
      bidResponse[key] = rawBid[key];
    }
  });

  return bidResponse;
}

export const spec = {
  code: BIDDER_CODE,
  gvlid: GVL_ID,
  supportedMediaTypes: [BANNER, VIDEO, NATIVE],

  // All bidder params are optional (see ezoicBidAdapter.md); no param is
  // required and an empty params object is valid.
  isBidRequestValid(bid) {
    if (bid == null || typeof bid !== 'object') {
      return false;
    }

    const mediaTypes = bid.mediaTypes;
    if (mediaTypes == null || typeof mediaTypes !== 'object') {
      return false;
    }
    const hasSupportedMediaType = [BANNER, VIDEO, NATIVE].some((type) => {
      const value = mediaTypes[type];
      return value != null && typeof value === 'object';
    });
    if (!hasSupportedMediaType) {
      return false;
    }

    if (bid.params != null) {
      if (!isPlainObject(bid.params)) {
        return false;
      }
      if (bid.params.placementId != null) {
        if (typeof bid.params.placementId !== 'string' || !bid.params.placementId.trim()) {
          return false;
        }
      }
    }

    return true;
  },

  buildRequests(validBidRequests, bidderRequest) {
    if (!validBidRequests?.length) {
      return;
    }

    const ortb2 = getORTB2Metadata(bidderRequest, validBidRequests);
    const payload = {
      auctionId: bidderRequest?.auctionId || validBidRequests[0].auctionId,
      bidderRequestId: bidderRequest?.bidderRequestId || validBidRequests[0].bidderRequestId,
      timeout: bidderRequest?.timeout,
      page: getPageMetadata(bidderRequest),
      ortb2,
      ezoic: getEzoicMetadata(bidderRequest, ortb2),
      gdprConsent: bidderRequest?.gdprConsent,
      uspConsent: bidderRequest?.uspConsent,
      gppConsent: bidderRequest?.gppConsent,
      imps: validBidRequests.map(getImpression),
    };

    return {
      method: 'POST',
      url: ADAPTER_ENDPOINT,
      data: JSON.stringify(payload),
      bidderRequest: {
        ...bidderRequest,
        bids: validBidRequests,
      },
      options: {
        // text/plain keeps the JSON POST a CORS "simple request": no OPTIONS
        // preflight burning bidder-timeout budget. The endpoint parses the
        // body as JSON regardless of Content-Type.
        contentType: 'text/plain',
        withCredentials: true,
      },
    };
  },

  interpretResponse(serverResponse, request) {
    const body = serverResponse?.body;
    if (!body || body.nobid) {
      return [];
    }

    const rawBids = Array.isArray(body.bids) ? body.bids : [body];
    const sourceBids = originalBidByRequestId(request);

    return rawBids
      .map((rawBid) => normalizeBid(rawBid, sourceBids[rawBid?.requestId]))
      .filter(Boolean);
  },

  // Intentionally no event callbacks (onBidWon, onAdRenderSucceeded,
  // onBidViewable, onTimeout, onBidderError): every lifecycle, render,
  // and viewability pixel is embedded in the creative markup by the
  // adapter backend, so client-installed and S2S/PBS serves share one
  // creative-owned tracking contract.
  getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent) {
    if (!syncOptions?.iframeEnabled) {
      return [];
    }

    // Cookie storage/reads happen server-side inside the sync frame; no
    // redirect ("r") param is needed here. The sync URL carries consent
    // signals only and never varies with the auction response.
    const params = new URLSearchParams({
      gdpr_consent: gdprConsent?.consentString || '',
      gpp: gppConsent?.gppString || '',
      gpp_sid: gppConsent?.applicableSections?.join(',') || '',
      us_privacy: uspConsent || '',
    });
    // gdprApplies may still be unknown (undefined) when syncs are
    // requested. Only assert 0/1 when the CMP has actually said so; an
    // absent gdpr param lets the sync endpoint treat applicability as
    // undetermined instead of as "does not apply".
    if (typeof gdprConsent?.gdprApplies === 'boolean') {
      params.set('gdpr', gdprConsent.gdprApplies ? '1' : '0');
    }
    return [{
      type: 'iframe',
      url: `${USER_SYNC_ENDPOINT}?${params.toString()}`,
    }];
  },
};

registerBidder(spec);
