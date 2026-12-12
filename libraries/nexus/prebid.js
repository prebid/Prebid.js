import { coppaDataHandler } from '../../src/consentHandler.js';
import { logInfo } from '../../src/utils.js';
import { nexusSpec } from './adapter.js';
import { httpUrl } from './contract.js';
import { bidderEndpoint, bidderOrigins, demoBidderEndpoint } from './endpoint.js';

export function logDiagnostic(reason, bidId, placementId) {
  logInfo('Nexus diagnostic', reason, placementId || '', bidId || '');
}

function publisherOrigin(refererInfo) {
  const { location, topmostLocation, page, frameLocation, stack } = refererInfo ?? {};
  const origin = httpUrl(page ?? topmostLocation)?.origin;
  if (!origin || (location !== undefined && origin !== httpUrl(location)?.origin)) return;
  // Prebid versions without frameLocation report the executing frame last in stack.
  const frame = frameLocation === undefined ? stack?.at(-1) : frameLocation;
  if (origin === httpUrl(frame)?.origin) return origin;
}

export function createPrebidSpec({ getGvlId, requestDiagnostics } = {}) {
  return nexusSpec(bidderEndpoint, {
    demoEndpoint: demoBidderEndpoint,
    bidderOrigins,
    getOrigin: publisherOrigin,
    coppa: () => coppaDataHandler.getCoppa(),
    getGvlId,
    diagnose: logDiagnostic,
    requestDiagnostics
  });
}
