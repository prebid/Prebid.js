import { coppaDataHandler } from '../../src/consentHandler.js';
import { getWindowSelf, logInfo } from '../../src/utils.js';
import { nexusSpec } from './adapter.js';
import { httpUrl } from './contract.js';
import { bidderEndpoint, bidderOrigins, demoBidderEndpoint } from './endpoint.js';

export function logDiagnostic(reason, bidId, placementId) {
  logInfo('Nexus diagnostic', reason, placementId || '', bidId || '');
}

function publisherOrigin(refererInfo) {
  const { location, topmostLocation, referer, legacy, page } = refererInfo ?? {};
  // Prebid sets location to null when it cannot identify the top page.
  const detectedPage = location === undefined ? topmostLocation ?? referer ?? legacy?.referer ?? page : location;
  const origin = getWindowSelf()?.origin;
  if (origin && httpUrl(detectedPage)?.origin === origin) return origin;
}

export function createPrebidSpec({ getGvlId, requestDiagnostics } = {}) {
  return nexusSpec(bidderEndpoint, {
    demoEndpoint: demoBidderEndpoint,
    bidderOrigins,
    getOrigin: publisherOrigin,
    coppa: () => coppaDataHandler.getCoppa(),
    getGvlId,
    diagnose: logDiagnostic,
    requestDiagnostics,
    gpc: () => getWindowSelf()?.navigator?.globalPrivacyControl === true
  });
}
