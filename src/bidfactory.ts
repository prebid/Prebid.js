import { getUniqueIdentifierStr } from './utils.js';
import type { BidderCode, BidSource, ContextIdentifiers, Currency, Identifier } from "./types/common.d.ts";
import { MediaType } from "./mediaTypes.ts";
import type { DSAResponse } from "./types/ortb/ext/dsa.d.ts";
import type { EventTrackerResponse } from "./types/ortb/native.d.ts";
import { Metrics } from "./utils/perfMetrics.ts";
import { Renderer } from './Renderer.js';
import { type BID_STATUS } from "./constants.ts";
import type { DemandChain } from "./types/ortb/ext/dchain.d.ts";
import type { SafeRendererConfig } from "./adUnits.ts";

type BidIdentifiers = ContextIdentifiers & {
  src: BidSource;
  bidder: BidderCode;
  bidId: Identifier;
};

export type TakeoverMode = 'all' | 'max' | 'viewport';

/**
 * Page takeover metadata (corresponds to ORTB `bid.ext.prebid.deal.takeover`).
 * Bids from the same bidder that share a `dealId` form one takeover; the takeover module decides whether it wins.
 * @see https://github.com/prebid/Prebid.js/issues/15719
 */
export interface TakeoverMeta {
  /**
   * `all`: every ad unit in the auction, or none. `max`: as many as the takeover wins, at least `minSlots`.
   * `viewport`: every ad unit in view when bids are requested. Defaults to `max` when missing or unknown.
   */
  mode: TakeoverMode;
  /**
   * Minimum number of ad units the takeover must win in `max` and `viewport` modes.
   */
  minSlots?: number;
  /**
   * Advertisers and categories the takeover keeps out of the page's other ad units.
   */
  exclusivity?: {
    adomain?: string[];
    cat?: string[];
  };
  /**
   * Set by the takeover module to tie a takeover's bids together for analytics.
   */
  groupId?: string;
}

/**
 * Deal metadata (corresponds to ORTB `bid.ext.prebid.deal`).
 * @see https://github.com/prebid/Prebid.js/issues/15602
 */
export interface DealMeta {
  /**
   * Deal classification: 0 unknown, 1 sponsorship, 2 reservation, 3 non-reservation, 4 house.
   * Defaults to 0 when the ORTB `type` is missing or not an integer.
   */
  type: number;
  /**
   * Unadjusted contractual or nominal deal CPM, in the bid's currency.
   * The currency module converts it along with the bid's own `cpm`.
   */
  cpm?: number;
  /**
   * CPM-equivalent value the ad server ranks the deal at, after any adjustment to its price (for example for pacing or delivery), in the bid's currency.
   * The currency module converts it along with the bid's own `cpm`.
   */
  priorityAdjustedCpm?: number;
  /**
   * Delivery relative to schedule; e.g. 0.5 means half of the expected impressions have been served.
   */
  onSchedule?: number;
  /**
   * Relative precedence among deals.
   */
  priority?: number;
  /**
   * Who validated the deal metadata; Prebid Server sets `"adserver"` on metadata from bidders listed in the request's
   * `ext.prebid.as.apb`. Informational only: whether Prebid.js trusts the metadata depends on `allowPriorityBids`, not on this field.
   */
  source?: string;
  /**
   * Page takeover terms. Acted on only by the takeover module, and only for bidders the publisher accepts takeovers from.
   */
  takeover?: TakeoverMeta;
}

/**
 * Bid metadata.
 */
export interface BidMeta {
  [key: string]: unknown;
  /**
   * Advertiser domains (corresponds to ORTB `bid.adomain`).
   */
  advertiserDomains?: string[];
  /**
   * Primary category ID (corresponds to ORTB `bid.cat[0]`).
   */
  primaryCatId?: string;
  /**
   * IDs of all other categories (corresponds to ORTB `bid.cat.slice(1)`).
   */
  secondaryCatIds?: string[];
  /**
   * Creative attributes (corresponds to ORTB `bid.attr`).
   */
  attr?: number[];
  /**
   * DSA transparency information.
   */
  dsa?: DSAResponse;
  /**
   * Demand chain object.
   */
  dchain?: DemandChain
  /**
   * DSP network name.
   */
  networkName?: string;
  /**
   * DSP network ID.
   */
  networkId?: string | number;
  /**
   * The original OpenRTB `seatbid.seat` (buyer or exchange seat) of the bid.
   */
  seat?: string;
  /**
   * Deal metadata, set only for bids with a `dealId`.
   */
  deal?: DealMeta;
}

/**
 * Bid responses as provided by adapters; core then transforms these into `Bid`s
 */
export interface BaseBidResponse {
  bidderCode?: BidderCode;
  /**
   * This bid's BidRequest's `.bidId`.
   */
  requestId: Identifier;
  mediaType: MediaType;
  cpm: number;
  currency: Currency;
  /**
   * The time to live for this bid response in seconds
   */
  ttl: number;
  creativeId: string;
  /**
   * True if the CPM is the one this bidder will pay
   */
  netRevenue: boolean;
  /**
   * If the bid is associated with a Deal, this field contains the deal ID.
   * @see https://docs.prebid.org/adops/deals.html
   */
  dealId?: string;
  meta?: BidMeta;
  /**
   * If true, and deferred billing was requested for this bid, its creative will not be rendered
   * until billing is explicitly triggered with `pbjs.triggerBilling()`.
   * Useful to avoid premature firing of trackers embedded in the creative.
   */
  deferRendering?: boolean;
  /**
   * Event trackers for this bid.
   */
  eventtrackers?: EventTrackerResponse[];
  renderer?: Renderer;
  /**
   * Safe iframe renderer: script URL + optional config for `pbRenderInFrame` (set by adapter or inherited from ad unit).
   */
  safeRenderer?: SafeRendererConfig;
  /**
   * Billing tracker URL.
   */
  burl?: string;
  /**
   * View tracker URL supplied by the GAM creative.
   */
  viewUrl?: string;
  /**
   * Click URL supplied by the ad server creative (e.g. GAM).
   * Does not imply that the creative uses the CLICKTHROUGH macro.
   */
  clickUrl?: string;
}

// <format>BidResponesProperties - adapter interpretResponse properties specific to the format.
// they are included in both BidResponse and Bid types.
// Here we have only "naked" declarations, extended in banner/video/native.ts as well as modules.

export interface BannerBidResponseProperties {
  mediaType: 'banner';
}

export interface VideoBidResponseProperties {
  mediaType: 'video';
}

export interface NativeBidResponseProperties {
  mediaType: 'native';
}

export interface AudioBidResponseProperties {
  mediaType: 'audio';
}

export type BannerBidResponse = BaseBidResponse & BannerBidResponseProperties;
export type VideoBidResponse = BaseBidResponse & VideoBidResponseProperties;
export type NativeBidResponse = BaseBidResponse & NativeBidResponseProperties;
export type AudioBidResponse = BaseBidResponse & AudioBidResponseProperties;

export type BidResponse = BannerBidResponse | VideoBidResponse | NativeBidResponse | AudioBidResponse;

export interface BaseBid extends ContextIdentifiers, Required<Pick<BaseBidResponse, 'meta' | 'deferRendering'>> {
  /**
   * This bid's BidRequest's `.bidId`. Can be null in some `allowUnknownBidderCodes` scenarios.
   */
  requestId: Identifier | null;
  metrics: Metrics;
  source: BidSource;
  width: number;
  height: number;
  adId: Identifier;
  getSize(): string;
  status?: (typeof BID_STATUS)[keyof typeof BID_STATUS]
  bidderCode: BidderCode;
  adapterCode?: BidderCode;
  /**
   * CPM of this bid before currency conversions or adjustments.
   */
  originalCpm?: number;
  /**
   * Currency for `originalCpm`.
   */
  originalCurrency?: Currency;
  /**
   * If true, this bid will not fire billing trackers until they are explicitly
   * triggered with `pbjs.triggerBilling()`.
   */
  deferBilling: boolean;
  desirability: number;
  priority: number;
  /**
   * True on bids from adapters allowed both house bids and priority bids (`allowHouseBids` and `allowPriorityBids`)
   * whose `meta.deal.priority` is above 12. Such bids are eligible at CPM 0. Set by Prebid; a value set by the adapter is
   * overwritten.
   */
  houseBid?: boolean;
}

// <format>BidProperties - format specific properties of Bid objects generated by Prebid, but not in
// (or different from) adapter responses. Again,these are just naked declarations, extended in their place of
// use.

export interface BannerBidProperties {
  mediaType: 'banner';
}

export interface NativeBidProperties {
  mediaType: 'native';
}

export interface VideoBidProperties {
  mediaType: 'video' | 'audio';
  videoCacheKey?: string;
}

type BidFrom<RESP, PROPS> = BaseBid & Omit<RESP, keyof BaseBid | keyof PROPS> & PROPS;

type _BannerBid = BidFrom<BannerBidResponse, BannerBidProperties>;
type _VideoBid = BidFrom<VideoBidResponse, VideoBidProperties>;
type _NativeBid = BidFrom<NativeBidResponse, NativeBidProperties>;
type _AudioBid = _VideoBid;

type AnyBid = _BannerBid | _VideoBid | _NativeBid | _AudioBid;

// the following adds `property?: undefined` declarations for each property
// that is in some other format, to avoid requiring type casts
// every time that property is used
type NullProps<T> = { [K in keyof T]?: undefined };
type NullBid = NullProps<_BannerBid> & NullProps<_VideoBid> & NullProps<_NativeBid>;
type ExtendBid<B extends AnyBid> = B & Omit<NullBid, keyof B>;

export type BannerBid = ExtendBid<_BannerBid>;
export type VideoBid = ExtendBid<_VideoBid>;
export type NativeBid = ExtendBid<_NativeBid>;
export type AudioBid = VideoBid;

export type Bid = BannerBid | VideoBid | NativeBid | AudioBid;

// eslint-disable-next-line @typescript-eslint/no-redeclare
function Bid({ src = 'client', bidder = '', bidId, transactionId, adUnitId, auctionId }: Partial<BidIdentifiers> = {}) {
  var _bidSrc = src;

  Object.assign(this, {
    bidderCode: bidder,
    width: 0,
    height: 0,
    adId: getUniqueIdentifierStr(),
    requestId: bidId,
    transactionId,
    adUnitId,
    auctionId,
    mediaType: 'banner',
    source: _bidSrc
  });

  // returns the size of the bid creative. Concatenation of width and height by ‘x’.
  this.getSize = function () {
    return this.width + 'x' + this.height;
  };
}

export function createBid(identifiers?: Partial<BidIdentifiers>): Partial<Bid> {
  return new Bid(identifiers);
}
