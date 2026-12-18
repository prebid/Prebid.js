import { registerBidder } from '../src/adapters/bidderFactory.js';
import { createTazBidderSpec, type TazBidParams } from '../libraries/tazUtils/bidderUtils.js';

const BIDDER_CODE = 'azberry';
const GVLID = 1548;

export type AzberryBidParams = TazBidParams;

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: AzberryBidParams;
  }
}

export const ENDPOINTS = {
  us: 'https://us1rtb.oneadtag.com/api/v1/bid',
  eu: 'https://eu1rtb.oneadtag.com/api/v1/bid',
  ap: 'https://ap1rtb.oneadtag.com/api/v1/bid'
} as const;

export const SYNC_URL = 'https://us1rtb-user-sync.oneadtag.com/api/v1/sync/start';

export const SYNC_SID = 'prebidaz';

export const TEST_SID = 'test-azberry-prebidjs';

export const spec = createTazBidderSpec({
  code: BIDDER_CODE,
  gvlid: GVLID,
  endpoints: ENDPOINTS,
  syncUrl: SYNC_URL,
  syncSid: SYNC_SID,
  testSid: TEST_SID
});

registerBidder(spec);
