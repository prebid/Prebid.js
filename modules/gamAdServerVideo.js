/**
 * This module adds [GAM support]{@link https://www.doubleclickbygoogle.com/} for Video to Prebid.
 */

import { getSignals } from '../libraries/gptUtils/gptUtils.js';
import { registerVideoSupport } from '../src/adServerManager.js';
import { getPPID } from '../src/adserver.js';
import { auctionManager } from '../src/auctionManager.js';
import { config } from '../src/config.js';
import { EVENTS } from '../src/constants.js';
import * as events from '../src/events.js';
import { getUnredactedRefererInfo } from '../src/refererDetection.js';
import { targeting } from '../src/targeting.js';
import { DEFAULT_GAM_PARAMS, GAM_ENDPOINT, gdprParams, gppParams } from '../libraries/gamUtils/gamUtils.js';
import { buildUrl, isEmpty, isNumber, logError, logWarn, parseSizesInput, parseUrl } from '../src/utils.js';
import { vastLocalCache } from '../src/videoCache.js';
import { qualifiedFetcherFactory } from '../src/ajax.js';
import XMLUtil from '../libraries/xmlUtils/xmlUtils.js';

import { getGlobalVarName } from '../src/buildOptions.js';
import { gppDataHandler, uspDataHandler } from '../src/consentHandler.js';
import { getHomePage } from '../src/activities/redactor.js';
import { isActivityAllowed } from '../src/activities/rules.js';
import { activityParams } from '../src/activities/activityParams.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from '../src/activities/activities.js';
import { MODULE_TYPE_PREBID } from '../src/activities/modules.js';

const MODULE_NAME = 'gamAdServerVideo';
const fetch = qualifiedFetcherFactory(MODULE_TYPE_PREBID, MODULE_NAME);

/**
 * @typedef {import('./gamAdServerVideo.d.ts').GamVideoOptions} GamVideoOptions
 */

export const dep = {
  ri: getUnredactedRefererInfo
};

export const VAST_TAG_URI_TAGNAME = 'VASTAdTagURI';

/**
 * Merge all the bid data and publisher-supplied options into a single URL, and then return it.
 *
 * @see [The DFP API]{@link https://support.google.com/dfp_premium/answer/1068325?hl=en#env} for details.
 *
 * @param {GamVideoOptions} options Options which should be used to construct the URL.
 *
 * @return {string} A URL which calls DFP, letting options.bid
 *   (or the auction's winning bid for this adUnit, if undefined) compete alongside the rest of the
 *   demand in DFP.
 */
export function buildGamVideoUrl(options) {
  if (!options.params && !options.url) {
    logError(`A params object or a url is required to use ${getGlobalVarName()}.adServers.gam.buildVideoUrl`);
    return;
  }

  const adUnit = options.adUnit;
  const bid = options.bid || targeting.getWinningBids(adUnit.code)[0];

  let urlComponents = {};

  if (options.url) {
    // when both `url` and `params` are given, parsed url will be overwriten
    // with any matching param components
    urlComponents = parseUrl(options.url, { noDecodeWholeURL: true });

    if (isEmpty(options.params)) {
      return buildUrlFromAdserverUrlComponents(urlComponents, bid, options);
    }
  }

  const derivedParams = {
    correlator: Date.now(),
    sz: parseSizesInput(adUnit?.mediaTypes?.video?.playerSize).join('|'),
  };

  const urlSearchComponent = urlComponents.search;
  const urlSzParam = urlSearchComponent && urlSearchComponent.sz;
  if (urlSzParam) {
    derivedParams.sz = urlSzParam + '|' + derivedParams.sz;
  }

  const encodedCustomParams = getCustParams(bid, options, urlSearchComponent && urlSearchComponent.cust_params);

  const queryParams = Object.assign({},
    DEFAULT_GAM_PARAMS,
    urlComponents.search,
    derivedParams,
    options.params,
    { cust_params: encodedCustomParams },
    gdprParams(),
    gppParams()
  );

  // The IMA player adds usp info, but not gpp info
  // For cases where the CMP only exposes gpp but not usp,
  // it is better to derive an usp string from the gpp info and include it in the url
  if (window.google?.ima) {
    const usPrivacy = uspDataHandler.getConsentData?.();
    const gpp = gppDataHandler.getConsentData?.();

    if (!usPrivacy && gpp) {
      // Extract an usPrivacy string from the GPP string if possible
      const uspFromGpp = retrieveUspInfoFromGpp(gpp);
      if (uspFromGpp) {
        queryParams['us_privacy'] = uspFromGpp;
      }
    }
  }

  // url and description_url given in the ad server url or in params are kept; Prebid fills in the page URL otherwise
  if (!queryParams.url) { queryParams.url = encodeURIComponent(getPageUrl(location.href)); }
  const descriptionUrl = getDescriptionUrl(bid, { search: queryParams }, 'search');
  if (descriptionUrl) { queryParams.description_url = descriptionUrl; }

  if (!queryParams.ppid) {
    const ppid = getPPID();
    if (ppid != null) {
      queryParams.ppid = ppid;
    }
  }

  const video = options.adUnit?.mediaTypes?.video;
  Object.entries({
    plcmt: () => video?.plcmt,
    min_ad_duration: () => isNumber(video?.minduration) ? video.minduration * 1000 : null,
    max_ad_duration: () => isNumber(video?.maxduration) ? video.maxduration * 1000 : null,
    vpos() {
      const startdelay = video?.startdelay;
      if (isNumber(startdelay)) {
        if (startdelay === -2) return 'postroll';
        if (startdelay === -1 || startdelay > 0) return 'midroll';
        return 'preroll';
      }
    },
    vconp: () => Array.isArray(video?.playbackmethod) && video.playbackmethod.some(m => m === 7) ? '2' : undefined,
    vpa() {
      // playbackmethod = 3 is play on click; 1, 2, 4, 5, 6 are autoplay
      if (Array.isArray(video?.playbackmethod)) {
        const click = video.playbackmethod.some(m => m === 3);
        const auto = video.playbackmethod.some(m => [1, 2, 4, 5, 6].includes(m));
        if (click && !auto) return 'click';
        if (auto && !click) return 'auto';
      }
    },
    vpmute() {
      // playbackmethod = 2, 6 are muted; 1, 3, 4, 5 are not
      if (Array.isArray(video?.playbackmethod)) {
        const muted = video.playbackmethod.some(m => [2, 6].includes(m));
        const talkie = video.playbackmethod.some(m => [1, 3, 4, 5].includes(m));
        if (muted && !talkie) return '1';
        if (talkie && !muted) return '0';
      }
    }
  }).forEach(([param, getter]) => {
    if (!queryParams.hasOwnProperty(param)) {
      const val = getter();
      if (val != null) {
        queryParams[param] = val;
      }
    }
  });
  const fpd = auctionManager.index.getBidRequest(options.bid || {})?.ortb2 ??
    auctionManager.index.getAuction(options.bid || {})?.getFPD()?.global;

  const signals = getSignals(fpd);

  if (signals.length) {
    queryParams.ppsj = btoa(JSON.stringify({
      PublisherProvidedTaxonomySignals: signals
    }));
  }

  replacePageUrlMacro(queryParams);
  return buildUrl(Object.assign({}, GAM_ENDPOINT, urlComponents, { search: queryParams }));
}

/**
 * Builds a video url from a base dfp video url and a winning bid, appending
 * Prebid-specific key-values.
 * @param {Object} components base video adserver url parsed into components object
 * @param {Object} bid winning bid object to append parameters from
 * @param {Object} options Options which should be used to construct the URL (used for custom params).
 * @return {string} video url
 */
function buildUrlFromAdserverUrlComponents(components, bid, options) {
  const descriptionUrl = getDescriptionUrl(bid, components, 'search');
  if (descriptionUrl) {
    components.search.description_url = descriptionUrl;
  }

  components.search.cust_params = getCustParams(bid, options, components.search.cust_params);
  replacePageUrlMacro(components.search);
  return buildUrl(components);
}

/**
 * Returns the encoded vast url if it exists on a bid object, only if prebid-cache
 * is disabled, and description_url is not already set on a given input
 * @param {Object} bid object to check for vast url
 * @param {Object} components the object to check that description_url is NOT set on
 * @param {string} prop the property of components that would contain description_url
 * @return {string | undefined} The encoded vast url if it exists, or undefined
 */
function getDescriptionUrl(bid, components, prop) {
  return components?.[prop]?.description_url || encodeURIComponent(getPageUrl(dep.ri().page));
}

/**
 * True if the `transmitPageDetail` activity is denied to this module (as `pageDetail` config or an
 * `allowActivities` rule can do).
 */
function useHomePage() {
  return !isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, activityParams(MODULE_TYPE_PREBID, MODULE_NAME));
}

/**
 * The site's home page instead of `url` when `useHomePage()` is true.
 */
function getPageUrl(url) {
  return useHomePage() ? (getHomePage(dep.ri().page) ?? getHomePage(url) ?? '') : url;
}

const PAGE_URL_MACRO = /__page-url__/g;

/**
 * When `useHomePage()` is true, replaces the IMA `__page-url__` macro, which the IMA SDK expands to the full page
 * URL, with the site's home page in every query param (including `url` and `description_url`), whether it comes
 * from `options.params` or from the query string of `options.url`. Explicit URLs the publisher supplies are left
 * as given. The home page is URI-encoded once, as for the URLs Prebid derives; query params are not encoded again
 * when the URL is built. `encodeURIComponent` leaves the macro unchanged, so its encoded form is the same string.
 * @param {Object} search query params, modified in place
 */
function replacePageUrlMacro(search) {
  if (!useHomePage()) return;
  const homePage = encodeURIComponent(getPageUrl(location.href));
  Object.entries(search).forEach(([param, value]) => {
    if (typeof value === 'string') {
      search[param] = value.replace(PAGE_URL_MACRO, homePage);
    } else if (Array.isArray(value)) {
      search[param] = value.map(v => typeof v === 'string' ? v.replace(PAGE_URL_MACRO, homePage) : v);
    }
  });
}

/**
 * Returns the encoded `cust_params` from the bid.adserverTargeting and adds the `hb_uuid`, and `hb_cache_id`. Optionally the options.params.cust_params
 * @param {Object} bid
 * @param {Object} options this is the options passed in from the `buildGamVideoUrl` function
 * @return {Object} Encoded key value pairs for cust_params
 */
function getCustParams(bid, options, urlCustParams) {
  const adserverTargeting = (bid && bid.adserverTargeting) || {};

  let allTargetingData = {};
  const adUnit = options && options.adUnit;
  if (adUnit) {
    const allTargeting = targeting.getAllTargeting(adUnit.code);
    allTargetingData = (allTargeting) ? allTargeting[adUnit.code] : {};
  }

  const prebidTargetingSet = Object.assign({},
    // Why are we adding standard keys here ? Refer https://github.com/prebid/Prebid.js/issues/3664
    { hb_uuid: bid && bid.videoCacheKey },
    // hb_cache_id became optional in prebid 5.0 after 4.x enabled the concept of optional keys. Discussion led to reversing the prior expectation of deprecating hb_uuid
    { hb_cache_id: bid && bid.videoCacheKey },
    allTargetingData,
    adserverTargeting,
  );

  // TODO: WTF is this? just firing random events, guessing at the argument, hoping noone notices?
  events.emit(EVENTS.SET_TARGETING, { [adUnit.code]: prebidTargetingSet });

  // merge the prebid + publisher targeting sets
  const publisherTargetingSet = options?.params?.cust_params;
  const targetingSet = Object.assign({}, prebidTargetingSet, publisherTargetingSet);
  let encodedParams = encodeURIComponent(
    Object.entries(targetingSet)
      // arrays should be comma separated - https://support.google.com/admanager/answer/1080597?sjid=507182241587626931-NC
      .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(',') : value}`)
      .join('&')
  );

  if (urlCustParams) {
    encodedParams = urlCustParams + '%26' + encodedParams;
  }

  return encodedParams;
}

async function getVastForLocallyCachedBids(gamVastWrapper, localCacheMap) {
  try {
    const xmlUtil = XMLUtil();
    const xmlDoc = xmlUtil.parse(gamVastWrapper);
    const vastAdTagUriElement = xmlDoc.querySelectorAll(VAST_TAG_URI_TAGNAME)[0];

    if (!vastAdTagUriElement || !vastAdTagUriElement.textContent) {
      return gamVastWrapper;
    }

    const uuidExp = new RegExp(`[A-Fa-f0-9]{8}-(?:[A-Fa-f0-9]{4}-){3}[A-Fa-f0-9]{12}`, 'gi');
    const matchResult = Array.from(vastAdTagUriElement.textContent.matchAll(uuidExp));
    const uuidCandidates = matchResult
      .map(([uuid]) => uuid)
      .filter(uuid => localCacheMap.has(uuid));

    if (uuidCandidates.length !== 1) {
      logWarn(`Unable to determine unique uuid in ${VAST_TAG_URI_TAGNAME}`);
      return gamVastWrapper;
    }
    const uuid = uuidCandidates[0];

    const blobUrl = localCacheMap.get(uuid);
    const base64BlobContent = await getBase64BlobContent(blobUrl);
    const cdata = xmlDoc.createCDATASection(base64BlobContent);
    vastAdTagUriElement.textContent = '';
    vastAdTagUriElement.appendChild(cdata);
    return xmlUtil.serialize(xmlDoc);
  } catch (error) {
    logWarn('Unable to process xml', error);
    return gamVastWrapper;
  }
};
/**
 * @param {GamVideoOptions} options
 */
export async function getVastXml(options, localCacheMap = vastLocalCache) {
  let vastUrl = buildGamVideoUrl(options);

  const adUnit = options.adUnit;
  const video = adUnit?.mediaTypes?.video;
  const sdkApis = (video?.api || []).join(',');
  const usPrivacy = uspDataHandler.getConsentData?.();
  // Adding parameters required by ima
  if (config.getConfig('cache.useLocal') && window.google?.ima) {
    vastUrl = new URL(vastUrl);
    const imaSdkVersion = `h.${window.google.ima.VERSION}`;
    vastUrl.searchParams.set('omid_p', `Google1/${imaSdkVersion}`);
    vastUrl.searchParams.set('sdkv', imaSdkVersion);
    if (sdkApis) {
      vastUrl.searchParams.set('sdk_apis', sdkApis);
    }
    if (usPrivacy) {
      vastUrl.searchParams.set('us_privacy', usPrivacy);
    }
    vastUrl = vastUrl.toString();
  }

  const response = await fetch(vastUrl, { credentials: 'same-origin' });
  if (!response.ok) {
    throw new Error('Unable to fetch GAM VAST wrapper');
  }

  const gamVastWrapper = await response.text();

  if (config.getConfig('cache.useLocal')) {
    const vastXml = await getVastForLocallyCachedBids(gamVastWrapper, localCacheMap);
    return vastXml;
  }

  return gamVastWrapper;
}
/**
 * Extract a US Privacy string from the GPP data
 */
function retrieveUspInfoFromGpp(gpp) {
  if (!gpp) {
    return undefined;
  }
  const parsedSections = gpp.gppData?.parsedSections;
  if (parsedSections) {
    if (parsedSections.uspv1) {
      const usp = parsedSections.uspv1;
      return `${usp.Version}${usp.Notice}${usp.OptOutSale}${usp.LspaCovered}`;
    } else {
      let saleOptOut;
      let saleOptOutNotice;
      Object.values(parsedSections).forEach(parsedSection => {
        (Array.isArray(parsedSection) ? parsedSection : [parsedSection]).forEach(ps => {
          const sectionSaleOptOut = ps.SaleOptOut;
          const sectionSaleOptOutNotice = ps.SaleOptOutNotice;
          if (saleOptOut === undefined && saleOptOutNotice === undefined && sectionSaleOptOut != null && sectionSaleOptOutNotice != null) {
            saleOptOut = sectionSaleOptOut;
            saleOptOutNotice = sectionSaleOptOutNotice;
          }
        });
      });
      if (saleOptOut !== undefined && saleOptOutNotice !== undefined) {
        const uspOptOutSale = saleOptOut === 0 ? '-' : saleOptOut === 1 ? 'Y' : 'N';
        const uspOptOutNotice = saleOptOutNotice === 0 ? '-' : saleOptOutNotice === 1 ? 'Y' : 'N';
        const uspLspa = uspOptOutSale === '-' && uspOptOutNotice === '-' ? '-' : 'Y';
        return `1${uspOptOutNotice}${uspOptOutSale}${uspLspa}`;
      }
    }
  }
  return undefined;
}

export async function getBase64BlobContent(blobUrl) {
  const response = await fetch(blobUrl, { credentials: 'same-origin' });
  if (!response.ok) {
    logError('Unable to fetch blob');
    throw new Error('Blob not found');
  }
  // Mechanism to handle cases where VAST tags are fetched
  // from a context where the blob resource is not accessible.
  // like IMA SDK iframe
  const blobContent = await response.text();
  // btoa only accepts Latin-1, so encode as UTF-8 bytes first.
  const utf8Bytes = new TextEncoder().encode(blobContent);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < utf8Bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...utf8Bytes.subarray(i, i + chunkSize));
  }
  const dataUrl = `data://text/xml;charset=utf-8;base64,${btoa(binary)}`;
  return dataUrl;
}

export { buildGamVideoUrl as buildDfpVideoUrl };

registerVideoSupport('gam', {
  buildVideoUrl: buildGamVideoUrl,
  getVastXml
});
