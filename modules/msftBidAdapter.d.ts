import type { RequireAtLeastOne } from '../src/types/objects.d.ts';

interface MsftBidderParamsBase {
  /** Placement ID. */
  placement_id?: number;
  /** Member ID; required with `inv_code`. */
  member?: number;
  /** Inventory code, used with `member` when `placement_id` is not set. */
  inv_code?: string;
  allow_smaller_sizes?: boolean;
  use_pmt_rule?: boolean;
  /** Impression-level keywords as a comma-delimited string, e.g. `'pet=cat,food,brand=fancyfeast'`. */
  keywords?: string;
  traffic_source_code?: string;
  /** Publisher click URL. */
  pubclick?: string;
  ext_inv_code?: string;
  /** Overrides the impression ID. */
  ext_imp_id?: string;
  /** Banner API frameworks (`imp.banner.api`). */
  banner_frameworks?: number[];
}

/** Parameters accepted by the Microsoft bidder adapter: `placement_id`, or `member` with `inv_code`. */
export type MsftBidderParams = RequireAtLeastOne<MsftBidderParamsBase, 'placement_id' | 'inv_code'>;

declare module '../src/adUnits' {
  interface BidderParams {
    msft: MsftBidderParams;
    oftmedia: MsftBidderParams;
    msftstaila: MsftBidderParams;
    projectagora: MsftBidderParams;
  }
}
