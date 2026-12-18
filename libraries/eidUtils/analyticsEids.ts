import { auctionManager } from '../../src/auctionManager.js';
import { isActivityAllowed } from '../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_EIDS } from '../../src/activities/activities.js';
import { activityParams } from '../../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../../src/activities/modules.js';
import { getEids, type ORTB2 } from './eidUtils.js';

/**
 * The EIDs of an auction's global first party data (where the User ID module puts EIDs that are not restricted
 * to specific bidders), as `{ user: { eids } }`, for an analytics adapter to read with `eidsSources` or `eidValue`.
 * They are read from the live auction with the payload's `auctionId`.
 *
 * Returns undefined if the auction is not found (for example, after it has been evicted), if it has no global
 * first party data, or if the `transmitEids` activity is denied to the analytics adapter.
 *
 * @param auction the auction's event payload (e.g. the AUCTION_INIT `args`), or any object with its `auctionId`
 * @param auction.auctionId auction ID
 * @param analyticsCode the code the analytics adapter is registered with
 */
export function analyticsAuctionOrtb2(auction: { auctionId: string }, analyticsCode: string): ORTB2 | undefined {
  if (auction == null || !isActivityAllowed(ACTIVITY_TRANSMIT_EIDS, activityParams(MODULE_TYPE_ANALYTICS, analyticsCode))) {
    return undefined;
  }
  const global = auctionManager.index.getAuction({ auctionId: auction.auctionId })?.getFPD()?.global as ORTB2;
  return global == null ? undefined : { user: { eids: getEids(global) } } as ORTB2;
}
