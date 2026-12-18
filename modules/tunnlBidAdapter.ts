import { registerBidder } from '../src/adapters/bidderFactory.js';
import { createTazBidderSpec, type TazBidParams } from '../libraries/tazUtils/bidderUtils.js';

const BIDDER_CODE = 'tunnl';
const GVLID = 540;

export type TunnlBidParams = TazBidParams;

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: TunnlBidParams;
  }
}

export const ENDPOINTS = {
  us: 'https://us1.rapidtag.net/api/v1/bid',
  eu: 'https://eu1.rapidtag.net/api/v1/bid',
  ap: 'https://ap1.rapidtag.net/api/v1/bid'
} as const;

export const SYNC_URL = 'https://us1rtb-user-sync.rapidtag.net/api/v1/sync/start';

export const SYNC_SID = 'prebid';

export const TEST_SID = 'test-tunnl-prebidjs';

export const spec = createTazBidderSpec({
  code: BIDDER_CODE,
  gvlid: GVLID,
  endpoints: ENDPOINTS,
  syncUrl: SYNC_URL,
  syncSid: SYNC_SID,
  testSid: TEST_SID
});

registerBidder(spec);
