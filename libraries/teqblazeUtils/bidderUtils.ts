import type { CreativeAttribute } from 'iab-adcom';
import type { Device } from 'iab-openrtb/v25';

import { BANNER, NATIVE, VIDEO } from '../../src/mediaTypes.js';
import type {
  BaseBidderRequest,
  BidRequest
} from '../../src/adapterManager.ts';
import type {
  AdapterRequest,
  AdapterResponse,
  ServerResponse
} from '../../src/adapters/bidderFactory.ts';
import {
  CONSENT_GDPR,
  CONSENT_GPP,
  CONSENT_USP,
  type ConsentData
} from '../../src/consentHandler.ts';
import type { SyncType } from '../../src/userSync.ts';
import type { BidderCode, Size } from '../../src/types/common.d.ts';
import type { DeepPartial } from '../../src/types/objects.d.ts';
import { getTimeZone } from '../timezone/timezone.js';

const PROTOCOL_PATTERN = /^[a-z0-9.+-]+:/i;

// ── TeqBlaze-specific types ───────────────────────────────────────────────────

type Mode = 'every' | 'some';

export type TeqBlazeBidParams =
  | { placementId: string | number; endpointId?: string | number }
  | { placementId?: string | number; endpointId: string | number };

interface RequestBody {
  deviceWidth: number;
  deviceHeight: number;
  language: string;
  secure: 0 | 1;
  host: string;
  page: string;
  placements: Placement[];
  coppa: 0 | 1;
  tmax: number;
  bcat?: string[];
  badv?: string[];
  bapp?: string[];
  ccpa?: string;
  gdpr?: { consentString: string };
  gpp?: string;
  gpp_sid?: number[];
  device?: DeepPartial<Device>;
}

interface Placement {
  bidId: string;
  schain: unknown;
  bidfloor: number | undefined;
  floors?: Record<string, number>;
  adFormat?: typeof BANNER | typeof VIDEO | typeof NATIVE;
  sizes?: Size | Size[];
  playerSize?: Size | Size[];
  minduration?: number;
  maxduration?: number;
  mimes?: string[];
  protocols?: number[];
  startdelay?: number;
  placement?: number;
  plcmt?: number;
  skip?: number | boolean;
  skipafter?: number;
  minbitrate?: number;
  maxbitrate?: number;
  delivery?: number[];
  playbackmethod?: number[];
  api?: number[];
  linearity?: number;
  native?: unknown;
  ext?: { tid?: string };
  eids?: unknown[];
  gpid?: string;
  battr?: CreativeAttribute[];
  placementId?: string | number;
  endpointId?: string | number;
  type?: 'publisher' | 'network';
}

interface PlacementProcessingConfig {
  addPlacementType?: (bid: BidRequest<BidderCode>, bidderRequest: BaseBidderRequest<BidderCode>, placement: Placement) => void;
  addCustomFieldsToPlacement?: (bid: BidRequest<BidderCode>, bidderRequest: BaseBidderRequest<BidderCode>, placement: Placement) => void;
}

interface BuildRequestsBaseConfig {
  adUrl: string;
  validBidRequests: BidRequest<BidderCode>[];
  bidderRequest: BaseBidderRequest<BidderCode>;
  placementProcessingFunction?: (bid: BidRequest<BidderCode>, bidderRequest: BaseBidderRequest<BidderCode>) => Placement;
}

// ── Implementation ────────────────────────────────────────────────────────────

const isBidResponseValid = (bid: any): boolean => {
  if (!bid.requestId || !bid.cpm || !bid.creativeId || !bid.ttl || !bid.currency) {
    return false;
  }

  switch (bid.mediaType) {
    case BANNER:
      return Boolean(bid.width && bid.height && bid.ad);
    case VIDEO:
      return Boolean(bid.vastUrl || bid.vastXml);
    case NATIVE:
      return Boolean(bid.native && bid.native.impressionTrackers && bid.native.impressionTrackers.length);
    default:
      return false;
  }
};

const toArray = (sizes: Size | Size[]): Size[] => {
  if (Array.isArray(sizes[0])) {
    return sizes as Size[];
  }

  return [sizes as Size];
};

const getFloors = (bid: BidRequest<BidderCode>, placement: Placement): { bidFloor: number; floors?: Record<string, number> } => {
  const floors: Record<string, number> = {};

  if (!bid.getFloor) {
    return { bidFloor: 0 };
  }

  try {
    if (placement.adFormat === NATIVE) {
      const bidFloor = bid.getFloor({ currency: 'USD', mediaType: NATIVE, size: '*' }).floor;
      return { bidFloor: bidFloor ?? 0 };
    }

    const sizes: Size[] = toArray(placement.sizes || placement.playerSize);

    for (let i = 0; i < sizes.length; i++) {
      const size = sizes[i];
      const floor = bid.getFloor({ currency: 'USD', mediaType: placement.adFormat, size }).floor;

      if (floor) floors[`${size[0]}x${size[1]}`] = floor;
    }

    const keys = Object.keys(floors);

    return {
      bidFloor: keys.length ? floors[keys[0]] : 0,
      floors: keys.length ? floors : undefined
    };
  } catch {
    return { bidFloor: 0 };
  }
};

const createBasePlacement = (bid: BidRequest<BidderCode>, bidderRequest: BaseBidderRequest<BidderCode>): Placement => {
  const { bidId, mediaTypes, transactionId, userIdAsEids, ortb2Imp } = bid;
  const schain = bidderRequest?.ortb2?.source?.ext?.schain || {};

  const placement: Placement = {
    bidId,
    schain,
    bidfloor: 0
  };

  if (mediaTypes && mediaTypes[BANNER]) {
    placement.adFormat = BANNER;
    placement.sizes = mediaTypes[BANNER].sizes;
    placement.battr = mediaTypes[BANNER].battr;
  } else if (mediaTypes && mediaTypes[VIDEO]) {
    placement.adFormat = VIDEO;
    placement.playerSize = mediaTypes[VIDEO].playerSize;
    placement.minduration = mediaTypes[VIDEO].minduration;
    placement.maxduration = mediaTypes[VIDEO].maxduration;
    placement.mimes = mediaTypes[VIDEO].mimes;
    placement.protocols = mediaTypes[VIDEO].protocols;
    placement.startdelay = mediaTypes[VIDEO].startdelay;
    placement.placement = mediaTypes[VIDEO].placement;
    placement.plcmt = mediaTypes[VIDEO].plcmt;
    placement.skip = mediaTypes[VIDEO].skip;
    placement.skipafter = mediaTypes[VIDEO].skipafter;
    placement.minbitrate = mediaTypes[VIDEO].minbitrate;
    placement.maxbitrate = mediaTypes[VIDEO].maxbitrate;
    placement.delivery = mediaTypes[VIDEO].delivery;
    placement.playbackmethod = mediaTypes[VIDEO].playbackmethod;
    placement.api = mediaTypes[VIDEO].api;
    placement.linearity = mediaTypes[VIDEO].linearity;
    placement.battr = mediaTypes[VIDEO].battr;
  } else if (mediaTypes && mediaTypes[NATIVE]) {
    placement.native = mediaTypes[NATIVE];
    placement.adFormat = NATIVE;
  }

  const { bidFloor, floors } = getFloors(bid, placement);
  placement.bidfloor = bidFloor;

  if (floors) {
    placement.floors = floors;
  }

  if (transactionId) {
    placement.ext = placement.ext || {};
    placement.ext.tid = transactionId;
  }

  if (userIdAsEids && userIdAsEids.length) {
    placement.eids = userIdAsEids;
  }

  if (ortb2Imp?.ext?.gpid) {
    placement.gpid = ortb2Imp.ext.gpid as string;
  }

  return placement;
};

const defaultPlacementType = (bid: BidRequest<BidderCode>, _bidderRequest: BaseBidderRequest<BidderCode>, placement: Placement): void => {
  const { placementId, endpointId } = bid.params as TeqBlazeBidParams;

  if (placementId) {
    placement.placementId = placementId;
    placement.type = 'publisher';
  } else if (endpointId) {
    placement.endpointId = endpointId;
    placement.type = 'network';
  }
};

const checkIfObjectHasKey = (keys: string[], obj: Record<string, unknown>, mode: Mode = 'some'): boolean => {
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const val = obj[key];

    if (mode === 'some' && val) return true;
    if (mode === 'every' && !val) return false;
  }

  return mode === 'every';
};

export const getSubdomainFromTimezone = <T>(subdomainMap: Record<string, T>, defaultValue: T): T => {
  try {
    const timezone = getTimeZone().split('/')[0];
    return subdomainMap[timezone] || defaultValue;
  } catch (err) {
    return defaultValue;
  }
};

export const isBidRequestValid =
    (keys: string[] = ['placementId', 'endpointId'], mode?: Mode) =>
      (bid: BidRequest<BidderCode>): boolean => {
        const { params, bidId, mediaTypes } = bid;
        let valid = Boolean(bidId && params && checkIfObjectHasKey(keys, params, mode));

        if (mediaTypes && mediaTypes[BANNER]) {
          valid = valid && Boolean(mediaTypes[BANNER] && mediaTypes[BANNER].sizes);
        } else if (mediaTypes && mediaTypes[VIDEO]) {
          valid = valid && Boolean(mediaTypes[VIDEO] && mediaTypes[VIDEO].playerSize);
        } else if (mediaTypes && mediaTypes[NATIVE]) {
          valid = valid && Boolean(mediaTypes[NATIVE]);
        } else {
          valid = false;
        }

        return valid;
      };

export const buildRequestsBase = (config: BuildRequestsBaseConfig): AdapterRequest => {
  const { adUrl, validBidRequests, bidderRequest } = config;
  const placementProcessingFunction = config.placementProcessingFunction || buildPlacementProcessingFunction();
  const device = bidderRequest?.ortb2?.device;
  const page = bidderRequest?.refererInfo?.page || '';

  const proto = PROTOCOL_PATTERN.exec(page);
  const protocol = proto?.[0];

  const placements: Placement[] = [];
  const request: RequestBody = {
    deviceWidth: device?.w || 0,
    deviceHeight: device?.h || 0,
    language: device?.language?.split('-')[0] || '',
    secure: protocol === 'https:' ? 1 : 0,
    host: bidderRequest?.refererInfo?.domain || '',
    page,
    placements,
    coppa: bidderRequest?.ortb2?.regs?.coppa ? 1 : 0,
    tmax: bidderRequest.timeout,
    bcat: bidderRequest?.ortb2?.bcat,
    badv: bidderRequest?.ortb2?.badv,
    bapp: bidderRequest?.ortb2?.bapp
  };

  if (bidderRequest.uspConsent) {
    request.ccpa = bidderRequest.uspConsent;
  }

  if (bidderRequest.gdprConsent) {
    request.gdpr = {
      consentString: bidderRequest.gdprConsent.consentString
    };
  }

  if (bidderRequest.gppConsent) {
    request.gpp = bidderRequest.gppConsent.gppString;
    request.gpp_sid = bidderRequest.gppConsent.applicableSections;
  } else if (bidderRequest.ortb2?.regs?.gpp) {
    request.gpp = bidderRequest.ortb2.regs.gpp;
    request.gpp_sid = bidderRequest.ortb2.regs.gpp_sid;
  }

  if (bidderRequest?.ortb2?.device) {
    request.device = bidderRequest.ortb2.device;
  }

  const len = validBidRequests.length;
  for (let i = 0; i < len; i++) {
    const bid = validBidRequests[i];
    placements.push(placementProcessingFunction(bid, bidderRequest));
  }

  return {
    method: 'POST',
    url: adUrl,
    data: request
  };
};

export const buildRequests =
    (adUrl: string) =>
      (validBidRequests: BidRequest<BidderCode>[] = [], bidderRequest: BaseBidderRequest<BidderCode>): AdapterRequest => {
        const placementProcessingFunction = buildPlacementProcessingFunction();

        return buildRequestsBase({ adUrl, validBidRequests, bidderRequest, placementProcessingFunction });
      };

export function interpretResponseBuilder({ addtlBidValidation = (_bid: any): boolean => true } = {}) {
  return function (serverResponse: ServerResponse): AdapterResponse {
    const response = [];
    for (let i = 0; i < serverResponse.body.length; i++) {
      const resItem = serverResponse.body[i];
      if (isBidResponseValid(resItem) && addtlBidValidation(resItem)) {
        const advertiserDomains = resItem.adomain && resItem.adomain.length ? resItem.adomain : [];
        resItem.meta = { ...resItem.meta, advertiserDomains };

        response.push(resItem);
      }
    }

    return response;
  };
}

export const interpretResponse = interpretResponseBuilder();

export const getUserSyncs = (syncUrl: string) => (
  syncOptions: { iframeEnabled: boolean; pixelEnabled: boolean },
  _serverResponses: ServerResponse[],
  gdprConsent: null | ConsentData[typeof CONSENT_GDPR],
  uspConsent: null | ConsentData[typeof CONSENT_USP],
  gppConsent: null | ConsentData[typeof CONSENT_GPP],
  coppa: boolean
): { type: SyncType; url: string }[] => {
  if (!syncOptions.iframeEnabled && !syncOptions.pixelEnabled) {
    return [];
  }

  const type: SyncType = syncOptions.iframeEnabled ? 'iframe' : 'image';
  let url = syncUrl + `/${type}?pbjs=1`;

  if (gdprConsent && gdprConsent.consentString) {
    if (typeof gdprConsent.gdprApplies === 'boolean') {
      url += `&gdpr=${Number(gdprConsent.gdprApplies)}&gdpr_consent=${gdprConsent.consentString}`;
    } else {
      url += `&gdpr=0&gdpr_consent=${gdprConsent.consentString}`;
    }
  }

  if (uspConsent) {
    url += `&ccpa_consent=${uspConsent}`;
  }

  if (gppConsent?.gppString && gppConsent?.applicableSections?.length) {
    url += '&gpp=' + gppConsent.gppString;
    url += '&gpp_sid=' + gppConsent.applicableSections.join(',');
  }

  url += `&coppa=${coppa ? 1 : 0}`;

  return [{
    type,
    url
  }];
};

export const buildPlacementProcessingFunction =
    (config?: PlacementProcessingConfig) =>
      (bid: BidRequest<BidderCode>, bidderRequest: BaseBidderRequest<BidderCode>): Placement => {
        const addPlacementType = config?.addPlacementType ?? defaultPlacementType;

        const placement = createBasePlacement(bid, bidderRequest);

        addPlacementType(bid, bidderRequest, placement);

        if (config?.addCustomFieldsToPlacement) {
          config.addCustomFieldsToPlacement(bid, bidderRequest, placement);
        }

        return placement;
      };
