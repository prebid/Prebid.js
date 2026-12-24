import type { AdUnitBidderBid } from '../../src/adUnits.js';

export const byPlacementId: AdUnitBidderBid<'msft'> = {
  bidder: 'msft',
  params: { placement_id: 11223344, allow_smaller_sizes: true, keywords: 'pet=dog,pet=cat', banner_frameworks: [1, 2] }
};
export const byPlacementIdWithMember: AdUnitBidderBid<'msft'> = { bidder: 'msft', params: { placement_id: 12345, member: 123 } };
export const omidFrameworks: AdUnitBidderBid<'msft'> = { bidder: 'msft', params: { placement_id: 12345, frameworks: [6] } };
export const oftmedia: AdUnitBidderBid<'oftmedia'> = { bidder: 'oftmedia', params: { placement_id: 12345 } };
export const msftstaila: AdUnitBidderBid<'msftstaila'> = { bidder: 'msftstaila', params: { member: 1234, inv_code: 'abc123' } };
export const projectagora: AdUnitBidderBid<'projectagora'> = { bidder: 'projectagora', params: { placement_id: 12345 } };
// @ts-expect-error - projectagora uses the Microsoft params, not the AppNexus placementId
export const projectagoraAppnexusParams: AdUnitBidderBid<'projectagora'> = { bidder: 'projectagora', params: { placementId: 12345 } };
export const byInvCode: AdUnitBidderBid<'msft'> = { bidder: 'msft', params: { member: 1234, inv_code: 'abc123' } };
// @ts-expect-error - placement_id is a number
export const stringPlacementId: AdUnitBidderBid<'msft'> = { bidder: 'msft', params: { placement_id: '11223344' } };
// @ts-expect-error - inv_code requires member
export const invCodeWithoutMember: AdUnitBidderBid<'msft'> = { bidder: 'msft', params: { inv_code: 'abc123' } };
// @ts-expect-error - placement_id cannot be combined with member and inv_code
export const allThree: AdUnitBidderBid<'msft'> = { bidder: 'msft', params: { placement_id: 1, member: 1234, inv_code: 'abc123' } };
