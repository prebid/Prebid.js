import {
  deepAccess,
  deepClone,
  deepSetValue,
  generateUUID,
  getWinDimensions,
  isArray,
  isFn,
  isGptPubadsDefined,
  isInteger,
  isPlainObject,
  logWarn,
  parseSizesInput,
  createTrackPixelHtml,
  replaceAuctionPrice,
} from "../src/utils.js";
import { registerBidder } from "../src/adapters/bidderFactory.js";
import { getStorageManager } from "../src/storageManager.js";
import { parseDomain } from "../src/refererDetection.js";
import { BANNER, VIDEO } from "../src/mediaTypes.js";
import { isSlotMatchingAdUnitCode } from "../libraries/gptUtils/gptUtils.js";
import { getBoundingClientRect } from "../libraries/boundingClientRect/boundingClientRect.js";
import { percentInView } from "../libraries/percentInView/percentInView.js";
import { getUserSyncParams } from "../libraries/userSyncUtils/userSyncUtils.js";
import { convertCurrency } from "../libraries/currencyUtils/currency.js";
import { isActivityAllowed } from "../src/activities/rules.js";
import { activityParams } from "../src/activities/activityParams.js";
import { MODULE_TYPE_BIDDER } from "../src/activities/modules.js";
import {
  ACTIVITY_TRANSMIT_EIDS,
  ACTIVITY_TRANSMIT_UFPD,
} from "../src/activities/activities.js";

/**
 * @typedef {import('../src/adapters/bidderFactory.js').BidRequest} BidRequest
 * @typedef {import('./caminoBidAdapter.d.ts').CaminoBidderParams} CaminoBidderParams
 * @typedef {BidRequest & { params: CaminoBidderParams }} CaminoBidRequest
 */

const BIDDER_CODE = "camino";
const GVLID = 1670;
const CURRENCY = "USD";
const TTL = 300;

const SESSION_STORAGE_KEY = "camino_sid";
const storage = getStorageManager({ bidderCode: BIDDER_CODE });
let pageAuctions = 0; // auctions run during this page view

// OpenRTB video fields forwarded from mediaTypes.video. Prebid-specific
// fields (context, playerSize) are translated instead of forwarded.
const VIDEO_PARAMS = [
  "mimes",
  "minduration",
  "maxduration",
  "placement",
  "plcmt",
  "protocols",
  "startdelay",
  "skip",
  "skipafter",
  "minbitrate",
  "maxbitrate",
  "delivery",
  "playbackmethod",
  "api",
  "linearity",
  "pos",
];

const BID_URL = "https://rtb.cmngrp.com/auction/open";
const SYNC_IFRAME_URL = "https://rtb.cmngrp.com/sync/frame";
const SYNC_IMAGE_URL = "https://rtb.cmngrp.com/sync/pixel";

export const spec = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  disclosureURL: "local://modules/caminoBidAdapterDisclosure.json",
  supportedMediaTypes: [BANNER, VIDEO],

  /**
   * @param {CaminoBidRequest} bid
   */
  isBidRequestValid(bid) {
    if (!deepAccess(bid, "params.publisherId")) {
      return false;
    }
    const banner = deepAccess(bid, "mediaTypes.banner");
    if (banner && (!isArray(banner.sizes) || !bannerFormats(bid).length)) {
      return false;
    }
    const video = deepAccess(bid, "mediaTypes.video");
    if (video && !isVideoComplete(video)) {
      // A banner+video ad unit still bids with its banner part.
      return !!banner;
    }
    return true;
  },

  /**
   * @param {CaminoBidRequest[]} bidRequests
   */
  buildRequests(bidRequests, bidderRequest) {
    // One request per Camino account: the endpoint keys floors, revenue share
    // and the schain on site.publisher.id, which holds a single account.
    const accounts = new Map();
    bidRequests.forEach((bid) => {
      const publisherId = String(bid.params.publisherId);
      accounts.set(publisherId, [...(accounts.get(publisherId) || []), bid]);
    });
    const session = buildSession(bidderRequest?.bidderCode);
    return [...accounts.values()].map((bids) =>
      buildRequest(bids, bidderRequest, session),
    );
  },

  interpretResponse(serverResponse) {
    const body = serverResponse?.body;
    if (!body || !isArray(body.seatbid)) {
      return [];
    }
    return body.seatbid
      .filter((seat) => isArray(seat.bid))
      .flatMap((seat) => seat.bid.map((bid) => toBidResponse(bid, body.cur)));
  },

  getUserSyncs(
    syncOptions,
    serverResponses,
    gdprConsent,
    uspConsent,
    gppConsent,
    coppa,
  ) {
    const params = getUserSyncParams(gdprConsent, uspConsent, gppConsent);
    // The sync is a separate call from the auction, so regs.coppa does not
    // reach it: flag child-directed traffic on the sync URL too.
    if (coppa) {
      params.coppa = 1;
    }
    // Forward the localStorage session id so the sync hub can map it to the
    // camino_uid cookie. The bid request carries that cookie where third-party
    // cookies are allowed; where they are blocked (Safari), this alias is how
    // buyeruids synced here are found at bid time.
    // For an alias, core calls this on a copy of the spec whose code is the alias.
    const sid = readSessionID(this?.code);
    if (sid) {
      params.sid = sid;
    }
    const qs = new URLSearchParams(params).toString();
    if (syncOptions.iframeEnabled) {
      return [
        {
          type: "iframe",
          url: qs ? `${SYNC_IFRAME_URL}?${qs}` : SYNC_IFRAME_URL,
        },
      ];
    }
    if (syncOptions.pixelEnabled) {
      return [
        {
          type: "image",
          url: qs ? `${SYNC_IMAGE_URL}?${qs}` : SYNC_IMAGE_URL,
        },
      ];
    }
    return [];
  },
};

// buildRequest builds the request for the bids of one Camino account.
function buildRequest(bidRequests, bidderRequest, session) {
  const ortb = {
    id: bidderRequest?.bidderRequestId,
    imp: bidRequests.map(buildImp),
    site: buildSite(bidRequests, bidderRequest),
    device: deepAccess(bidderRequest, "ortb2.device"),
    tmax: bidderRequest?.timeout,
    ext: { session },
  };

  // The publisher's block lists, forwarded as set.
  ["bcat", "badv", "bapp"].forEach((field) => {
    const value = deepAccess(bidderRequest, `ortb2.${field}`);
    if (value) {
      ortb[field] = value;
    }
  });

  // Starts from the publisher's ortb2.regs (coppa, gpp, gpp_sid, ext.gpc,
  // ext.dsa, ...), with the consent modules' values set on top.
  const regs = deepClone(deepAccess(bidderRequest, "ortb2.regs") || {});
  const gdpr = bidderRequest?.gdprConsent;
  if (gdpr) {
    deepSetValue(regs, "ext.gdpr", gdpr.gdprApplies ? 1 : 0);
  }
  if (bidderRequest?.uspConsent) {
    deepSetValue(regs, "ext.us_privacy", bidderRequest.uspConsent);
  }
  // GPP goes in the OpenRTB 2.6 fields regs.gpp and regs.gpp_sid.
  const gpp = deepAccess(bidderRequest, "gppConsent.gppString");
  if (gpp) {
    regs.gpp = gpp;
    const sid = deepAccess(bidderRequest, "gppConsent.applicableSections");
    if (sid) {
      regs.gpp_sid = sid;
    }
  }
  if (Object.keys(regs).length) {
    ortb.regs = regs;
  }

  // A copy of the publisher's ortb2.user: the consent string and eids set
  // below stay out of bidderRequest, which every account's request reads.
  const user = deepClone(deepAccess(bidderRequest, "ortb2.user") || {});
  if (gdpr?.consentString) {
    deepSetValue(user, "ext.consent", gdpr.consentString);
  }
  const eids = bidRequests[0].userIdAsEids;
  if (isArray(eids) && eids.length) {
    deepSetValue(user, "ext.eids", eids);
  }
  if (Object.keys(user).length) {
    ortb.user = user;
  }

  const schain = deepAccess(bidRequests[0], "ortb2.source.ext.schain");
  if (schain) {
    deepSetValue(ortb, "source.ext.schain", schain);
  }

  return {
    method: "POST",
    url: BID_URL,
    data: JSON.stringify(ortb),
  };
}

function buildImp(bidRequest) {
  // Starts from the publisher's impression-level OpenRTB data (gpid, battr,
  // ...). Its media objects are only taken for the format this imp is sent as.
  const { banner: ortbBanner, video: ortbVideo, ...ortbImp } = deepClone(
    bidRequest.ortb2Imp || {},
  );
  const imp = {
    ...ortbImp,
    id: bidRequest.bidId,
    tagid: String(bidRequest.adUnitCode),
    ext: {
      ...ortbImp.ext,
      // Prebid frequency counters for this ad unit during the page view
      bidRequestCount: bidRequest.bidRequestsCount || 0,
      bidderRequestCount: bidRequest.bidderRequestsCount || 0,
      bidderWinCount: bidRequest.bidderWinsCount || 0,
    },
  };

  const placementId = deepAccess(bidRequest, "params.placementId");
  if (placementId) {
    imp.ext.placementId = String(placementId);
  }

  // One media type per imp: the bidder only runs the VPAID slideshow on
  // video-only imps. A banner+video ad unit sends its banner.
  const video = deepAccess(bidRequest, "mediaTypes.video");
  let mediaType;
  let sizes;
  if (video && !deepAccess(bidRequest, "mediaTypes.banner")) {
    imp.video = { ...ortbVideo, ...buildVideo(video) };
    mediaType = VIDEO;
    sizes = [[imp.video.w, imp.video.h]];
  } else {
    const format = bannerFormats(bidRequest);
    imp.banner = {
      ...ortbBanner,
      format,
      ext: {
        ...ortbBanner?.ext,
        ...measureSlot(bidRequest.adUnitCode, format[0]),
      },
    };
    // Page position is read from mediaTypes.banner.pos, with the publisher's
    // ortb2Imp.banner.pos (already spread above) as the fallback.
    const pos = deepAccess(bidRequest, "mediaTypes.banner.pos");
    if (pos != null) {
      imp.banner.pos = pos;
    }
    mediaType = BANNER;
    sizes = format.map((size) => [size.w, size.h]);
  }

  const floor = resolveFloor(bidRequest, mediaType, sizes);
  if (floor != null) {
    imp.bidfloor = floor;
    imp.bidfloorcur = CURRENCY;
  } else {
    inheritedFloorToUSD(imp, bidRequest.adUnitCode);
  }

  return imp;
}

// The endpoint reads imp.bidfloor as USD whatever bidfloorcur says, so a floor
// inherited from the publisher's ortb2Imp in another currency is restated in
// USD (through the Currency module). When it cannot be, the floor is dropped:
// sent unconverted it would be read as a USD amount and misprice the imp.
function inheritedFloorToUSD(imp, adUnitCode) {
  const currency = String(imp.bidfloorcur || CURRENCY).toUpperCase();
  if (!(imp.bidfloor > 0) || currency === CURRENCY) {
    return;
  }
  let floor;
  try {
    floor = convertCurrency(imp.bidfloor, currency, CURRENCY, false);
  } catch (e) {
    // no Currency module, or no rate for this currency
  }
  if (floor > 0) {
    imp.bidfloor = floor;
    imp.bidfloorcur = CURRENCY;
  } else {
    logWarn(
      `camino: dropped the ortb2Imp floor of ${adUnitCode}, it is in ${currency} and cannot be converted to ${CURRENCY}`,
    );
    delete imp.bidfloor;
    delete imp.bidfloorcur;
  }
}

// The video fields Camino needs to request video. Type checks on the rest of
// mediaTypes.video are left to Prebid core.
function isVideoComplete(video) {
  return (
    isArray(video.playerSize) &&
    !!video.context &&
    isArray(video.mimes) &&
    video.mimes.length > 0 &&
    isArray(video.protocols) &&
    video.protocols.length > 0
  );
}

function buildVideo(video) {
  const ortbVideo = {};
  VIDEO_PARAMS.forEach((param) => {
    if (video[param] != null) {
      ortbVideo[param] = video[param];
    }
  });

  const size = isArray(video.playerSize[0])
    ? video.playerSize[0]
    : video.playerSize;
  ortbVideo.w = parseInt(size[0], 10);
  ortbVideo.h = parseInt(size[1], 10);

  ortbVideo.plcmt = ortbVideo.plcmt ?? 2;
  if (video.context === "instream" && ortbVideo.startdelay == null) {
    ortbVideo.startdelay = 0;
  }

  return ortbVideo;
}

// The session id is a stable browser identifier, so it is used only when the
// publisher lets identifiers and user data reach Camino and storage is allowed.
// Core's redaction does not cover it: it rides in ext.session and on the sync
// URL, not in the standard user fields. bidderCode is the code the adapter
// runs under, so rules a publisher sets for an alias of Camino apply.
function sessionIDAllowed(bidderCode) {
  const params = activityParams(MODULE_TYPE_BIDDER, bidderCode || BIDDER_CODE);
  return (
    isActivityAllowed(ACTIVITY_TRANSMIT_EIDS, params) &&
    isActivityAllowed(ACTIVITY_TRANSMIT_UFPD, params) &&
    storage.localStorageIsEnabled()
  );
}

// readSessionID returns the persisted session id without generating one. Used by
// getUserSyncs (syncs fire after the auction, so buildSession has already stored
// it); returns '' when the id may not be used or no id exists yet.
function readSessionID(bidderCode) {
  try {
    if (sessionIDAllowed(bidderCode)) {
      return storage.getDataFromLocalStorage(SESSION_STORAGE_KEY) || "";
    }
  } catch (e) {
    // storage unavailable
  }
  return "";
}

// Session signals: refreshCount is how many auctions this page view already
// ran (0 on the first), and id is a session id persisted in localStorage via
// Prebid's consent-gated storage manager (omitted when it may not be used).
function buildSession(bidderCode) {
  const session = { refreshCount: pageAuctions++ };
  try {
    if (sessionIDAllowed(bidderCode)) {
      let id = storage.getDataFromLocalStorage(SESSION_STORAGE_KEY);
      if (!id) {
        id = generateUUID();
        storage.setDataInLocalStorage(SESSION_STORAGE_KEY, id);
      }
      session.id = id;
    }
  } catch (e) {
    // no session id
  }
  return session;
}

function buildSite(bidRequests, bidderRequest) {
  // Starts from the publisher's ortb2.site (content, cat, keywords, ...). The
  // publisherId param replaces only publisher.id: it is the Camino-issued
  // account id, not the id other platforms put in ortb2.site.publisher.id.
  // The publisher's site.page wins over the detected one. The domain is that
  // page's host with any www. kept, as in refererInfo.domain: the endpoint keys
  // domain config on it, while Prebid's ortb2.site.domain drops the www.
  const referer = bidderRequest?.refererInfo || {};
  const site = deepClone(deepAccess(bidderRequest, "ortb2.site") || {});
  site.page = site.page || referer.page;
  site.domain = (site.page && parseDomain(site.page)) || referer.domain;
  const publisherId = deepAccess(bidRequests[0], "params.publisherId");
  if (publisherId) {
    site.publisher = { ...site.publisher, id: String(publisherId) };
  }
  return site;
}

// The banner's fixed sizes. The publisher's ortb2Imp.banner.format wins when
// set; its ratio-only entries are dropped, since Prebid stands in placeholder
// sizes such as [[16, 9]] for them and the endpoint serves fixed sizes only.
function bannerFormats(bidRequest) {
  const format = deepAccess(bidRequest, "ortb2Imp.banner.format");
  if (isArray(format)) {
    return format.filter((f) => f.w > 0 && f.h > 0);
  }
  const sizes =
    deepAccess(bidRequest, "mediaTypes.banner.sizes") || bidRequest.sizes;
  return parseSizesInput(sizes).map((size) => {
    const [w, h] = size.split("x");
    return { w: parseInt(w, 10), h: parseInt(h, 10) };
  });
}

// Visibility signals for the ad slot:
// - viewability: percentage of the slot currently in view (0 when the tab is hidden)
// - scrollOffset: pixels the user still has to scroll before the slot enters
//   the viewport (0 when it is already in or above view)
// Both are 'na' when the slot can't be measured (no element, cross-origin iframe).
function measureSlot(adUnitCode, size) {
  try {
    const element = findSlotElement(adUnitCode);
    if (!element) {
      return { viewability: "na", scrollOffset: "na" };
    }
    return {
      viewability:
        document.visibilityState === "visible"
          ? Math.round(percentInView(element, size))
          : 0,
      scrollOffset: Math.max(
        0,
        Math.round(
          getBoundingClientRect(element).top - getWinDimensions().innerHeight,
        ),
      ),
    };
  } catch (e) {
    return { viewability: "na", scrollOffset: "na" };
  }
}

// The slot div by ad unit code, falling back to the GPT slot mapping when the
// ad unit code is a GAM ad unit path rather than an element id.
function findSlotElement(adUnitCode) {
  const element = document.getElementById(adUnitCode);
  if (element || !isGptPubadsDefined()) {
    return element;
  }
  const slot = window.googletag
    .pubads()
    .getSlots()
    .find(isSlotMatchingAdUnitCode(adUnitCode));
  return slot ? document.getElementById(slot.getSlotElementId()) : null;
}

// Asks the Price Floors module for a floor per size and returns the lowest
// one, or null when the module is not active or has no rule for this imp.
function resolveFloor(bidRequest, mediaType, sizes) {
  if (!isFn(bidRequest.getFloor)) {
    return null;
  }
  const floors = sizes
    .map((size) => bidRequest.getFloor({ currency: CURRENCY, mediaType, size }))
    .filter(
      (floor) =>
        isPlainObject(floor) &&
        floor.currency === CURRENCY &&
        !isNaN(parseFloat(floor.floor)),
    )
    .map((floor) => parseFloat(floor.floor));
  return floors.length ? Math.min(...floors) : null;
}

// currency is the response's cur, USD when it has none.
function toBidResponse(bid, currency) {
  const mediaType = bid.mtype === 2 ? VIDEO : BANNER;
  const adm = replaceAuctionPrice(bid.adm, bid.price);
  const nurl = bid.nurl && replaceAuctionPrice(bid.nurl, bid.price);
  const response = {
    requestId: bid.impid,
    cpm: parseFloat(bid.price),
    currency: currency || CURRENCY,
    width: parseInt(bid.w, 10),
    height: parseInt(bid.h, 10),
    creativeId: bid.crid || bid.id,
    netRevenue: true,
    ttl: bid.exp || TTL,
    mediaType,
    meta: { advertiserDomains: bid.adomain || [] },
  };

  if (mediaType === VIDEO) {
    response.vastXml = adm;
    if (nurl) {
      response.vastImpUrl = nurl;
    }
    // OpenRTB 2.6 bid.dur: lets duration-aware players and adpod pick the ad by length.
    if (isInteger(bid.dur) && bid.dur > 0) {
      response.video = { durationSeconds: bid.dur };
    }
  } else {
    response.ad = nurl ? adm + createTrackPixelHtml(nurl) : adm;
  }

  return response;
}

registerBidder(spec);
