import { BANNER, VIDEO } from '../src/mediaTypes.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { buildRequests, getUserSyncs, interpretResponse, isBidRequestValid } from '../libraries/xeUtils/bidderUtils.js';
import { getTimeZone } from '../libraries/timezone/timezone.js';

const BIDDER_CODE = 'xe';
const GVLID = 1383;
const ENDPOINT = 'https://pbjs.xe.works';
const EU_ENDPOINT = 'https://pbjs-eu.xe.works';

function getEndpoint() {
  try {
    return getTimeZone().startsWith('Europe/') ? EU_ENDPOINT : ENDPOINT;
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
