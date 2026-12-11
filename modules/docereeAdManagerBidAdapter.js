import { registerBidder } from '../src/adapters/bidderFactory.js';
import { config } from '../src/config.js';
import { BANNER } from '../src/mediaTypes.js';
const BIDDER_CODE = 'docereeadmanager';
const END_POINT = 'https://dai.doceree.com/drs/quest';
const GVLID = 1063;

export const spec = {
  code: BIDDER_CODE,
  url: '',
  supportedMediaTypes: [BANNER],
  gvlid: GVLID,

  isBidRequestValid: (bid) => {
    const { placementId } = bid.params;
    return !!placementId;
  },
  isGdprConsentPresent: (bid) => {
    const { gdpr, gdprconsent } = bid.params;
    if (gdpr === '1') {
      return !!gdprconsent;
    }
    return true;
  },
  buildRequests: (validBidRequests, bidderRequest) => {
    const serverRequests = [];
    const { data } = config.getConfig('docereeadmanager.user') || {};

    validBidRequests.forEach(function (validBidRequest) {
      const payload = getPayload(validBidRequest, data, bidderRequest);

      if (!payload) {
        return;
      }

      serverRequests.push({
        method: 'POST',
        url: END_POINT,
        data: JSON.stringify(payload.data),
        options: {
          withCredentials: true,
        },
      });
    });

    return serverRequests;
  },
  interpretResponse: (serverResponse) => {
    const responseJson = serverResponse && serverResponse.body;
    // No-bid responses come back with cpm 0 and no ad/creativeId/currency.
    // Return no bids instead of an incomplete bid that Prebid rejects.
    if (!responseJson || !responseJson.ad || !(Number(responseJson.cpm) > 0)) {
      return [];
    }
    const advertiserDomains = responseJson.meta && responseJson.meta.advertiserDomains;
    const bidResponse = {
      ad: responseJson.ad,
      width: Number(responseJson.width),
      height: Number(responseJson.height),
      requestId: responseJson.requestId,
      netRevenue: true,
      ttl: 30,
      cpm: responseJson.cpm,
      currency: responseJson.currency,
      mediaType: BANNER,
      creativeId: responseJson.creativeId,
      meta: {
        advertiserDomains:
          Array.isArray(advertiserDomains) && advertiserDomains.length > 0
            ? advertiserDomains
            : [],
      },
    };

    return [bidResponse];
  },
};

export function getPageUrl(bidderRequest) {
  // the frame's own location, as before (window.location); you may prefer refererInfo.page (the page) here
  return bidderRequest?.refererInfo?.frameLocation || '';
}

const handleConsent = (consentValue) => {
  try {
    if (consentValue === 0 || consentValue === '0') {
      consentValue = '0';
    }
  } catch (error) {

  }
  return consentValue;
};

export function getPayload(bid, userData, bidderRequest) {
  if (!userData || !bid) {
    return false;
  }

  const { bidId, params } = bid;
  const { placementId, publisherUrl } = params;
  const {
    userid,
    email,
    firstname,
    lastname,
    hcpid,
    dob,
    specialization,
    gender,
    city,
    state,
    zipcode,
    hashedhcpid,
    hashedemail,
    hashedmobile,
    country,
    hashedNPI,
    organization,
    platformUid,
    mobile,
    userconsent
  } = userData;

  const data = {
    userid: platformUid || userid || '',
    email: email || '',
    firstname: firstname || '',
    lastname: lastname || '',
    specialization: specialization || '',
    hcpid: hcpid || '',
    gender: gender || '',
    city: city || '',
    state: state || '',
    zipcode: zipcode || '',
    pb: 1,
    adunit: placementId || '',
    requestId: bidId || '',
    hashedhcpid: hashedhcpid || hashedNPI || '',
    hashedemail: hashedemail || '',
    hashedmobile: hashedmobile || '',
    country: country || '',
    organization: organization || '',
    dob: dob || '',
    upref: handleConsent(userconsent) || '',
    mobile: mobile || '',
    pageurl: getPageUrl(bidderRequest) || publisherUrl || ''
  };

  try {
    if (bidderRequest && bidderRequest.gdprConsent) {
      const { gdprApplies, consentString } = bidderRequest.gdprConsent;
      data['consent'] = {
        'gdpr': gdprApplies ? 1 : 0,
        'gdprstr': consentString || '',
      };
    }
  } catch (error) {

  }

  return {
    data,
  };
}

registerBidder(spec);
