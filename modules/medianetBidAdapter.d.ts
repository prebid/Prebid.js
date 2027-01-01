import type { ORTBImp } from '../src/types/ortb/request.d.ts';

/** Parameters accepted by the Media.net bidder adapter. */
export interface MedianetBidParams {
  /** Customer ID issued by Media.net. */
  cid: string;
  /** Placement ID issued by Media.net. */
  crid: string;
  bidfloor?: number | string;
  /** @deprecated use `bidfloor` */
  bidFloor?: number | string;
  /** Overrides the detected page details; for testing only. */
  site?: {
    page?: string;
    domain?: string;
    ref?: string;
    isTop?: boolean;
  };
  /** OpenRTB video params; merged with `mediaTypes.video`. */
  video?: Partial<NonNullable<ORTBImp['video']>>;
}

declare module '../src/adUnits' {
  interface BidderParams {
    medianet: MedianetBidParams;
  }
}
