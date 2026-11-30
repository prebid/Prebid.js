import { deepAccess, isArray, isEmpty, isStr } from '../src/utils.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER } from '../src/mediaTypes.js';
import { convertOrtbRequestToProprietaryNative } from '../src/native.js';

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

const AUDIENCE_IDS = [
  { type: 6, source: 'intimatemerger.com' },
  { type: 8, source: 'id5-sync.com' },
  { type: 9, source: 'adserver.org' },
  { type: 10, source: 'novatiq.com' },
  { type: 12, source: 'dac.co.jp' },
  { type: 13, source: 'liveramp.com' },
  { type: 14, source: 'criteo.com' },
  { type: 15, source: 'pubcid.org' },
  { type: 17, source: 'uidapi.com' }
];

function createCBT() {
  const randomValue = Math.floor(Math.random() * Math.pow(10, 18)).toString(16);
  const date = new Date().getTime().toString(16);
  return randomValue + date;
}

function createBitSequenceFromMediaType(hi, code) {
  return (hi ? -1 : 0) & code;
}

function convertMediaTypes(bid) {
  return createBitSequenceFromMediaType(bid.mediaTypes.banner, BANNER_CODE) |
    createBitSequenceFromMediaType(bid.mediaTypes.native, NATIVE_CODE) |
    createBitSequenceFromMediaType(bid.mediaTypes.video, VIDEO_CODE);
}

export const spec = {
  code: BIDDER_CODE,
  acpId: ACP_ID,
  supportedMediaTypes: [BANNER],
  isBidRequestValid: function(bid) {
    return !!(bid && bid.params && bid.params.spot && bid.mediaTypes && (bid.mediaTypes.banner || bid.mediaTypes.native || bid.mediaTypes.video));
  },
  buildRequests: function(validBidRequests, bidderRequest) {
    // convert Native ORTB definition to old-style prebid native definition
    validBidRequests = convertOrtbRequestToProprietaryNative(validBidRequests);

    const requests = [];
    const aidsParams = [];
    const userIdAsEids = deepAccess(validBidRequests, '0.userIdAsEids');

    if (isArray(userIdAsEids)) {
      AUDIENCE_IDS.forEach((audienceId) => {
        const targetEid = userIdAsEids.find((eid) => eid.source === audienceId.source);
        const uid = deepAccess(targetEid, 'uids.0');

        if (!isEmpty(uid?.id) && isStr(uid.id)) {
          const aidParam = { type: audienceId.type, id: uid.id };

          if (!isEmpty(uid.ext)) {
            aidParam.ext = uid.ext;
          }

          aidsParams.push(aidParam);
        }
      });
    }
    const idlEnv = aidsParams.find((aid) => aid.type === 13)?.id;

    validBidRequests.forEach(bid => {
      const bidParams = bid.params;
      const params = {
        spot: bidParams.spot,
        // frameLocation is the URL of the frame Prebid runs in; you may prefer refererInfo.topmostLocation (the top window)
        url: bidderRequest.refererInfo.page || bidderRequest.refererInfo.frameLocation,
        referrer: bidderRequest.refererInfo.ref,
        bid_id: bid.bidId,
        transaction_id: bid.ortb2Imp?.ext?.tid,
        media_types: convertMediaTypes(bid),
        cbt: createCBT()
      };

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

      const pbadslot = deepAccess(bid, 'ortb2Imp.ext.data.pbadslot');
      const gpid = deepAccess(bid, 'ortb2Imp.ext.gpid');
      if (gpid) {
        params['gpid'] = gpid;
      }

      if (pbadslot) {
        params['pbadslot'] = pbadslot;
      }

      const adservname = deepAccess(bid, 'ortb2Imp.ext.data.adserver.name');
      if (adservname) {
        params['adservname'] = adservname;
      }

      const adservadslot = deepAccess(bid, 'ortb2Imp.ext.data.adserver.adslot');
      if (adservadslot) {
        params['adservadslot'] = adservadslot;
      }

      requests.push({
        method: 'GET',
        url: ENDPOINT_URLS[ENVIRONMENT],
        data: params,
        options: { Accept: 'application/json' }
      });
    });
    return requests;
  },
  interpretResponse: function(serverResponse) {
    const body = serverResponse.body;
    const bidResponses = [];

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

    return bidResponses;
  },
  getUserSyncs: function(syncOptions, serverResponses) {
    const syncs = [];

    if (!syncOptions.iframeEnabled && !syncOptions.pixelEnabled) {
      return syncs;
    }

    serverResponses.forEach(resp => {
      const syncIframeUrls = resp.body.syncUrls.iframe;
      const syncImageUrls = resp.body.syncUrls.image;
      if (syncOptions.iframeEnabled && syncIframeUrls) {
        syncIframeUrls.forEach(syncIframeUrl => {
          syncs.push({
            type: 'iframe',
            url: syncIframeUrl
          });
        });
      }
      if (syncOptions.pixelEnabled && syncImageUrls) {
        syncImageUrls.forEach(syncImageUrl => {
          syncs.push({
            type: 'image',
            url: syncImageUrl
          });
        });
      }
    });

    return syncs;
  }
};

registerBidder(spec);
