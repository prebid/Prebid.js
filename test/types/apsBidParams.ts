import type { AdUnitBidderBid } from '../../src/adUnits.js';

export const noParams: AdUnitBidderBid<'aps'> = { bidder: 'aps', params: {} };
// @ts-expect-error - aps takes no bid params
export const withParams: AdUnitBidderBid<'aps'> = { bidder: 'aps', params: { accountID: 1234 } };
