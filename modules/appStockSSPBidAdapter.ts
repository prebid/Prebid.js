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

const BIDDER_CODE = 'appStockSSP';
const AD_URL = 'https://#{SUBDOMAIN}#.al-ad.com/pbjs';
const GVLID = 1223;
const SYNC_URL = 'https://csync.al-ad.com';

export type AppStockSSPBidParams = TeqBlazeBidParams & { region?: string };

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: AppStockSSPBidParams;
  }
}

enum Subdomain {
  EU = 'ortb-eu',
  US_EAST = 'lb',
  APAC = 'ortb-apac'
}

const subdomainFromRegionMap: Record<string, string> = {
  eu: Subdomain.EU,
  'us-east': Subdomain.US_EAST,
  apac: Subdomain.APAC
};

const subdomainFromTimezoneMap: Record<string, Subdomain> = {
  'Europe': Subdomain.EU,
  'Africa': Subdomain.EU,
  'Atlantic': Subdomain.EU,
  'Arctic': Subdomain.EU,
  'Asia': Subdomain.APAC,
  'Australia': Subdomain.APAC,
  'Pacific': Subdomain.APAC,
  'Indian': Subdomain.APAC,
  'Antarctica': Subdomain.US_EAST,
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
