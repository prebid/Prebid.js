import { isArray, isEmpty } from '../src/utils.js';
import { type AdapterRequest, type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER } from '../src/mediaTypes.js';
import { convertOrtbRequestToProprietaryNative } from '../src/native.js';
import type { BidderRequest, BidRequest } from '../src/adapterManager.js';
import type { BidResponse } from '../src/bidfactory.js';
import type { UserSync } from '../src/userSync.js';

const BIDDER_CODE = 'microad';
const ACP_ID = 576; // Google Additional Consent provider ID

const ENDPOINT_URLS = {
  'production': 'https://s-rtb-pb.send.microad.jp/prebid',
  'test': 'https://rtbtest.send.microad.jp/prebid'
};
export const ENVIRONMENT = 'production';

/* eslint-disable no-template-curly-in-string */
const EXT_URL_STRING = '${COMPASS_EXT_URL}';
const EXT_REF_STRING = '${COMPASS_EXT_REF}';
const EXT_IFA_STRING = '${COMPASS_EXT_IFA}';
const EXT_APPID_STRING = '${COMPASS_EXT_APPID}';
/* eslint-enable no-template-curly-in-string */

const BANNER_CODE = 1;
const NATIVE_CODE = 2;
const VIDEO_CODE = 4;

const AUDIENCE_IDS: AudienceId[] = [
  { type: 6, source: 'intimatemerger.com' },
  { type: 8, source: 'id5-sync.com' },
  { type: 9, source: 'adserver.org' },
  { type: 10, source: 'novatiq.com' },
  { type: 12, source: 'impact-ad.jp' },
  { type: 13, source: 'liveramp.com' },
  { type: 14, source: 'criteo.com' },
  { type: 15, source: 'pubcid.org' },
  { type: 17, source: 'uidapi.com' }
];

export interface MicroadBidParams {
  spot: string;
  url?: string;
  referrer?: string;
  ifa?: string;
  appid?: string;
}

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: MicroadBidParams;
  }
}

type AudienceId = {
  type: number;
  source: string;
};

type EidUid = {
  id?: unknown;
  ext?: unknown;
};

type Eid = {
  source?: string;
  uids?: EidUid[];
};

type MicroadBidRequest = BidRequest<typeof BIDDER_CODE> & {
  userIdAsEids?: Eid[];
};

type AidParam = {
  type: number;
  id: string;
  ext?: unknown;
};

type MicroadRequestParams = {
  [key: string]: unknown;
  spot: string;
  bid_id: string;
  media_types: number;
  transaction_id: string | number;
  ver: string;
  cbt: string;
};

type MicroadOrtbExt = {
  tid?: string;
  gpid?: string;
  data?: {
    pbadslot?: string;
    adserver?: {
      name?: string;
      adslot?: string;
    };
  };
};

type MicroadAdapterRequest = AdapterRequest & {
  options: {
    Accept: string;
  };
};

type MicroadServerResponse = {
  body: {
    requestId: string;
    cpm?: number;
    width: number;
    height: number;
    ad: string;
    ttl: number;
    creativeId: string;
    netRevenue: boolean;
    currency: string;
    dealId?: string;
    meta?: {
      advertiserDomains: string[];
    };
  };
};

type MicroadSyncResponse = {
  body: {
    syncUrls: {
      iframe?: string[];
      image?: string[];
    };
  };
};

function createCBT(): string {
  const randomValue = Math.floor(Math.random() * Math.pow(10, 18)).toString(16);
  const date = new Date().getTime().toString(16);
  return randomValue + date;
}

function createBitSequenceFromMediaType(hi: unknown, code: number): number {
  return (hi ? -1 : 0) & code;
}

function convertMediaTypes(bid: BidRequest<typeof BIDDER_CODE>): number {
  return createBitSequenceFromMediaType(bid.mediaTypes.banner, BANNER_CODE) |
    createBitSequenceFromMediaType(bid.mediaTypes.native, NATIVE_CODE) |
    createBitSequenceFromMediaType(bid.mediaTypes.video, VIDEO_CODE);
}

function getAidParams(userIdAsEids: unknown): AidParam[] {
  if (!isArray(userIdAsEids)) {
    return [];
  }
  const eids = userIdAsEids as Eid[];

  return AUDIENCE_IDS.reduce<AidParam[]>((aids, audienceId) => {
    const targetEid = eids.find((eid) => eid.source === audienceId.source);
    const uid = targetEid?.uids?.[0];
    const id = uid?.id;

    if (!isEmpty(id) && typeof id === 'string') {
      const aid: AidParam = { type: audienceId.type, id };

      if (!isEmpty(uid.ext)) {
        aid.ext = uid.ext;
      }

      aids.push(aid);
    }

    return aids;
  }, []);
}

function buildRequestParams(
  bid: BidRequest<typeof BIDDER_CODE>,
  bidderRequest: BidderRequest<typeof BIDDER_CODE>,
  aidsParams: AidParam[],
  idlEnv: string | undefined
): MicroadRequestParams {
  const bidParams = bid.params;
  const ortbExt = bid.ortb2Imp?.ext as MicroadOrtbExt | undefined;
  const params: MicroadRequestParams = {
    spot: bidParams.spot,
    bid_id: bid.bidId,
    media_types: convertMediaTypes(bid),
    transaction_id: ortbExt?.tid || 0,
    ver: JSON.stringify(['prebid.js.v$prebid.version$']),
    cbt: createCBT()
  };

  if (bidderRequest.refererInfo.page) {
    params['url'] = bidderRequest.refererInfo.page;
  }

  if (bidderRequest.refererInfo.ref) {
    params['referrer'] = bidderRequest.refererInfo.ref;
  }

  if (bidParams.url) {
    params['url_macro'] = bidParams.url.replace(EXT_URL_STRING, '');
  }

  if (bidParams.referrer) {
    params['referrer_macro'] = bidParams.referrer.replace(EXT_REF_STRING, '');
  }

  if (bidParams.ifa) {
    params['ifa'] = bidParams.ifa.replace(EXT_IFA_STRING, '');
  }

  if (bidParams.appid) {
    params['appid'] = bidParams.appid.replace(EXT_APPID_STRING, '');
  }

  if (aidsParams.length > 0) {
    params['aids'] = JSON.stringify(aidsParams);
  }

  if (idlEnv) {
    params['idl_env'] = idlEnv;
  }

  const pbadslot = ortbExt?.data?.pbadslot;
  const gpid = ortbExt?.gpid;
  if (gpid) {
    params['gpid'] = gpid;
  }

  if (pbadslot) {
    params['pbadslot'] = pbadslot;
  }

  const adserver = ortbExt?.data?.adserver;
  const adservname = adserver?.name;
  if (adservname) {
    params['adservname'] = adservname;
  }

  const adservadslot = adserver?.adslot;
  if (adservadslot) {
    params['adservadslot'] = adservadslot;
  }

  return params;
}

function buildUserSyncs(urls: string[] | undefined, type: UserSync['type']): UserSync[] {
  return urls?.map(url => ({ type, url })) ?? [];
}

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  acpId: ACP_ID,
  supportedMediaTypes: [BANNER],
  isBidRequestValid: function(bid) {
    if (!bid?.params?.spot || !bid.mediaTypes) {
      return false;
    }

    return Boolean(bid.mediaTypes.banner || bid.mediaTypes.native || bid.mediaTypes.video);
  },
  buildRequests: function(validBidRequests, bidderRequest) {
    // convert Native ORTB definition to old-style prebid native definition
    validBidRequests = convertOrtbRequestToProprietaryNative(validBidRequests);

    // Retrieve from the first element, as all bidRequests in the same auction have the same value.
    const userIdAsEids = (validBidRequests[0] as MicroadBidRequest | undefined)?.userIdAsEids;
    const aidsParams = getAidParams(userIdAsEids);
    const idlEnv = aidsParams.find((aid) => aid.type === 13)?.id;

    return validBidRequests.map((bid): MicroadAdapterRequest => ({
      method: 'GET',
      url: ENDPOINT_URLS[ENVIRONMENT],
      data: buildRequestParams(bid, bidderRequest, aidsParams, idlEnv),
      options: { Accept: 'application/json' }
    }));
  },
  interpretResponse: function(serverResponse) {
    const body = (serverResponse as MicroadServerResponse).body;
    const bidResponses: Omit<BidResponse, 'mediaType'>[] = [];

    if (body.cpm && body.cpm > 0) {
      const bidResponse = {
        requestId: body.requestId,
        cpm: body.cpm,
        width: body.width,
        height: body.height,
        ad: body.ad,
        ttl: body.ttl,
        creativeId: body.creativeId,
        netRevenue: body.netRevenue,
        currency: body.currency,
        meta: body.meta || { advertiserDomains: [] }
      };

      if (body.dealId) {
        bidResponse['dealId'] = body.dealId;
      }

      bidResponses.push(bidResponse);
    }

    return bidResponses as BidResponse[];
  },
  getUserSyncs: function(syncOptions, serverResponses) {
    if (!syncOptions.iframeEnabled && !syncOptions.pixelEnabled) {
      return [];
    }

    const syncs: UserSync[] = [];
    (serverResponses as MicroadSyncResponse[]).forEach(resp => {
      if (syncOptions.iframeEnabled) {
        syncs.push(...buildUserSyncs(resp.body.syncUrls.iframe, 'iframe'));
      }
      if (syncOptions.pixelEnabled) {
        syncs.push(...buildUserSyncs(resp.body.syncUrls.image, 'image'));
      }
    });

    return syncs;
  }
};

registerBidder(spec);
