/**
 * @module neuwoRtdProvider
 * @version 4.0.2
 * @see {project-root-directory}/integrationExamples/gpt/neuwoRtdProvider_example.html for an example/testing page.
 * @see {project-root-directory}/test/spec/modules/neuwoRtdProvider_spec.js for unit tests.
 * @description
 * This module is a Prebid.js Real-Time Data (RTD) provider that integrates with the Neuwo Edge API.
 *
 * It sends the API token and the page URL to the Neuwo Edge API, which applies the publisher's settings from the
 * Neuwo portal, draws the enrichment share group and answers with ready-made OpenRTB 2 data. In the enriched group,
 * the module merges that data into the bid request's global ORTB2 fragments. It also sets the `neuwo_rtd_group`
 * ad server targeting key from the answer that served the auction. When the Neuwo page snippet has already asked
 * the Edge API about the page with the same endpoint and token, the module adopts the snippet's answer from
 * `window.neuwoRtd`, in its own frame or in the same-origin top page, instead of asking again.
 *
 * @see {@link https://docs.prebid.org/dev-docs/add-rtd-submodule.html} for more information on development of Prebid.js RTD modules.
 * @see {@link https://docs.prebid.org/features/firstPartyData.html} for more information on Prebid.js First Party Data.
 * @see {@link https://www.neuwo.ai/} for more information on the Neuwo API.
 */

import { activityParams } from "../src/activities/activityParams.js";
import { MODULE_TYPE_RTD } from "../src/activities/modules.js";
import { redactor } from "../src/activities/redactor.js";
import { ajax } from "../src/ajax.js";
import { submodule } from "../src/hook.js";
import { detectReferer, getRefererInfo } from "../src/refererDetection.js";
import { parseUntrustedJSON } from "../src/utils/untrustedJson.js";
import {
  debugTurnedOn,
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

/**
 * @typedef {import('./neuwoRtdProvider.d.ts').NeuwoRtdProviderParams} NeuwoRtdProviderParams
 * @typedef {import('./rtdModule/spec.js').RTDProviderConfig<'NeuwoRTDModule'>} NeuwoRtdConfig
 */

const MODULE_NAME = "NeuwoRTDModule";
const MODULE_VERSION = "4.0.2";
const SNIPPET_MAJOR = "4";

const API_PATH = /\/edge\/v2\/iab\/?$/;

const ENRICHMENT_GROUP_KEY = "neuwo_rtd_group";
const ENRICHMENT_GROUPS = {
  ENRICHED: "enriched",
  BASELINE: "baseline",
};
const NO_GROUP = "none";

const ORTB2_PATHS = [
  "site.cat",
  "site.sectioncat",
  "site.pagecat",
  "site.content.cat",
  "site.content.data",
  "user.data",
];

const MAX_CACHE_ENTRIES = 10;
const MAX_SERVED_AUCTIONS = 1000;
const SNIPPET_TIMEOUT = 3000;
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
 * Checks the configuration and starts the Neuwo API request for the page, or adopts the page snippet's answer, so
 * the first auction does not have to. Reads the page past Prebid's referer cache, redacted for this module as
 * `getRefererInfo()` would be, so a `pageUrl` set later still reaches the rest of Prebid.js.
 *
 * @param {NeuwoRtdConfig} moduleConfig The module configuration.
 * @param {Object} userConsent The user consent object.
 * @returns {boolean} `true` when the API URL and the token are set, otherwise `false`. An API URL that does not end in
 *   `/edge/v2/iab` only logs a warning.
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
  if (!isEdgeApiUrl(params.neuwoApiUrl)) {
    logWarn(
      MODULE_NAME,
      "init():",
      "There may be a problem with the Neuwo API URL: expected an absolute URL ending in /edge/v2/iab. Got:",
      params.neuwoApiUrl
    );
  }
  const referer = redactor(activityParams(MODULE_TYPE_RTD, MODULE_NAME)).refererInfo(detectReferer(window)());
  const apiUrl = buildNeuwoApiUrl(params, () => referer);
  if (apiUrl && !answerRequests[apiUrl]) {
    startRequest(apiUrl, params.websiteToAnalyseUrl || referer.page, params);
  }
  return true;
}

/**
 * Waits for the Neuwo API answer for the page and, in the enriched group, merges its `ortb2` into the bid request.
 * Waits on the stored request for the URL when there is one. Otherwise it adopts a page snippet that analysed the
 * page with the same endpoint and token and has not been checked before, and starts a request when there is none.
 * With `enableCache` off, only the request started by `init()` (its own or the page snippet's) is shared, and only
 * with the first auction; every other auction makes its own request, even when auctions overlap.
 *
 * Gives the auction an id when it has none, and keeps the group of an answer that arrives while RTD still holds the
 * request for `getTargetingData()`. An answer that arrives after RTD released the request neither enriches nor
 * labels the auction.
 *
 * @param {Object} reqBidsConfigObj The bid request configuration object.
 * @param {function} callback The callback function to continue the auction.
 * @param {NeuwoRtdConfig} moduleConfig The module configuration.
 * @param {Object} userConsent The user consent object.
 * @param {number} timeout The time RTD waits for its providers.
 * @param {function(): boolean} [isAuctionActive] Returns `false` once RTD has released the request; without it, the
 *   auction counts as active.
 */
export function getBidRequestData(
  reqBidsConfigObj,
  callback,
  moduleConfig,
  userConsent,
  timeout,
  isAuctionActive
) {
  logInfo(
    MODULE_NAME,
    "getBidRequestData():",
    "starting getBidRequestData",
    moduleConfig
  );

  const page = moduleConfig.params.websiteToAnalyseUrl || readPageReferer().page;
  const apiUrl = buildNeuwoApiUrl(moduleConfig.params, () => ({ page }));
  if (!apiUrl) {
    callback();
    return;
  }

  const auctionId = reqBidsConfigObj.auctionId || generateUUID();
  reqBidsConfigObj.auctionId = auctionId;

  requestAnswer(apiUrl, page, moduleConfig.params)
    .then((answer) => {
      if (!answer) {
        return;
      }
      if (isAuctionActive?.() === false) {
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
 * Returns the enrichment share group of the answer that served the auction as ad server targeting, or `none` when no
 * answer served it, so that the ad units do not keep the group of an earlier auction. The RTD core asks once, at the
 * auction's end, so the auction's group is forgotten here.
 *
 * @param {string[]} adUnitCodes The ad unit codes of the auction.
 * @param {Object} moduleConfig The module configuration.
 * @param {Object} userConsent The user consent object.
 * @param {Object} auction The auction, as passed with the auction end event.
 * @returns {Object} `{ [code]: { neuwo_rtd_group: group } }`, with `none` as the group when no answer served the auction.
 */
export function getTargetingData(adUnitCodes, moduleConfig, userConsent, auction) {
  const targeting = {};
  const auctionId = auction?.auctionId;
  const group = groupByAuction.get(auctionId) || NO_GROUP;
  groupByAuction.delete(auctionId);
  adUnitCodes.forEach((code) => {
    targeting[code] = { [ENRICHMENT_GROUP_KEY]: group };
  });
  return targeting;
}

//
// HELPER FUNCTIONS
//

/**
 * Returns Prebid's referer info as this module may see it: with `transmitPageDetail` denied, its pages are the site's
 * home page.
 *
 * @returns {Object} The referer info.
 */
function readPageReferer() {
  return getRefererInfo(activityParams(MODULE_TYPE_RTD, MODULE_NAME));
}

/**
 * Builds the full Neuwo API URL for the page to analyse: the endpoint with the token and the page URL without its
 * fragment, plus `debug=1` when Prebid debug is on.
 *
 * @param {NeuwoRtdProviderParams} params The module configuration parameters.
 * @param {function} [readReferer=readPageReferer] Returns the referer info whose `page` is analysed; `init()` passes an
 *   uncached reader so it does not fix the page URL that the rest of Prebid.js reads before a later `pageUrl`.
 * @returns {string|null} The full API URL, or `null` when there is no URL to analyse.
 */
export function buildNeuwoApiUrl(params, readReferer = readPageReferer) {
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
  return debugTurnedOn() ? apiUrl + "&debug=1" : apiUrl;
}

/**
 * Turns a parsed Neuwo API body into an answer.
 *
 * @param {*} body The parsed body of an answer.
 * @param {boolean} [succeeded=true] Whether the API answered with a success status; only such an answer can be final.
 * @returns {{group: string, ortb2: (Object|undefined), final: boolean}|null} The answer, final when it succeeded and
 *   carries an `ortb2` object, or `null` when the body has no valid group.
 */
export function toAnswer(body, succeeded = true) {
  if (!isPlainObject(body) || !Object.values(ENRICHMENT_GROUPS).includes(body.group)) {
    return null;
  }
  const final = succeeded && isPlainObject(body.ortb2);
  return { group: body.group, ortb2: final ? body.ortb2 : undefined, final };
}

/**
 * Merges copies of the allowed paths of an answer's `ortb2` into the global ORTB2 fragments, keeping existing values.
 * An allowed path holds an array of strings (`cat` paths) or of objects (`data` paths); an empty array is skipped, and
 * anything else is not written. Warns once about that and about anything else in `ortb2`, which is ignored.
 *
 * @param {Object} reqBidsConfigObj The bid request configuration object.
 * @param {Object} ortb2 The `ortb2` object of a final answer.
 */
export function mergeOrtb2(reqBidsConfigObj, ortb2) {
  const allowed = {};
  const ignored = [];
  ORTB2_PATHS.forEach((path) => {
    const value = valueAt(ortb2, path);
    if (value === undefined || (isArray(value) && value.length === 0)) {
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
 * Tells whether two URLs point to the same page, comparing the host, the path and the query.
 *
 * @param {string} a A URL.
 * @param {string} b Another URL.
 * @returns {boolean} `true` when both are absolute URLs with the same host, path and query, otherwise `false`.
 */
export function samePage(a, b) {
  try {
    const urlA = new URL(a);
    const urlB = new URL(b);
    return urlA.host === urlB.host && urlA.pathname === urlB.pathname && urlA.search === urlB.search;
  } catch (e) {
    return false;
  }
}

/**
 * Reads the value at a dot-separated path.
 *
 * @param {Object} obj The object to read.
 * @param {string} path The path, such as `site.content.cat`.
 * @returns {*} The value, or `undefined` when any part of the path is missing.
 */
function valueAt(obj, path) {
  return path.split(".").reduce((value, key) => value?.[key], obj);
}

/**
 * Lists the paths of an `ortb2` object that are neither an allowed path nor an object holding one.
 *
 * @param {Object} obj The object to search: the `ortb2` object, or an object in it that holds allowed paths.
 * @param {string} prefix The path of `obj` followed by a dot, or `""` for the `ortb2` object.
 * @returns {string[]} The ignored paths.
 */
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
 * Calls the Neuwo API. The body is parsed on success and on error, since a 404 carries the group, but only a success
 * can give a final answer. A failed call, a timeout or a body without a valid group logs a warning.
 *
 * @param {string} apiUrl The full API URL.
 * @returns {Promise<Object|null>} The answer from `toAnswer`, or `null` when there is no valid answer.
 */
function callNeuwoApi(apiUrl) {
  logInfo(MODULE_NAME, "callNeuwoApi():", "Calling Neuwo API Endpoint:", apiUrl);
  return new Promise((resolve) => {
    const settle = (responseText, succeeded) => {
      const body = parseJson(responseText);
      const answer = toAnswer(body, succeeded);
      if (answer) {
        logInfo(MODULE_NAME, "callNeuwoApi():", "Neuwo API answer:", body);
      } else {
        logWarn(MODULE_NAME, "callNeuwoApi():", "No valid answer from the Neuwo API:", responseText);
      }
      resolve(answer);
    };
    ajax(apiUrl, {
      success: (responseText) => settle(responseText, true),
      error: (statusText, xhr) => settle(xhr.responseText, false),
    });
  });
}

/**
 * Parses a Neuwo API body with `parseUntrustedJSON`, which drops the keys that could change object prototypes.
 *
 * @param {string} text The body text.
 * @returns {*} The parsed body, or `null` when it is not valid JSON.
 */
function parseJson(text) {
  try {
    return parseUntrustedJSON(text);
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
 * @param {NeuwoRtdProviderParams} params The module configuration parameters; with `enableCache` (default `true`)
 *   off, the request is not kept.
 * @returns {Promise<Object|null>} The answer, or `null` when there is none.
 */
function requestAnswer(apiUrl, page, params) {
  const { enableCache = true } = params;
  const request = answerRequests[apiUrl] || startRequest(apiUrl, page, params);
  if (!enableCache) {
    delete answerRequests[apiUrl];
  }
  return request;
}

/**
 * Stores and returns a request for an API URL: the answer of a page snippet that analysed the page with the same
 * endpoint and token, or a new call.
 *
 * @param {string} apiUrl The full API URL, used as the key.
 * @param {string} page The page the API URL asks about.
 * @param {NeuwoRtdProviderParams} params The module configuration parameters.
 * @returns {Promise<Object|null>} The answer, or `null` when there is none.
 */
function startRequest(apiUrl, page, params) {
  const snippetAnswer = pageSnippetAnswer(page, params);
  return snippetAnswer
    ? storeRequest(apiUrl, snippetAnswer, "Neuwo page snippet")
    : storeRequest(apiUrl, callNeuwoApi(apiUrl));
}

/**
 * Keeps the group of the answer that served an auction until its targeting is collected. At most
 * `MAX_SERVED_AUCTIONS` groups are kept, so the groups of auctions that never end are dropped, oldest first.
 *
 * @param {string} auctionId The auction id.
 * @param {string} group The group of the answer.
 */
function storeGroup(auctionId, group) {
  groupByAuction.set(auctionId, group);
  if (groupByAuction.size > MAX_SERVED_AUCTIONS) {
    groupByAuction.delete(groupByAuction.keys().next().value);
  }
}

/**
 * Stores a request under its API URL, first evicting the oldest one when `MAX_CACHE_ENTRIES` are stored. The stored
 * request never rejects, and one that ends without a final answer removes itself while it is still the stored one,
 * so the next auction asks again.
 *
 * @param {string} apiUrl The full API URL, used as the key.
 * @param {Promise<Object|null>} pendingAnswer The answer of the API call or of the page snippet.
 * @param {string} [source="Neuwo API request"] What the warning names as the source.
 * @returns {Promise<Object|null>} The stored request.
 */
function storeRequest(apiUrl, pendingAnswer, source = "Neuwo API request") {
  // Object.keys() preserves string insertion order in modern JS engines.
  const keys = Object.keys(answerRequests);
  if (keys.length >= MAX_CACHE_ENTRIES) {
    delete answerRequests[keys[0]];
  }
  const request = pendingAnswer
    .catch((ex) => {
      logWarn(MODULE_NAME, "storeRequest():", "No answer from the " + source + ":", ex);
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
 * Adopts the answer of a page snippet that analysed the page with the same endpoint and token: the one in the module's
 * own frame, otherwise the one in the top page when the browser lets the module read it. Each snippet is checked
 * once, so an adopted answer that is not kept, or a snippet that cannot be used, never serves a later auction. Waits
 * `SNIPPET_TIMEOUT` ms at most for the snippet's answer, and treats no answer by then as none.
 *
 * @param {string} pageUrl The page the module analyses.
 * @param {NeuwoRtdProviderParams} params The module configuration parameters.
 * @returns {Promise<Object|null>|null} The snippet's answer, or `null` when no unchecked snippet can serve the page.
 */
function pageSnippetAnswer(pageUrl, params) {
  const snippet = pageSnippets().find((candidate) => {
    checkedSnippets.add(candidate);
    return usableSnippet(candidate, pageUrl, params);
  });
  if (!snippet) {
    return null;
  }
  logInfo(MODULE_NAME, "pageSnippetAnswer():", "Using the answer from the Neuwo page snippet for", snippet.url);
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      logWarn(
        MODULE_NAME,
        "pageSnippetAnswer():",
        "No answer from the Neuwo page snippet within " + SNIPPET_TIMEOUT + " ms; the next auction asks the API."
      );
      resolve(null);
    }, SNIPPET_TIMEOUT);
  });
  const data = Promise.resolve(snippet.data).finally(() => clearTimeout(timer));
  return Promise.race([data, timeout]).then((body) => toAnswer(body));
}

/**
 * Lists the page snippets that carry `data` and were not checked before: the one in the module's own frame, then the
 * one in the top page when the browser lets the module read it.
 *
 * @returns {Object[]} The snippet objects.
 */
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

/**
 * Tells whether a page snippet can serve the page: its version has the module's snippet major, it called the same
 * endpoint with the same token as the module's params, and it analysed the same host, path and query. Logs a warning
 * for a snippet that cannot, without the token.
 *
 * @param {Object} snippet The snippet object from `window.neuwoRtd`.
 * @param {string} pageUrl The page the module analyses.
 * @param {NeuwoRtdProviderParams} params The module configuration parameters.
 * @returns {boolean} `true` when the module can adopt the snippet's answer, otherwise `false`.
 */
function usableSnippet(snippet, pageUrl, params) {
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
  if (snippet.endpoint !== params.neuwoApiUrl || snippet.token !== params.neuwoApiToken) {
    logWarn(
      MODULE_NAME,
      "pageSnippetAnswer():",
      "Ignoring a Neuwo page snippet whose API endpoint or token is missing or differs from the params:",
      snippet.endpoint,
      "instead of",
      params.neuwoApiUrl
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
 * Tells whether the configured Neuwo API URL is an absolute URL whose path ends in `/edge/v2/iab`.
 *
 * @param {string} url The configured Neuwo API URL.
 * @returns {boolean} `true` if the URL is absolute and its path ends in `/edge/v2/iab`, otherwise `false`.
 */
function isEdgeApiUrl(url) {
  try {
    return API_PATH.test(new URL(url).pathname);
  } catch (e) {
    return false;
  }
}

/** @type {import('./rtdModule/spec.js').RtdProviderSpec<'NeuwoRTDModule'>} */
export const neuwoRtdModule = {
  name: MODULE_NAME,
  init,
  getBidRequestData,
  getTargetingData,
};

submodule("realTimeData", neuwoRtdModule);
