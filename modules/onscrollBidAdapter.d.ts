/** Parameters accepted by the OnScroll bidder adapter. */
export interface OnscrollBidParams {
  /** Placement ID from the OnScroll publisher portal, e.g. `'plc_ab12cd34'`. */
  placementId: string | number;
  /** Static floor CPM in USD; ignored when the Price Floors module provides a floor. */
  bidFloor?: number;
  /** Override of the bid endpoint, for testing only. */
  endpoint?: string;
}

declare module '../src/adUnits' {
  interface BidderParams {
    onscroll: OnscrollBidParams;
  }
}
