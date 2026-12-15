import { BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, NATIVE, VIDEO } from '../src/mediaTypes.js';
import {
  isBidRequestValid,
  interpretResponse,
  buildRequestsBase,
  getUserSyncs,
  getSubdomainFromTimezone,
  type TeqBlazeBidParams
} from '../libraries/teqblazeUtils/bidderUtils.ts';
import type { BaseBidderRequest, BidRequest } from '../src/adapterManager.ts';

const BIDDER_CODE = 'm152';
const AD_URL = 'https://#{SUBDOMAIN}#.152media-ssp.com/pbjs';
const GVLID = 1111;
const SYNC_URL = 'https://cs.152media-ssp.com';

export type M152BidParams = TeqBlazeBidParams & { region?: string };

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: M152BidParams;
  }
}

enum Subdomain {
  EU = 'eu',
  US_EAST = 'east'
}

const subdomainFromRegionMap: Record<string, string> = {
  eu: Subdomain.EU,
  'us-east': Subdomain.US_EAST
};

const subdomainFromTimezoneMap: Record<string, Subdomain> = {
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

const buildRequests = (validBidRequests: BidRequest<string>[] = [], bidderRequest: BaseBidderRequest<string>) => {
  const region = validBidRequests[0].params?.region as string;
  const subdomain = subdomainFromRegionMap[region] || getSubdomainFromTimezone(subdomainFromTimezoneMap, Subdomain.US_EAST);
  const adUrl = AD_URL.replace('#{SUBDOMAIN}#', subdomain);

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
