import { deepSetValue, isInteger, isNumber, isStr } from '../src/utils.js';
import { parseUntrustedJSON } from '../src/utils/untrustedJson.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, NATIVE, VIDEO } from '../src/mediaTypes.js';
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { ORTB_MTYPES } from '../libraries/ortbConverter/processors/mediaType.js';

const GVLID = 14;
const DEFAULT_HOST = 'tag.adkernel.com';
const SUPPORTED_MEDIA_TYPES = [BANNER, VIDEO, NATIVE];
// All formats an imp can carry, including unsupported ones that may come from ortb2Imp.
const IMP_FORMATS = [...SUPPORTED_MEDIA_TYPES, 'audio'];

function groupByEndpoint(bidRequests) {
  const groups = new Map();
  bidRequests.forEach(bidRequest => {
    const host = bidRequest.params.host || DEFAULT_HOST;
    const url = `https://${host}/pb?account=${encodeURIComponent(bidRequest.params.pubId)}`;
    if (!groups.has(url)) {
      groups.set(url, []);
    }
    groups.get(url).push(bidRequest);
  });
  return [...groups].map(([url, bidRequests]) => ({ url, bidRequests }));
}

/**
 * Splits multi-format bid requests into single-format copies (one per supported media type),
 * so that every format becomes a separate OpenRTB imp.
 */
function splitByMediaType(bidRequests) {
  return bidRequests.flatMap(bidRequest =>
    SUPPORTED_MEDIA_TYPES
      .filter(mediaType => bidRequest.mediaTypes?.[mediaType])
      .map(mediaType => ({
        ...bidRequest,
        mediaTypes: { [mediaType]: bidRequest.mediaTypes[mediaType] }
      }))
  );
}

function toUserSyncs(urls, type) {
  return Array.isArray(urls) ? urls.map(url => ({ type, url })) : [];
}

const converter = ortbConverter({
  context: {
    netRevenue: true,
    ttl: 720,
    currency: 'USD'
  },

  imp(buildImp, bidRequest, context) {
    // After splitByMediaType every bid request has exactly one media type.
    const [mediaType] = Object.keys(bidRequest.mediaTypes);
    context.mediaType = mediaType;

    const imp = buildImp(bidRequest, context);
    imp.id = `${bidRequest.bidId}-${mediaType}`;
    imp.tagid = bidRequest.adUnitCode;

    // ortb2Imp can contain formats other than the one selected for this imp.
    IMP_FORMATS
      .filter(format => format !== mediaType)
      .forEach(format => delete imp[format]);

    return imp;
  },

  bidResponse(buildBidResponse, bid, context) {
    if (ORTB_MTYPES[bid.mtype] === NATIVE) {
      const adm = parseUntrustedJSON(bid.adm);
      bid = {
        ...bid,
        adm: adm.native
      };
    }
    const bidResponse = buildBidResponse(bid, context);
    const {
      advertiser_id: advertiserId,
      advertiser_name: advertiserName,
      agency_name: agencyName
    } = bid.ext || {};

    if (isNumber(advertiserId)) {
      deepSetValue(bidResponse, 'meta.advertiserId', advertiserId);
    }
    if (isStr(advertiserName)) {
      deepSetValue(bidResponse, 'meta.advertiserName', advertiserName);
    }
    if (isStr(agencyName)) {
      deepSetValue(bidResponse, 'meta.agencyName', agencyName);
    }
    return bidResponse;
  }
});

export const spec = {
  code: 'adkernelAdn',
  gvlid: GVLID,
  supportedMediaTypes: SUPPORTED_MEDIA_TYPES,
  aliases: ['engagesimply', 'adpluto_dsp'],

  isBidRequestValid(bidRequest) {
    const { params, mediaTypes } = bidRequest;
    if (!params) {
      return false;
    }
    const hasValidHost = params.host === undefined || isStr(params.host);
    const hasPublisherId = isInteger(params.pubId);
    const hasSupportedMediaType = SUPPORTED_MEDIA_TYPES.some(mediaType => mediaTypes?.[mediaType]);
    return hasValidHost && hasPublisherId && hasSupportedMediaType;
  },

  buildRequests(bidRequests, bidderRequest) {
    return groupByEndpoint(bidRequests).map(({ url, bidRequests: endpointBids }) => ({
      method: 'POST',
      url: url,
      data: converter.toORTB({ bidRequests: splitByMediaType(endpointBids), bidderRequest })
    }));
  },

  interpretResponse(serverResponse, request) {
    if (!serverResponse.body || !request?.data) {
      return [];
    }
    return converter.fromORTB({ response: serverResponse.body, request: request.data }).bids;
  },

  getUserSyncs(syncOptions, serverResponses) {
    return (serverResponses || []).flatMap(({ body }) => {
      const sync = body?.ext?.sync || {};
      return [
        ...(syncOptions.pixelEnabled ? toUserSyncs(sync.image, 'image') : []),
        ...(syncOptions.iframeEnabled ? toUserSyncs(sync.iframe, 'iframe') : [])
      ];
    });
  }
};

registerBidder(spec);
