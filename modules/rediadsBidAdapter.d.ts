import type { BidderCode } from '../src/types/common.d.ts';

export interface RediadsBidderParams {
  /**
   * Account ID generated on the Rediads platform.
   */
  account_id: string | number;
  /**
   * Ad slot ID generated on the platform. Sent as imp.tagid.
   */
  slot?: string | number;
  /**
   * Host label(s) in front of rediads.com, e.g. 'bidding2'. Only to be used if the Rediads team provides one.
   */
  endpoint?: string;
}

declare module '../src/adUnits' {
  interface BidderParams {
    rediads: RediadsBidderParams;
  }
}

declare module '../src/bidderSettings' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface BidderSettings<B extends BidderCode> {
    /**
     * Rediads: gzip the request body. Off by default. Set as pbjs.bidderSettings.rediads.gzipEnabled.
     */
    gzipEnabled?: boolean;
  }
}
