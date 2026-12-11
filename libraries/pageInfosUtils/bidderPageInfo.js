import { auctionManager } from '../../src/auctionManager.js';

// Bid callbacks carry an ID, while error callbacks carry the bidder request itself.
// Resolve the request for this bid rather than keeping a page-wide last value.
export function getBidderDomain(event) {
  const bid = Array.isArray(event) ? event[0] : event;
  if (!bid) return;
  const request = bid.bidderRequest || auctionManager.index.getBidderRequest({
    bidderRequestId: bid.bidderRequestId,
    requestId: bid.originalRequestId ?? bid.requestId ?? bid.bidId
  });
  return request?.refererInfo?.domain;
}

// Do not resolve missing or relative page URLs against the browser's location.
export function getPagePath(page) {
  if (!page) return;
  try {
    const url = new URL(page);
    return /^https?:$/.test(url.protocol) ? url.pathname : undefined;
  } catch (e) {}
}
