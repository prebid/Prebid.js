/** Parameters accepted by the Nativo bidder adapter; none are required. */
export interface NativoBidParams {
  /** Nativo placement ID. */
  placementId?: number | string;
  /** Nativo publisher ID; sent as imp.ext.publisherId. Use the same value on every ad unit of a page. */
  publisherId?: number | string;
  /** Page URL associated with the placement; overrides the detected location. */
  url?: string;
}

declare module '../src/adUnits' {
  interface BidderParams {
    nativo: NativoBidParams;
    ntv: NativoBidParams;
  }
}
