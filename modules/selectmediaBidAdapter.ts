import { AdapterRequest, BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, NATIVE, VIDEO } from '../src/mediaTypes.js';
import {
  interpretResponse,
  isBidRequestValid,
  getUserSyncs,
  getSubdomainFromTimezone,
  buildRequestsBase,
  type TeqBlazeBidParams
} from '../libraries/teqblazeUtils/bidderUtils.ts';
import type { BidRequest, BaseBidderRequest } from '../src/adapterManager.ts';

const BIDDER_CODE = 'selectmedia';
const AD_URL = 'https://#{SUBDOMAIN}#.zxyvrtd.com/pbjs';
const GVLID = 775;
const SYNC_URL = 'https://sync.zxyvrtd.com';

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: TeqBlazeBidParams;
  }
}

enum Subdomain {
  EU = 'eu',
  US_EAST = 'us-east'
}

const subdomainMap: Record<string, Subdomain> = {
  'Europe': Subdomain.EU,
  'Africa': Subdomain.EU,
  'Atlantic': Subdomain.EU,
  'Arctic': Subdomain.EU,
  'Asia': Subdomain.EU,
  'Australia': Subdomain.US_EAST,
  'Antarctica': Subdomain.US_EAST,
  'Pacific': Subdomain.US_EAST,
  'Indian': Subdomain.US_EAST,
  'America': Subdomain.US_EAST
};

const buildRequests = (
  validBidRequests: BidRequest<typeof BIDDER_CODE>[],
  bidderRequest: BaseBidderRequest<typeof BIDDER_CODE>
): AdapterRequest => {
  const adUrl = AD_URL.replace('#{SUBDOMAIN}#', getSubdomainFromTimezone(subdomainMap, Subdomain.US_EAST));
  return buildRequestsBase({ adUrl, validBidRequests, bidderRequest });
};

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  supportedMediaTypes: [BANNER, VIDEO, NATIVE],

  isBidRequestValid: isBidRequestValid(),
  buildRequests,
  interpretResponse,
  getUserSyncs: getUserSyncs(SYNC_URL)
};

registerBidder(spec);
