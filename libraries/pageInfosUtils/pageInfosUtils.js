/**
 * Retrieves the referrer information from the bidder request.
 *
 * @param {Object} bidderRequest - The bidder request object.
 * @param {Object} [bidderRequest.refererInfo] - The referer information object.
 * @param {string} [bidderRequest.refererInfo.page] - The page URL of the referer.
 * @returns {string} The referrer URL if available, otherwise an empty string.
 */
export function getReferrerInfo(bidderRequest) {
  let ref = '';
  if (bidderRequest && bidderRequest.refererInfo && bidderRequest.refererInfo.page) {
    ref = bidderRequest.refererInfo.page;
  }
  return ref;
}

/**
 * Retrieves the downlink speed of the user's network connection.
 *
 * @param {object} nav - The navigator object, typically `window.navigator`.
 * @returns {string} The downlink speed as a string if available, otherwise an empty string.
 */
export function getConnectionDownLink(nav) {
  return nav && nav.connection && nav.connection.downlink >= 0 ? nav.connection.downlink.toString() : '';
}
