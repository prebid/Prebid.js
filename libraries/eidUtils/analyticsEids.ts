import { auctionManager } from '../../src/auctionManager.js';
import { beforeInitAuction } from '../../src/auction.js';
import { isActivityAllowed } from '../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_EIDS } from '../../src/activities/activities.js';
import { activityParams } from '../../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../../src/activities/modules.js';
import { deepClone } from '../../src/utils/objects.js';
import { getEids, type ORTB2 } from './eidUtils.js';

function eidsOrtb2(global: ORTB2): ORTB2 {
  return { user: { eids: getEids(global) } } as ORTB2;
}

/**
 * Copy of each auction's global EIDs taken right before its AUCTION_INIT event, keyed by the auction's
 * bidder requests array, which is the `bidderRequests` of its AUCTION_INIT payload. Analytics adapters
 * receive that payload, or a copy of it (for example, with `analyticsLabels` added) that holds the same array,
 * including when AUCTION_INIT is replayed to an adapter enabled after the auction was evicted.
 * Each copy lives as long as the auction or its event payloads.
 */
const auctionInitEids = new WeakMap<object, ORTB2>();

// low priority: runs after other beforeInitAuction hooks (such as the User ID module's)
beforeInitAuction.before(function (next, auction) {
  const bidderRequests = auction?.getBidRequests?.();
  if (bidderRequests != null) {
    auctionInitEids.set(bidderRequests, deepClone(eidsOrtb2(auction.getFPD?.()?.global)));
  }
  next(auction);
}, 1);

/**
 * The EIDs of an auction's global first party data (where the User ID module puts EIDs that are not restricted
 * to specific bidders), as `{ user: { eids } }`, for an analytics adapter to read with `eidsSources` or `eidValue`.
 *
 * For an auction event payload with the auction's `bidderRequests` (such as AUCTION_INIT, or a copy of it),
 * these are the EIDs copied right before AUCTION_INIT, so they are still available when the event is replayed
 * after the auction has been evicted. Otherwise they are read from the live auction with the payload's `auctionId`.
 *
 * Returns undefined if the auction is not found, or if the `transmitEids` activity is denied to the analytics adapter.
 *
 * @param auction the auction's event payload (e.g. the AUCTION_INIT `args`), or any object with its `auctionId`
 * @param auction.auctionId auction ID
 * @param auction.bidderRequests the auction's bidder requests
 * @param analyticsCode the code the analytics adapter is registered with
 */
export function analyticsAuctionOrtb2(auction: { auctionId: string, bidderRequests?: object }, analyticsCode: string): ORTB2 | undefined {
  if (auction == null || !isActivityAllowed(ACTIVITY_TRANSMIT_EIDS, activityParams(MODULE_TYPE_ANALYTICS, analyticsCode))) {
    return undefined;
  }
  const snapshot = auction.bidderRequests != null ? auctionInitEids.get(auction.bidderRequests) : undefined;
  if (snapshot != null) {
    return snapshot;
  }
  const global = auctionManager.index.getAuction({ auctionId: auction.auctionId })?.getFPD()?.global as ORTB2;
  return global == null ? undefined : eidsOrtb2(global);
}
