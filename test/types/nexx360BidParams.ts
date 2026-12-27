import type { AdUnitBidderBid } from '../../src/adUnits.js';

export const ssps: AdUnitBidderBid<'nexx360'> = {
  bidder: 'nexx360',
  params: { tagId: 'testTag', enabledSsps: ['appnexus'], disabledSsps: ['criteo'] }
};
// @ts-expect-error - enabledSsps are strings
export const numericEnabledSsps: AdUnitBidderBid<'nexx360'> = { bidder: 'nexx360', params: { tagId: 'testTag', enabledSsps: [1] } };
// @ts-expect-error - disabledSsps are strings
export const numericDisabledSsps: AdUnitBidderBid<'nexx360'> = { bidder: 'nexx360', params: { tagId: 'testTag', disabledSsps: [1] } };
