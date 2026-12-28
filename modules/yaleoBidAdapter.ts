import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { pbsExtensions } from '../libraries/pbsExtensions/pbsExtensions.js';
import { getUserSyncParams } from '../libraries/userSyncUtils/userSyncUtils.js';
import { BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { config } from '../src/config.js';
import type { CONSENT_GDPR, CONSENT_GPP, CONSENT_USP, ConsentDataForKey } from '../src/consentHandler.js';
import { BANNER } from '../src/mediaTypes.js';
import { getParameterByName, logWarn, memoize } from '../src/utils.js';

interface YaleoBidParams {
  /**
   * Yaleo placement ID.
   */
  placementId: string;
  /**
   * Member ID.
   * @default 3927
   */
  memberId?: number;
  /**
   * Maximum CPM value. Bids with a CPM higher than the specified value will be rejected.
   */
  maxCpm?: number;
  /**
   * Renders the ad unit in the dark theme.
   */
  forceDarkTheme?: boolean;
}

interface YaleoConfig {
  /**
   * Overrides the bidder endpoint URL. Must be one of the approved HTTPS Yaleo
   * endpoints; any other value is ignored. Defaults to the production endpoint.
   */
  endpoint?: string;
}

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: YaleoBidParams;
  }
}

declare module '../src/config' {
  interface Config {
    [BIDDER_CODE]?: YaleoConfig;
  }
}

const BIDDER_CODE = 'yaleo';
const AUDIENZZ_VENDOR_ID = 783;
const DEFAULT_ENDPOINT = 'https://bidder.yaleo.com/prebid';
const ALLOWED_ENDPOINTS = new Set([DEFAULT_ENDPOINT, 'https://dev-bidder.yaleo.com/prebid']);
const DEFAULT_TTL = 300;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const XANDR_GETUID_URL = 'https://ib.adnxs.com/getuid?';
const XANDR_UID_MACRO = '$UID';
const XANDR_VENDOR_ID = 32;
const SYNC_VENDOR_IDS = [AUDIENZZ_VENDOR_ID, XANDR_VENDOR_ID];
const DEVICE_ACCESS_PURPOSE_ID = 1;
const REQUIRE_CONSENT_RESTRICTION = 1;

const converter = ortbConverter<typeof BIDDER_CODE>({
  context: {
    netRevenue: true,
    ttl: DEFAULT_TTL,
  },
  processors: pbsExtensions,
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);
    if (getParameterByName('yaleo_test').toUpperCase() === 'TRUE') {
      request.test = 1;
    }
    return request;
  },
});

const warnOnceAboutIgnoredEndpointOverride = memoize((endpointOverride: string) =>
  logWarn(`${BIDDER_CODE}: ignoring unapproved endpoint override "${endpointOverride}"`));

const resolveEndpoint = (): string => {
  const customEndpoint = config.getConfig(BIDDER_CODE)?.endpoint;
  if (!customEndpoint) {
    return DEFAULT_ENDPOINT;
  }
  if (!ALLOWED_ENDPOINTS.has(customEndpoint)) {
    warnOnceAboutIgnoredEndpointOverride(customEndpoint);
    return DEFAULT_ENDPOINT;
  }
  return customEndpoint;
};

const getOptionalParamWarnings = ({ memberId, maxCpm, forceDarkTheme }: YaleoBidParams): string[] => {
  const warnings: string[] = [];
  if (memberId !== undefined && !(Number.isInteger(memberId) && memberId >= 1)) {
    warnings.push(`memberId must be a positive integer, got "${memberId}"`);
  }
  if (maxCpm !== undefined && !(Number.isFinite(maxCpm) && maxCpm >= 0)) {
    warnings.push(`maxCpm must be a number greater than or equal to 0, got "${maxCpm}"`);
  }
  if (forceDarkTheme !== undefined && typeof forceDarkTheme !== 'boolean') {
    warnings.push(`forceDarkTheme must be a boolean, got "${forceDarkTheme}"`);
  }
  return warnings;
};

const isBidRequestValid: BidderSpec<typeof BIDDER_CODE>['isBidRequestValid'] = (request) => {
  const { params } = request;
  if (typeof params?.placementId !== 'string' || !UUID_PATTERN.test(params.placementId.trim())) {
    logWarn(`${BIDDER_CODE}: placementId must be a UUID, got "${params?.placementId}"`);
    return false;
  }

  // Only warn: rejecting would drop bids the endpoint accepts, e.g. with memberId '3927'.
  getOptionalParamWarnings(params).forEach((warning) => logWarn(`${BIDDER_CODE}: ${warning}`));

  return true;
};

const buildRequests: BidderSpec<typeof BIDDER_CODE>['buildRequests'] = (validBidRequests, bidderRequest) => {
  const ortbRequest = converter.toORTB({
    bidRequests: validBidRequests,
    bidderRequest,
  });

  return {
    url: resolveEndpoint(),
    method: 'POST',
    data: ortbRequest,
  };
};

const interpretResponse: BidderSpec<typeof BIDDER_CODE>['interpretResponse'] = (serverResponse, bidderRequest) => {
  const response = converter.fromORTB({
    response: serverResponse.body,
    request: bidderRequest.data,
  });

  return response;
};

type GdprConsent = null | ConsentDataForKey<typeof CONSENT_GDPR>;
type UspConsent = null | ConsentDataForKey<typeof CONSENT_USP>;
type GppConsent = null | ConsentDataForKey<typeof CONSENT_GPP>;
type VendorData = NonNullable<GdprConsent>['vendorData'] | undefined;

const hasOptedOutOfSale = (uspConsent: UspConsent): boolean => uspConsent?.[2] === 'Y';

// Not hasVendorPurposeConsent: it only knows the purpose declarations of vendors in the build, which leaves out Xandr.
const isDeviceAccessRestrictedByPublisher = (vendorData: VendorData, vendorId: number): boolean => {
  const restriction = vendorData?.publisher?.restrictions?.[DEVICE_ACCESS_PURPOSE_ID]?.[vendorId];
  return restriction != null && restriction !== REQUIRE_CONSENT_RESTRICTION;
};

const hasDeviceAccessConsent = (gdprConsent: GdprConsent): boolean => {
  const vendorData = gdprConsent?.vendorData;
  return (
    !!gdprConsent?.consentString &&
    vendorData?.purpose?.consents?.[DEVICE_ACCESS_PURPOSE_ID] === true &&
    SYNC_VENDOR_IDS.every((vendorId) =>
      vendorData?.vendor?.consents?.[vendorId] === true && !isDeviceAccessRestrictedByPublisher(vendorData, vendorId))
  );
};

// Matches /setuid, which treats missing GDPR data as GDPR applying.
const canSyncXandrUid = (gdprConsent: GdprConsent): boolean =>
  gdprConsent?.gdprApplies === false || hasDeviceAccessConsent(gdprConsent);

const getSetUidUrl = (gdprConsent: GdprConsent, uspConsent: UspConsent, gppConsent: GppConsent): string => {
  const params = Object.entries(getUserSyncParams(gdprConsent, uspConsent, gppConsent))
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
  params.push(`uid=${XANDR_UID_MACRO}`);
  return `${new URL('/setuid', resolveEndpoint()).href}?${params.join('&')}`;
};

const getUserSyncs: BidderSpec<typeof BIDDER_CODE>['getUserSyncs'] = (syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent, coppa) => {
  if (!syncOptions.pixelEnabled || coppa || hasOptedOutOfSale(uspConsent) || !canSyncXandrUid(gdprConsent)) {
    return [];
  }
  return [{ type: 'image', url: `${XANDR_GETUID_URL}${encodeURIComponent(getSetUidUrl(gdprConsent, uspConsent, gppConsent))}` }];
};

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  buildRequests,
  code: BIDDER_CODE,
  getUserSyncs,
  gvlid: AUDIENZZ_VENDOR_ID,
  interpretResponse,
  isBidRequestValid,
  supportedMediaTypes: [BANNER],
};

registerBidder(spec);
