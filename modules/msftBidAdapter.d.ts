interface MsftOptionalBidParams {
  /** Allow ads smaller than the ad unit's sizes to serve. Defaults to `false`. */
  allow_smaller_sizes?: boolean;
  /** Return the net price after publisher payment rules are applied. */
  use_pmt_rule?: boolean;
  /** Slot-level keywords as a comma-delimited string, e.g. `'pet=dog,pet=cat,brand=oldroy'`. */
  keywords?: string;
  /** Identifies the third-party source of the impression. */
  traffic_source_code?: string;
  /** Unencoded publisher click-tracking URL. */
  pubclick?: string;
  /** Predefined reporting value; must be registered in Microsoft Monetize before it is logged. */
  ext_inv_code?: string;
  /** ID of an externally generated auction. */
  ext_imp_id?: string;
  /** Banner API frameworks the publisher supports. */
  banner_frameworks?: number[];
  /** API frameworks; a list containing `6` (OMID) declares OMID support. */
  frameworks?: number[];
}

interface MsftPlacementIdParams extends MsftOptionalBidParams {
  /** Microsoft Monetize placement ID. */
  placement_id: number;
  /** Microsoft Monetize member ID. */
  member?: number;
  inv_code?: never;
}

interface MsftInvCodeParams extends MsftOptionalBidParams {
  placement_id?: never;
  /** Microsoft Monetize member ID. */
  member: number;
  /** Microsoft Monetize inventory code. */
  inv_code: string;
}

/** Parameters accepted by the Microsoft bidder adapter: either `placement_id` (optionally with `member`), or `member` together with `inv_code`. */
export type MsftBidderParams = MsftPlacementIdParams | MsftInvCodeParams;

declare module '../src/adUnits' {
  interface BidderParams {
    msft: MsftBidderParams;
    oftmedia: MsftBidderParams;
    msftstaila: MsftBidderParams;
    projectagora: MsftBidderParams;
  }
}
