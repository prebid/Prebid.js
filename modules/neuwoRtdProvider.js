/**
 * @module neuwoRtdProvider
 * @version 4.0.1
 * @author Grzegorz Malisz
 * @see {project-root-directory}/integrationExamples/gpt/neuwoRtdProvider_example.html for an example/testing page.
 * @see {project-root-directory}/test/spec/modules/neuwoRtdProvider_spec.js for unit tests.
 * @description
 * This module is a Prebid.js Real-Time Data (RTD) provider that integrates with the Neuwo Edge API.
 *
 * It sends the API token and the page URL to the Neuwo Edge API, which applies the publisher's settings from the
 * Neuwo portal, draws the enrichment share group and answers with ready-made OpenRTB 2 data. In the enriched group,
 * the module merges that data into the bid request's global ORTB2 fragments. It also sets the `neuwo_rtd_group`
 * ad server targeting key from the answer that served the auction. When the Neuwo page snippet has already asked
 * the Edge API about the page, the module adopts the snippet's answer from `window.neuwoRtd`, in its own frame or in
 * the same-origin top page, instead of asking again.
 *
 * @see {@link https://docs.prebid.org/dev-docs/add-rtd-submodule.html} for more information on development of Prebid.js RTD modules.
 * @see {@link https://docs.prebid.org/features/firstPartyData.html} for more information on Prebid.js First Party Data.
 * @see {@link https://www.neuwo.ai/} for more information on the Neuwo API.
 */

import { ajax } from "../src/ajax.js";
import { auctionManager } from "../src/auctionManager.js";
import { config } from "../src/config.js";
import { submodule } from "../src/hook.js";
import { detectReferer, getRefererInfo } from "../src/refererDetection.js";
import {
  deepAccess,
  deepClone,
  deepSetValue,
  generateUUID,
  getWindowSelf,
  getWindowTop,
  isArray,
  isPlainObject,
  isStr,
  logError,
  logInfo,
  logWarn,
  mergeDeep,
} from "../src/utils.js";

const MODULE_NAME = "NeuwoRTDModule";
const MODULE_VERSION = "4.0.1";
const SNIPPET_MAJOR = "4";

const API_PATH = /\/edge\/v2\/iab\/?$/;
const OLD_API_PATH = /\/edge\/v1\/iab\/?$/;

const ENRICHMENT_GROUP_KEY = "neuwo_rtd_group";
const ENRICHMENT_GROUPS = {
  ENRICHED: "enriched",
  BASELINE: "baseline",
};

const ORTB2_PATHS = [
  "site.cat",
  "site.sectioncat",
  "site.pagecat",
  "site.content.cat",
  "site.content.data",
  "user.data",
];

const MOVED_SETTINGS = [
  "iabContentTaxonomyVersion",
  "enableOrtb25Fields",
  "iabTaxonomyFilters",
  "stripAllQueryParams",
  "stripQueryParamsForDomains",
  "stripQueryParams",
  "stripFragments",
  "enrichmentShareSettings",
];

const URL_CLEANING_SETTINGS = [
  "stripAllQueryParams",
  "stripQueryParamsForDomains",
  "stripQueryParams",
  "stripFragments",
];

const MAX_CACHE_ENTRIES = 10;
const MAX_SERVED_AUCTIONS = 50;
let answerRequests = {};
const groupByAuction = new Map();
let checkedSnippets = new WeakSet();

/**
 * Clears the stored API requests, groups and checked page snippets. Primarily used for testing.
 * @private
 */
export function clearCache() {
  answerRequests = {};
  groupByAuction.clear();
  checkedSnippets = new WeakSet();
}

/**
 * Validates the configuration and starts the Neuwo API request for the page, or adopts the page snippet's answer, so
 * the first auction does not have to.
 *
 * @param {Object} moduleConfig The module configuration.
 * @param {Object} userConsent The user consent object.
 * @returns {boolean} `true` if the module is configured correctly, otherwise `false`.
 */
function init(moduleConfig, userConsent) {
  logInfo(MODULE_NAME, "init():", "Version " + MODULE_VERSION, moduleConfig, userConsent);
  const params = moduleConfig?.params || {};
  if (!params.neuwoApiUrl) {
    logError(MODULE_NAME, "init():", "Missing Neuwo Edge API Endpoint URL");
    return false;
  }
  if (!params.neuwoApiToken) {
    logError(MODULE_NAME, "init():", "Missing Neuwo API Token");
    return false;
  }
  if (apiPathMatches(params.neuwoApiUrl, OLD_API_PATH)) {
    logError(
      MODULE_NAME,
      "init():",
      "The Neuwo API URL is the 3.x /edge/v1/iab endpoint, which answers without the portal settings; set neuwoApiUrl to the /edge/v2/iab path. Not starting with:",
      params.neuwoApiUrl
    );
    return false;
  }
  if (!apiPathMatches(params.neuwoApiUrl, API_PATH)) {
    logWarn(
      MODULE_NAME,
      "init():",
      "There may be a problem with the Neuwo API URL: expected an absolute URL ending in /edge/v2/iab, got:",
      params.neuwoApiUrl
    );
  }
  MOVED_SETTINGS.filter((name) => params[name] !== undefined).forEach((name) => {
    const cleaning = URL_CLEANING_SETTINGS.includes(name)
      ? ". The module sends the page URL without its fragment and the Neuwo server applies the portal's cleaning after receiving it; to keep query strings in the browser, set websiteToAnalyseUrl and leave out the page snippet"
      : "";
    logWarn(MODULE_NAME, "init():", "Ignoring " + name + ": this setting moved to the Neuwo portal" + cleaning);
  });
  const referer = detectReferer(window)();
  const apiUrl = buildNeuwoApiUrl(params, () => referer);
  if (apiUrl && !answerRequests[apiUrl]) {
    startRequest(apiUrl, params.websiteToAnalyseUrl || referer.page);
  }
  return true;
}

/**
 * Waits for the Neuwo API answer for the page and, in the enriched group, merges its `ortb2` into the bid request.
 * Waits on the stored request for the URL when there is one. Otherwise it adopts a page snippet that analysed the
 * page and has not been adopted before, and starts a request when there is none. With `enableCache` off,
 * only the request started by `init()` (its own or the page snippet's) is shared, and only with the first auction;
 * every other auction makes its own request, even when auctions overlap.
 *
 * Gives the auction an id when it has none, and keeps the group of an answer that arrives before the auction starts
 * for `getTargetingData()`. An answer that arrives after the auction started neither enriches nor labels it.
 *
 * @param {Object} reqBidsConfigObj The bid request configuration object.
 * @param {function} callback The callback function to continue the auction.
 * @param {Object} moduleConfig The module configuration.
 * @param {Object} moduleConfig.params Configuration parameters.
 * @param {string} moduleConfig.params.neuwoApiUrl The Neuwo Edge API /edge/v2/iab endpoint URL.
 * @param {string} moduleConfig.params.neuwoApiToken The Neuwo API authentication token.
 * @param {string} [moduleConfig.params.websiteToAnalyseUrl] Optional URL to analyse instead of the current page.
 * @param {boolean} [moduleConfig.params.enableCache=true] If true, keeps a final answer per URL to avoid redundant requests.
 * @param {Object} userConsent The user consent object.
 */
export function getBidRequestData(
  reqBidsConfigObj,
  callback,
  moduleConfig,
  userConsent
) {
  logInfo(
    MODULE_NAME,
    "getBidRequestData():",
    "starting getBidRequestData",
    moduleConfig
  );

  const { websiteToAnalyseUrl, enableCache } = moduleConfig.params;
  const page = websiteToAnalyseUrl || getRefererInfo().page;
  const apiUrl = buildNeuwoApiUrl(moduleConfig.params, () => ({ page }));
  if (!apiUrl) {
    callback();
    return;
  }

  const auctionId = reqBidsConfigObj.auctionId || generateUUID();
  reqBidsConfigObj.auctionId = auctionId;

  requestAnswer(apiUrl, page, enableCache)
    .then((answer) => {
      if (!answer) {
        return;
      }
      if (auctionManager.index.getAuction({ auctionId })) {
        logWarn(
          MODULE_NAME,
          "getBidRequestData():",
          "The Neuwo API answered after the auction started, so the auction gets neither Neuwo data nor the group; consider a longer auctionDelay. Auction:",
          auctionId
        );
        return;
      }
      storeGroup(auctionId, answer.group);
      if (answer.group === ENRICHMENT_GROUPS.ENRICHED && answer.final) {
        mergeOrtb2(reqBidsConfigObj, answer.ortb2);
      }
    })
    .catch((ex) => {
      logError(MODULE_NAME, "getBidRequestData():", "Error processing the Neuwo API answer:", ex);
    })
    .finally(() => callback());
}

/**
 * Returns the enrichment share group of the answer that served the auction as ad server targeting.
 *
 * @param {string[]} adUnitCodes The ad unit codes of the auction.
 * @param {Object} moduleConfig The module configuration.
 * @param {Object} userConsent The user consent object.
 * @param {Object} auction The auction, as passed with the auction end event.
 * @returns {Object} `{ [code]: { neuwo_rtd_group: group } }`, or `{}` when no answer served the auction.
 */
export function getTargetingData(adUnitCodes, moduleConfig, userConsent, auction) {
  const targeting = {};
  const group = groupByAuction.get(auction?.auctionId);
  if (group) {
    adUnitCodes.forEach((code) => {
      targeting[code] = { [ENRICHMENT_GROUP_KEY]: group };
    });
  }
  return targeting;
}

//
// HELPER FUNCTIONS
//

/**
 * Builds the full Neuwo API URL for the page to analyse.
 *
 * @param {Object} params The module configuration parameters, as documented on `getBidRequestData`.
 * @param {function} [readReferer=getRefererInfo] Returns the referer info whose `page` is analysed; `init()` passes an
 *   uncached reader so it does not fix the page URL that the rest of Prebid.js reads before a later `pageUrl`.
 * @returns {string|null} The full API URL, or `null` when there is no URL to analyse.
 */
export function buildNeuwoApiUrl(params, readReferer = getRefererInfo) {
  const { neuwoApiUrl, neuwoApiToken, websiteToAnalyseUrl } = params;
  const page = websiteToAnalyseUrl || readReferer().page;
  if (!page) {
    logError(MODULE_NAME, "buildNeuwoApiUrl():", "No URL available to analyse");
    return null;
  }
  const pageUrl = page.split("#")[0];
  const joiner = neuwoApiUrl.indexOf("?") < 0 ? "?" : "&";
  const apiUrl =
    neuwoApiUrl +
    joiner +
    "token=" +
    encodeURIComponent(neuwoApiToken) +
    "&url=" +
    encodeURIComponent(pageUrl);
  return config.getConfig("debug") ? apiUrl + "&debug=1" : apiUrl;
}

/**
 * Turns a parsed Neuwo API body into an answer.
 *
 * @param {*} body The parsed body of a 200 or 404 answer.
 * @returns {{group: string, ortb2: (Object|undefined), final: boolean}|null} The answer, final when it carries an
 *   `ortb2` object, or `null` when the body has no valid group.
 */
export function toAnswer(body) {
  if (!isPlainObject(body) || !Object.values(ENRICHMENT_GROUPS).includes(body.group)) {
    return null;
  }
  const final = isPlainObject(body.ortb2);
  return { group: body.group, ortb2: final ? body.ortb2 : undefined, final };
}

/**
 * Merges copies of the allowed paths of an answer's `ortb2` into the global ORTB2 fragments, keeping existing values.
 * An allowed path holds an array of strings (`cat` paths) or of objects (`data` paths); anything else is not written.
 * Warns once about that and about anything else in `ortb2`, which is ignored.
 *
 * @param {Object} reqBidsConfigObj The bid request configuration object.
 * @param {Object} ortb2 The `ortb2` object of a final answer.
 */
export function mergeOrtb2(reqBidsConfigObj, ortb2) {
  const allowed = {};
  const ignored = [];
  ORTB2_PATHS.forEach((path) => {
    const value = deepAccess(ortb2, path);
    if (value === undefined) {
      return;
    }
    const isItem = path.endsWith(".data") ? isPlainObject : isStr;
    if (isArray(value) && value.every(isItem)) {
      deepSetValue(allowed, path, deepClone(value));
    } else {
      ignored.push(path);
    }
  });
  ignored.push(...findIgnoredPaths(ortb2, ""));
  if (ignored.length > 0) {
    logWarn(MODULE_NAME, "mergeOrtb2():", "Ignoring ortb2 fields outside the allowed paths or with the wrong type:", ignored);
  }
  mergeDeep(reqBidsConfigObj.ortb2Fragments.global, allowed);
}

/**
 * Tells whether two URLs point to the same page, comparing only the host and the path.
 *
 * @param {string} a A URL.
 * @param {string} b Another URL.
 * @returns {boolean} `true` when both are absolute URLs with the same host and path, otherwise `false`.
 */
export function samePage(a, b) {
  try {
    const urlA = new URL(a);
    const urlB = new URL(b);
    return urlA.host === urlB.host && urlA.pathname === urlB.pathname;
  } catch (e) {
    return false;
  }
}

function findIgnoredPaths(obj, prefix) {
  const ignored = [];
  Object.keys(obj).forEach((key) => {
    const path = prefix + key;
    if (ORTB2_PATHS.includes(path)) {
      return;
    }
    const isParent = ORTB2_PATHS.some((allowedPath) => allowedPath.startsWith(path + "."));
    if (isParent && isPlainObject(obj[key])) {
      ignored.push(...findIgnoredPaths(obj[key], path + "."));
    } else {
      ignored.push(path);
    }
  });
  return ignored;
}

/**
 * Calls the Neuwo API. The body is parsed on success and on error, since a 404 carries the group.
 *
 * @param {string} apiUrl The full API URL.
 * @returns {Promise<Object|null>} The answer from `toAnswer`, or `null` when there is no valid answer.
 */
function callNeuwoApi(apiUrl) {
  logInfo(MODULE_NAME, "callNeuwoApi():", "Calling Neuwo API Endpoint:", apiUrl);
  return new Promise((resolve) => {
    const settle = (responseText) => {
      const body = parseJson(responseText);
      const answer = toAnswer(body);
      if (answer) {
        logInfo(MODULE_NAME, "callNeuwoApi():", "Neuwo API answer:", body);
      } else {
        logError(MODULE_NAME, "callNeuwoApi():", "No valid answer from the Neuwo API:", responseText);
      }
      resolve(answer);
    };
    ajax(apiUrl, {
      success: settle,
      error: (statusText, xhr) => settle(xhr.responseText),
    });
  });
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

/**
 * Returns the stored request for an API URL, starting it when there is none.
 * With `enableCache` off, the auction takes the request out of the store, so a final answer that `init()` started
 * serves the first auction only and every later auction asks again.
 *
 * @param {string} apiUrl The full API URL, used as the key.
 * @param {string} page The page the API URL asks about.
 * @param {boolean} [enableCache=true] If true, keeps a final answer for later auctions.
 * @returns {Promise<Object|null>} The answer, or `null` when there is none.
 */
function requestAnswer(apiUrl, page, enableCache = true) {
  const request = answerRequests[apiUrl] || startRequest(apiUrl, page);
  if (!enableCache) {
    delete answerRequests[apiUrl];
  }
  return request;
}

/**
 * Stores and returns a request for an API URL: the answer of a page snippet that analysed the page, or a new call.
 *
 * @param {string} apiUrl The full API URL, used as the key.
 * @param {string} page The page the API URL asks about.
 * @returns {Promise<Object|null>} The answer, or `null` when there is none.
 */
function startRequest(apiUrl, page) {
  const snippetAnswer = pageSnippetAnswer(page);
  return snippetAnswer
    ? storeRequest(apiUrl, snippetAnswer, "Neuwo page snippet")
    : storeRequest(apiUrl, callNeuwoApi(apiUrl));
}

function storeGroup(auctionId, group) {
  groupByAuction.set(auctionId, group);
  if (groupByAuction.size > MAX_SERVED_AUCTIONS) {
    groupByAuction.delete(groupByAuction.keys().next().value);
  }
}

function storeRequest(apiUrl, pendingAnswer, source = "Neuwo API request") {
  // Object.keys() preserves string insertion order in modern JS engines.
  const keys = Object.keys(answerRequests);
  if (keys.length >= MAX_CACHE_ENTRIES) {
    delete answerRequests[keys[0]];
  }
  const request = pendingAnswer
    .catch((ex) => {
      logError(MODULE_NAME, "storeRequest():", "No answer from the " + source + ":", ex);
      return null;
    })
    .then((answer) => {
      if (!answer?.final && answerRequests[apiUrl] === request) {
        delete answerRequests[apiUrl];
      }
      return answer;
    });
  answerRequests[apiUrl] = request;
  return request;
}

/**
 * Adopts the answer of a page snippet that analysed the page: the one in the module's own frame, otherwise the one in
 * the top page when the browser lets the module read it. Each snippet is checked once, so an adopted answer that is
 * not kept, or a snippet that cannot be used, never serves a later auction.
 *
 * @param {string} pageUrl The page the module analyses.
 * @returns {Promise<Object|null>|null} The snippet's answer, or `null` when no unchecked snippet analysed the page.
 */
function pageSnippetAnswer(pageUrl) {
  const snippet = pageSnippets().find((candidate) => {
    checkedSnippets.add(candidate);
    return usableSnippet(candidate, pageUrl);
  });
  if (!snippet) {
    return null;
  }
  logInfo(MODULE_NAME, "pageSnippetAnswer():", "Using the answer from the Neuwo page snippet for", snippet.url);
  return Promise.resolve(snippet.data).then(toAnswer);
}

function pageSnippets() {
  const own = getWindowSelf();
  const snippets = [own.neuwoRtd];
  try {
    const top = getWindowTop();
    if (top !== own) {
      snippets.push(top.neuwoRtd);
    }
  } catch (e) {}
  return snippets.filter(
    (snippet) => isPlainObject(snippet) && "data" in snippet && !checkedSnippets.has(snippet)
  );
}

function usableSnippet(snippet, pageUrl) {
  if (!isStr(snippet.version) || !snippet.version.startsWith(SNIPPET_MAJOR + ".")) {
    logWarn(
      MODULE_NAME,
      "pageSnippetAnswer():",
      "Unsupported Neuwo page snippet version (" +
        (snippet.version ? snippet.version : "no version") +
        "). Replace it with the " +
        SNIPPET_MAJOR +
        ".x snippet. Ignoring it and requesting the answer instead."
    );
    return false;
  }
  if (!samePage(snippet.url, pageUrl)) {
    logWarn(
      MODULE_NAME,
      "pageSnippetAnswer():",
      "Ignoring a Neuwo page snippet that analysed another page:",
      snippet.url,
      "instead of",
      pageUrl
    );
    return false;
  }
  return true;
}

/**
 * Checks that the Neuwo API URL is an absolute URL whose path matches an endpoint path.
 *
 * @param {string} url The configured Neuwo API URL.
 * @param {RegExp} path `API_PATH` for the /edge/v2/iab endpoint, `OLD_API_PATH` for the 3.x /edge/v1/iab one.
 * @returns {boolean} `true` if the URL is absolute and its path matches, otherwise `false`.
 */
function apiPathMatches(url, path) {
  try {
    return path.test(new URL(url).pathname);
  } catch (e) {
    return false;
  }
}

export const neuwoRtdModule = {
  name: MODULE_NAME,
  init,
  getBidRequestData,
  getTargetingData,
};

submodule("realTimeData", neuwoRtdModule);
