import { getWindowTop } from '../../src/utils.js';
import { getDocumentTitle, getMeta, getPageDocument } from '../../src/activities/pageDetail.js';

/**
 * `win`'s top window, or null if it cannot be determined (the page readers below then read this window instead).
 * @param {Window} win
 * @returns {Window|null}
 */
function topWindowOf(win) {
  try {
    return getWindowTop(win);
  } catch (e) {
    return null;
  }
}

/**
 * The page title (the top window's, or this window's if the top one cannot be read), falling back to its
 * `og:title` meta tag; '' if the `transmitPageDetail` activity is denied for `params`.
 * @param {Object} params activity params of the module that will send it
 * @param {Window} [win]
 * @returns {string}
 */
export function getPageTitle(params, win = window) {
  return getDocumentTitle(params, topWindowOf(win), { ogTitle: true, fallbackWin: window });
}

/**
 * The page's `description` meta tag, falling back to `og:description` (top window, or this window if the top one
 * cannot be read); '' if the `transmitPageDetail` activity is denied for `params`.
 * @param {Object} params activity params of the module that will send it
 * @param {Window} [win]
 * @returns {string}
 */
export function getPageDescription(params, win = window) {
  const doc = getPageDocument(params, topWindowOf(win), { fallbackWin: window });
  return doc ? getMeta(doc, { name: 'description' }, { property: 'og:description' }) : '';
}

/**
 * The page's `keywords` meta tag (top window, or this window if the top one cannot be read); '' if the
 * `transmitPageDetail` activity is denied for `params`.
 * @param {Object} params activity params of the module that will send it
 * @param {Window} [win]
 * @returns {string}
 */
export function getPageKeywords(params, win = window) {
  const doc = getPageDocument(params, topWindowOf(win), { fallbackWin: window });
  return doc ? getMeta(doc, { name: 'keywords' }) : '';
}

/**
 * get connection downlink
 * @returns {number}
 */
export function getConnectionDownLink(win = window) {
  const nav = win.navigator || {};
  return nav && nav.connection && nav.connection.downlink >= 0 ? nav.connection.downlink.toString() : undefined;
}

/**
 * @param bidRequest
 * @param bidderRequest
 * @returns {string}
 */
export function getReferrer(bidRequest = {}, bidderRequest = {}) {
  let pageUrl;
  if (bidRequest.params && bidRequest.params.referrer) {
    pageUrl = bidRequest.params.referrer;
  } else {
    pageUrl = bidderRequest?.refererInfo?.page;
  }
  return pageUrl;
}

/**
 * get the document complexity
 * @param document
 * @returns {*|number}
 */
export function getDomComplexity(document) {
  return document?.querySelectorAll('*')?.length ?? -1;
}
