export interface TerceptAnalyticsAdapterOptions {
  /**
   * Publisher ID assigned by Tercept.
   */
  pubId: number;

  /**
   * Publisher key assigned by Tercept.
   */
  pubKey: number;

  /**
   * Hostname of the Tercept analytics endpoint.
   */
  hostName?: string;

  /**
   * Path of the Tercept analytics endpoint.
   */
  pathName?: string;

  /**
   * Milliseconds to wait after `AUCTION_END` before flushing the batched
   * event payload.
   */
  analyticsBatchTimeout?: number;

  /**
   * Late answers (bid responses, no-bids and bidder errors that arrive after `AUCTION_END`) and render results,
   * sent as events. Off unless set. `true` turns them on with the defaults; an object turns them on unless
   * `enabled` is `false`.
   */
  postAuctionEvents?: boolean | TerceptPostAuctionEventsOptions;
}

export interface TerceptPostAuctionEventsOptions {
  /**
   * Turns all post-auction events on or off. Defaults to true when the object is given.
   */
  enabled?: boolean;

  /**
   * Send `lateBidResponse`, `lateNoBid` and `lateBidderError` events. Defaults to true.
   */
  lateAnswers?: boolean;

  /**
   * Send `adRenderSucceeded` and `adRenderFailed` events. Defaults to true. When render events are off, render
   * results are recorded on the bid in the auction batch, as before this option existed.
   */
  renders?: boolean;

  /**
   * Milliseconds buffered events wait for another request to ride on before they are sent on their own.
   * Defaults to 10000.
   */
  maxWait?: number;

  /**
   * Most events per request, and the number of waiting events that triggers a send on its own. Defaults to 25;
   * values are kept between 10 and 100. Requests sent on their own are also split to fit in 64 KB.
   */
  perRequest?: number;
}

declare module '../libraries/analyticsAdapter/AnalyticsAdapter' {
  interface AnalyticsProviderConfig {
    tercept: {
      options: TerceptAnalyticsAdapterOptions
    }
  }
}
