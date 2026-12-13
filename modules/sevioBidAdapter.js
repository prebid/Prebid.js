import * as utils from "../src/utils.js";
import { detectWalletsPresence } from "../libraries/cryptoUtils/wallets.js";
import { registerBidder } from "../src/adapters/bidderFactory.js";
import { parseDomain } from "../src/refererDetection.js";
import { BANNER, NATIVE } from "../src/mediaTypes.js";
import { config } from "../src/config.js";
import { getDomComplexity, getPageDescription, getPageTitle } from "../libraries/fpdUtils/pageInfo.js";
import { activityParams } from "../src/activities/activityParams.js";
import { MODULE_TYPE_BIDDER } from "../src/activities/modules.js";
import { getBrowserLanguage } from "../libraries/fpdUtils/deviceInfo.js";
import * as converter from '../libraries/ortbConverter/converter.js';
import { getWindowTop } from '../src/utils.js';

const PREBID_VERSION = '$prebid.version$';
const ADAPTER_VERSION = '1.0.2';
const ORTB = converter.ortbConverter({
  context: { ttl: 300 }
});
const BIDDER_CODE = "sevio";
const GVLID = `1393`;
const ENDPOINT_URL = "https://req.adx.ws/prebid";
const ACTION_METHOD = "POST";
const ADSHIELD_HEADER = "X-Adshield";

// getResponseHeader returns null for an absent header and "" for one sent without a value,
// so presence must be tested against null rather than by truthiness.
const hasResponseHeader = (serverResponse, name) => {
  try {
    return serverResponse?.headers?.get?.(name) != null;
  } catch (e) {
    return false;
  }
};

const detectAdType = (bid) =>
  (
    ["native", "banner"].find((t) => bid.mediaTypes?.[t]) || "unknown"
  ).toUpperCase();

const getReferrerInfo = (bidderRequest) => {
  return bidderRequest?.refererInfo?.page ?? '';
};

const isUsablePageUrl = (url) => typeof url === 'string' && /^https?:\/\//i.test(url);

const getPageUrl = (bidderRequest) => {
  const page = bidderRequest?.refererInfo?.page;

  if (isUsablePageUrl(page)) {
    return page;
  }

  // the top window's URL, only when Prebid reached the top (otherwise topmostLocation may be an intermediate frame's)
  const topWindowUrl = bidderRequest?.refererInfo?.reachedTop ? bidderRequest.refererInfo.topmostLocation : '';

  return isUsablePageUrl(topWindowUrl) ? topWindowUrl : '';
};

const isUsableDimension = (value) => typeof value === 'number' && isFinite(value) && value > 0;

const getScreenDimensions = (bidderRequest) => {
  const device = bidderRequest?.ortb2?.device;

  if (isUsableDimension(device?.w) && isUsableDimension(device?.h)) {
    return { width: device.w, height: device.h };
  }

  const { width, height } = utils.getWinDimensions().screen;

  return { width, height };
};

const getPageReferrer = (bidderRequest) => bidderRequest?.refererInfo?.ref ?? '';

const getPageDomain = (bidderRequest, pageUrl) => {
  return bidderRequest?.refererInfo?.domain || parseDomain(pageUrl) || '';
};

const isUsableLanguage = (value) => typeof value === 'string' && value.trim() !== '';

const getUserLanguage = (bidderRequest) => {
  const device = bidderRequest?.ortb2?.device;

  if (isUsableLanguage(device?.langb)) {
    return device.langb;
  }

  if (isUsableLanguage(device?.language)) {
    return device.language;
  }

  const browserLanguage = getBrowserLanguage();

  return isUsableLanguage(browserLanguage) ? browserLanguage : '';
};

const normalizeKeywords = (input) => {
  if (!input) return [];

  if (Array.isArray(input)) {
    return input.map(k => k.trim()).filter(Boolean);
  }

  if (typeof input === 'string') {
    return input
      .split(',')
      .map(k => k.trim())
      .filter(Boolean);
  }

  // Any other type → ignore
  return [];
};

function resolveDataType(asset) {
  if (typeof asset?.data?.type === 'number') {
    return asset.data.type;
  }

  if (typeof asset?.id === 'number') {
    return asset.id;
  }

  return null;
}

// Helper: resolve the "image type" for an asset
// Returns 1 (icon), 3 (image) or null if unknown
function resolveImageType(asset) {
  if (!asset) return null;

  // 1) explicit image type in the img block (preferred)
  if (typeof asset.img?.type === 'number') return asset.img.type;

  // 2) fallback to data.type (some bidders put the type here)
  if (typeof asset.data?.type === 'number') return asset.data.type;

  // 3) last resort: map legacy asset.id values to image types
  //    (13 -> icon, 14 -> image) — keep this mapping isolated here
  if (typeof asset.id === 'number') {
    if (asset.id === 13) return 1; // icon
    if (asset.id === 14) return 3; // image
  }

  return null;
}

const parseNativeAd = function (bid) {
  try {
    const nativeAd = JSON.parse(bid.ad);
    const native = {};

    nativeAd.assets?.forEach(asset => {
      if (asset.title?.text) {
        native.title = asset.title.text;
      }
      if (asset.data) {
        const value = asset.data.value;
        const type = resolveDataType(asset);
        switch (type) {
          case 1: if (value) native.sponsored = value; break;
          case 2: if (value) native.desc = value; break;
          case 3: if (value) native.rating = value; break;
          case 4: if (value) native.likes = value; break;
          case 5: if (value) native.downloads = value; break;
          case 6: if (value) native.price = value; break;
          case 7: if (value) native.saleprice = value; break;
          case 8: if (value) native.phone = value; break;
          case 9: if (value) native.address = value; break;
          case 10: if (value) native.desc2 = value; break;
          case 11: if (value) native.displayurl = value; break;
          case 12: if (value) native.ctatext = value; break;
          default: break;
        }
      }
      if (asset.img) {
        const { url, w = 0, h = 0 } = asset.img;
        const imgType = resolveImageType(asset);

        if (imgType === 1 && url) {
          native.icon = url;
          native.icon_width = w;
          native.icon_height = h;
        } else if (imgType === 3 && url) {
          native.image = url;
          native.image_width = w;
          native.image_height = h;
        }
      }
    });

    if (nativeAd.link?.url) {
      native.clickUrl = nativeAd.link.url;
    }

    const eventTrackers = nativeAd.eventtrackers || [];

    const impressionTrackers = eventTrackers
      .filter(tracker => tracker.event === 1)
      .map(tracker => tracker.url)
      .filter(Boolean);

    const viewableTrackers = eventTrackers
      .filter(tracker => tracker.event === 2)
      .map(tracker => tracker.url)
      .filter(Boolean);

    if (impressionTrackers.length) {
      native.impressionTrackers = impressionTrackers;
    }

    if (viewableTrackers.length) {
      native.viewableTrackers = viewableTrackers; // custom field
    }

    if (Array.isArray(nativeAd.link?.clicktrackers) && nativeAd.link.clicktrackers.length > 0) {
      native.clickTrackers = nativeAd.link.clicktrackers;
    }

    if (nativeAd.privacy?.url) native.privacyLink = nativeAd.privacy.url;
    if (nativeAd.privacy?.icon) native.privacyIcon = nativeAd.privacy.icon;

    return native;
  } catch (e) {
    utils.logWarn('Invalid native JSON', e);
    return null;
  }
};
export const spec = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  isBidRequestValid: function (bid) {
    if (!bid) {
      utils.logWarn(BIDDER_CODE, "Invalid bid", bid);

      return false;
    }

    if (!bid.params) {
      utils.logWarn(BIDDER_CODE, "bid.params is required");

      return false;
    }

    if (!bid.params.zone) {
      utils.logWarn(BIDDER_CODE, "bid.params.zone is required");

      return false;
    }

    return true;
  },

  buildRequests: function (bidRequests, bidderRequest) {
    const userSyncEnabled = config.getConfig("userSync.syncEnabled");
    const currencyConfig = config.getConfig('currency');
    const currency =
      currencyConfig?.adServerCurrency ||
      currencyConfig?.defaultCurrency ||
      null;
    // (!) that avoids top-level side effects (the thing that can stop registerBidder from running)
    const computeTTFB = (w = (typeof window !== 'undefined' ? window : undefined)) => {
      try {
        const wt = (() => { try { return (w && getWindowTop(w)) ?? w; } catch { return w; } })();
        const p = wt?.performance || wt?.webkitPerformance || wt?.msPerformance || wt?.mozPerformance;
        if (!p) return '';

        if (typeof p.getEntriesByType === 'function') {
          const nav = p.getEntriesByType('navigation')?.[0];
          if (nav?.responseStart > 0 && nav?.requestStart > 0) {
            return String(Math.round(nav.responseStart - nav.requestStart));
          }
        }

        const t = p.timing;
        if (t?.responseStart > 0 && t?.requestStart > 0) {
          return String(t.responseStart - t.requestStart);
        }

        return '';
      } catch {
        return '';
      }
    };

    // simple caching
    const getTTFBOnce = (() => {
      let cached = false;
      let done = false;
      return () => {
        if (done) return cached;
        done = true;
        cached = computeTTFB();
        return cached;
      };
    })();
    const ortbRequest = ORTB.toORTB({ bidderRequest, bidRequests });
    const pageUrl = getPageUrl(bidderRequest);
    const pageDomain = getPageDomain(bidderRequest, pageUrl);
    const userLanguage = getUserLanguage(bidderRequest);
    const screenDimensions = getScreenDimensions(bidderRequest);
    const pageReferer = getPageReferrer(bidderRequest);
    const pageDetailParams = activityParams(MODULE_TYPE_BIDDER, bidderRequest?.bidderCode || BIDDER_CODE);

    if (bidRequests.length === 0) {
      return [];
    }
    const gdpr = bidderRequest?.gdprConsent;
    const usp = bidderRequest?.uspConsent;
    const gpp = bidderRequest?.gppConsent;
    const gpc = String(bidderRequest?.ortb2?.regs?.ext?.gpc) === '1';
    const hasWallet = gpc ? 0 : detectWalletsPresence();

    return bidRequests.map((bidRequest) => {
      const isNative = detectAdType(bidRequest)?.toLowerCase() === 'native';
      const adSizes = bidRequest.mediaTypes?.banner?.sizes || bidRequest.mediaTypes?.native?.sizes || [];
      const formattedSizes = Array.isArray(adSizes)
        ? adSizes
          .filter(size => Array.isArray(size) && size.length === 2)
          .map(([width, height]) => ({ width, height }))
        : [];
      const originalAssets = bidRequest.mediaTypes?.native?.ortb?.assets || [];

      // convert icon to img type 1
      const processedAssets = originalAssets.map(asset => {
        if (asset.icon) {
          return {
            id: asset.id,
            required: asset.required || 0,
            img: {
              type: 1,
              w: asset.icon.w,
              h: asset.icon.h,
            }
          };
        }
        return asset;
      });

      const payload = {
        userLanguage,
        pageUrl,
        pageDomain,
        eids: (bidRequest.userIdAsEids || []).map(eid => ({
          source: eid.source,
          id: eid.uids?.[0]?.id
        })).filter(eid => eid.source && eid.id),
        ...(currency ? { currency } : {}),
        ads: [
          {
            sizes: formattedSizes,
            referenceId: bidRequest.params.referenceId,
            tagId: bidRequest.params.zone,
            type: detectAdType(bidRequest),
            ...(isNative && { nativeRequest: { ver: "1.2", assets: processedAssets || {} } })
          },
        ],
        keywords: {
          tokens: normalizeKeywords(
            ortbRequest?.site?.keywords ||
            bidRequest.params?.keywords
          )
        },
        privacy: {
          gpp: gpp?.gppString || "",
          tcfeu: gdpr?.consentString || "",
          usp: usp || "",
          gpc: gpc ? 1 : 0,
        },
        xPageUrl: pageUrl,
        wdb: hasWallet,
        externalRef: bidRequest.bidId,
        userSyncOption: userSyncEnabled === false || gpc ? "OFF" : "BIDDERS",
        referer: getReferrerInfo(bidderRequest),
        pageReferer,
        context: [{
          source: "title",
          text: getPageTitle(pageDetailParams).slice(0, 300)
        }, {
          source: "meta:description",
          text: getPageDescription(pageDetailParams).slice(0, 300)
        }],
        domComplexity: getDomComplexity(document),
        device: bidderRequest?.ortb2?.device || {},
        deviceWidth: screenDimensions.width,
        deviceHeight: screenDimensions.height,
        timeout: bidderRequest?.timeout,
        viewportHeight: utils.getWinDimensions().visualViewport.height,
        viewportWidth: utils.getWinDimensions().visualViewport.width,
        timeToFirstByte: getTTFBOnce(),
        ext: {
          ...(bidderRequest?.ortb2?.ext || {}),
          adapter_version: ADAPTER_VERSION,
          prebid_version: PREBID_VERSION
        }
      };

      const wrapperOn =
        typeof window !== "undefined" && window.sevio_wrapper === true;

      const url = wrapperOn
        ? `${ENDPOINT_URL}?wrapper=true`
        : ENDPOINT_URL;
      return {
        method: ACTION_METHOD,
        url,
        data: payload,
        bidRequest: bidRequests[0],
      };
    });
  },

  interpretResponse(serverResponse) {
    if (
      !serverResponse ||
      typeof serverResponse !== "object" ||
      !serverResponse.body ||
      typeof serverResponse.body !== "object" ||
      !Array.isArray(serverResponse.body.bids)
    ) {
      return [];
    }

    const bids = serverResponse.body.bids;
    const adshield = hasResponseHeader(serverResponse, ADSHIELD_HEADER) ? 1 : 0;

    bids.forEach((bid) => {
      if (bid && typeof bid === "object") {
        bid.bidder = BIDDER_CODE;
        bid.meta = { ...bid.meta, adshield };
        if ((bid.mediaType || '').toLowerCase() === 'native') {
          const native = parseNativeAd(bid);
          if (native) {
            bid.native = native;
          }
        }
      }
    });

    return bids;
  },
  onBidWon: function (bid) {},
  onBidderError: function (bidderError) {},
  getUserSyncs: function (syncOptions, serverResponses) {
    const syncs = [];

    if (syncOptions.pixelEnabled && serverResponses.length > 0) {
      serverResponses.forEach((response) => {
        if (response.body && response.body.userSyncs) {
          response.body.userSyncs.forEach((sync) => {
            if (sync.type === "image" && sync.url) {
              syncs.push({
                type: "image",
                url: sync.url,
              });
            } else if (sync.type === "iframe" && syncOptions.iframeEnabled) {
              syncs.push({
                type: "iframe",
                url: sync.url,
              });
            }
          });
        }
      });
    }

    return syncs;
  },
  onTimeout: function (timeoutData) {},
  supportedMediaTypes: [BANNER, NATIVE],
};

registerBidder(spec);
