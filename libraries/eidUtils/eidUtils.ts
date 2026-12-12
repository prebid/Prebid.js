import { auctionManager } from '../../src/auctionManager.js';
import { isActivityAllowed } from '../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_EIDS } from '../../src/activities/activities.js';
import { activityParams } from '../../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../../src/activities/modules.js';
import { getEvents, on } from '../../src/events.js';
import { EVENTS } from '../../src/constants.js';
import type { BidRequest } from '../../src/adapterManager.ts';

type ORTB2 = BidRequest<any>['ortb2'];

function getEids(ortb2: ORTB2): any[] {
  const user: any = ortb2?.user;
  return [...(user?.eids ?? []), ...(user?.ext?.eids ?? [])];
}

/**
 * List of unique sources across the EIDs in `ortb2.user` (both `user.eids` and `user.ext.eids`).
 */
export function eidsSources(ortb2: ORTB2): string[] {
  return [...new Set(getEids(ortb2).map(eid => eid?.source).filter(source => source != null))] as string[];
}

/**
 * The first ID (`uids[0].id`) of the first EID in `ortb2.user` (`user.eids` or `user.ext.eids`) with the given source.
 */
export function eidValue(ortb2: ORTB2, source: string): string | undefined {
  const id = getEids(ortb2).find(eid => eid?.source === source)?.uids?.[0]?.id;
  return id == null ? undefined : id;
}

/**
 * Auction-time snapshot of each auction's global FPD, keyed by its AUCTION_INIT event payload.
 * Analytics adapters enabled late receive replayed AUCTION_INIT events for auctions that may already
 * have been evicted from the auction manager. The snapshot lives as long as the event history keeps that payload.
 */
const auctionInitFPD = new WeakMap<object, ORTB2>();

/**
 * Auction ID to AUCTION_INIT snapshot index over the event history, built on first use and dropped on the next task
 * (or when another AUCTION_INIT is emitted), so that one synchronous replay of many events scans the history once.
 */
let historyIndex: Map<string, ORTB2> | null = null;

on(EVENTS.AUCTION_INIT, (args) => {
  historyIndex = null;
  const global = auctionManager.index.getAuction({ auctionId: args?.auctionId })?.getFPD()?.global as ORTB2;
  if (args != null && global != null) {
    auctionInitFPD.set(args, global);
  }
});

/**
 * The FPD snapshot for an auction's AUCTION_INIT payload in the event history.
 * Analytics adapters may receive a copy of the payload (for example, with `analyticsLabels` added),
 * so the payload is matched by auction ID.
 */
function historyAuctionInitFPD(auctionId: string): ORTB2 | undefined {
  if (historyIndex == null) {
    const index = new Map<string, ORTB2>();
    getEvents().forEach(({ eventType, args }) => {
      if (eventType === EVENTS.AUCTION_INIT && auctionInitFPD.has(args as object)) {
        index.set((args as any).auctionId, auctionInitFPD.get(args as object));
      }
    });
    historyIndex = index;
    setTimeout(() => {
      if (historyIndex === index) {
        historyIndex = null;
      }
    });
  }
  return historyIndex.get(auctionId);
}

/**
 * The global first party data of an auction (where the User ID module puts EIDs that are not restricted to specific bidders),
 * for an analytics adapter to read EIDs from.
 *
 * For an AUCTION_INIT event payload (or a copy of it), this is the FPD captured when the event was emitted, so it is
 * still available when the event is replayed after the auction has been evicted. Otherwise it is looked up from
 * the live auction, then from the auction's AUCTION_INIT snapshot in the event history.
 *
 * Returns undefined if the auction is not found, or if the `transmitEids` activity is denied to the analytics adapter.
 *
 * @param auction the auction's event payload (e.g. the AUCTION_INIT `args`), or any object with its `auctionId`
 * @param auction.auctionId auction ID
 * @param analyticsCode the code the analytics adapter is registered with
 */
export function analyticsAuctionOrtb2(auction: { auctionId: string }, analyticsCode: string): ORTB2 | undefined {
  if (auction == null || !isActivityAllowed(ACTIVITY_TRANSMIT_EIDS, activityParams(MODULE_TYPE_ANALYTICS, analyticsCode))) {
    return undefined;
  }
  return auctionInitFPD.get(auction) ??
    (auctionManager.index.getAuction({ auctionId: auction.auctionId })?.getFPD()?.global as ORTB2) ??
    historyAuctionInitFPD(auction.auctionId);
}
