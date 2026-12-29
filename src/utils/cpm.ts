import type { BidRequest } from '../adapterManager.js';
import { auctionManager } from '../auctionManager.js';
import { bidderSettings } from '../bidderSettings.js';
import type { Bid } from '../bidfactory.js';
import type { BidderCode } from '../types/common.js';
import { logError } from '../utils.js';

export type BidAdjustmentFn = (cpm: number, bid: Bid, bidRequest: BidRequest<BidderCode> | undefined | null) => number;

/**
 * Resolve a bidder-scoped hook (`bidCpmAdjustment`, `bidDesirabilityAdjustment`, …) using the same
 * precedence as publisher settings: `getOwn(bidderCode)` wins, otherwise adapter vs bidder depending on
 * `adjustAlternateBids` on the adapter scope.
 */
export function getBidAdjustmentFn(bid: Bid, bs: any, key: string, bidRequest?: BidRequest<BidderCode> | null): BidAdjustmentFn | undefined {
  const adapterCode = bid?.adapterCode;
  const bidderCode = bid?.bidderCode || bidRequest?.bidder;
  const adjustAlternateBids = bs.get(bid?.adapterCode, 'adjustAlternateBids');
  return bs.getOwn(bidderCode, key) || bs.get(adjustAlternateBids ? adapterCode : bidderCode, key);
}

export function adjustCpm(cpm: number, bidResponse: Bid, bidRequest?: BidRequest<BidderCode> | null, { index = auctionManager.index, bs = bidderSettings }: { index?: any; bs?: any } = {}): number {
  bidRequest = bidRequest || index.getBidRequest(bidResponse);
  const bidCpmAdjustment = getBidAdjustmentFn(bidResponse, bs, 'bidCpmAdjustment', bidRequest);
  if (bidCpmAdjustment && typeof bidCpmAdjustment === 'function') {
    try {
      return bidCpmAdjustment(cpm, Object.assign({}, bidResponse), bidRequest);
    } catch (e) {
      logError('Error during bid adjustment', e);
    }
  }
  return cpm;
}
