import { BANNER, VIDEO } from '../src/mediaTypes.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { buildRequests, getUserSyncs, interpretResponse, isBidRequestValid } from '../libraries/xeUtils/bidderUtils.js';
import { getTimeZone } from '../libraries/timezone/timezone.js';

const BIDDER_CODE = 'xe';
const GVLID = 1383;
const ENDPOINT = 'https://pbjs.xe.works';
const EU_ENDPOINT = 'https://pbjs-eu.xe.works';

// Europe, Africa and the Atlantic islands are closer to the EU endpoint; Bermuda is closer to the default one
const EU_TIME_ZONE = /^(Europe|Africa|Atlantic)\//;
const DEFAULT_TIME_ZONES = ['Atlantic/Bermuda'];

function getEndpoint() {
  try {
    const timeZone = getTimeZone();
    return EU_TIME_ZONE.test(timeZone) && !DEFAULT_TIME_ZONES.includes(timeZone) ? EU_ENDPOINT : ENDPOINT;
  } catch (e) {
    return ENDPOINT;
  }
}

export const spec = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  aliases: [{ code: 'xeworks', gvlid: GVLID }, 'lunamediax'],
  supportedMediaTypes: [BANNER, VIDEO],
  isBidRequestValid,
  buildRequests: (validBidRequests, bidderRequest) => buildRequests(validBidRequests, bidderRequest, getEndpoint()),
  interpretResponse,
  getUserSyncs
};

registerBidder(spec);
