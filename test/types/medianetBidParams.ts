import type { AdUnitBidderBid } from '../../src/adUnits.js';

export const banner: AdUnitBidderBid<'medianet'> = { bidder: 'medianet', params: { cid: '8CUX0H51C', crid: '1234567', bidfloor: 1.0 } };
export const video: AdUnitBidderBid<'medianet'> = {
  bidder: 'medianet',
  params: { cid: '8CUX0H51C', crid: '1234567', video: { mimes: ['video/mp4'], maxduration: 60, placement: 1, protocols: [2, 3] } }
};
export const stringFloor: AdUnitBidderBid<'medianet'> = { bidder: 'medianet', params: { cid: '8CUX0H51C', crid: '1234567', bidfloor: '0.5' } };
export const camelCaseFloor: AdUnitBidderBid<'medianet'> = { bidder: 'medianet', params: { cid: '8CUX0H51C', crid: '1234567', bidFloor: 0.5 } };
// @ts-expect-error - bidfloor is a number or a string
export const booleanFloor: AdUnitBidderBid<'medianet'> = { bidder: 'medianet', params: { cid: '8CUX0H51C', crid: '1234567', bidfloor: true } };
export const testSite: AdUnitBidderBid<'medianet'> = {
  bidder: 'medianet',
  params: { cid: '8CUX0H51C', crid: '1234567', site: { page: 'http://smoketesting.net/prebidtest/', domain: 'smoketesting.net', ref: 'http://smoketesting.net/prebidtest/' } }
};
// @ts-expect-error - site.isTop is a boolean
export const stringIsTop: AdUnitBidderBid<'medianet'> = { bidder: 'medianet', params: { cid: '8CUX0H51C', crid: '1234567', site: { isTop: 'yes' } } };
// @ts-expect-error - crid is required
export const missingCrid: AdUnitBidderBid<'medianet'> = { bidder: 'medianet', params: { cid: '8CUX0H51C' } };
// @ts-expect-error - cid is a string
export const numericCid: AdUnitBidderBid<'medianet'> = { bidder: 'medianet', params: { cid: 123, crid: '1234567' } };
// @ts-expect-error - video.maxduration is a number
export const stringMaxDuration: AdUnitBidderBid<'medianet'> = { bidder: 'medianet', params: { cid: '8CUX0H51C', crid: '1234567', video: { maxduration: '60' } } };
