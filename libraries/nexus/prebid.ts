import { coppaDataHandler } from '../../src/consentHandler.js';
import type { RefererInfo } from '../../src/refererDetection.js';
import { logInfo } from '../../src/utils.js';
import { type NexusOptions, nexusSpec } from './adapter.js';
import { httpOrigin } from './contract.js';
import { bidderEndpoint, bidderOrigins, demoBidderEndpoint } from './endpoint.js';

export function logDiagnostic(reason: string, bidId?: string, placementId?: string) {
  logInfo('Nexus diagnostic', reason, placementId || '', bidId || '');
}

function publisherOrigin(refererInfo?: RefererInfo): string | undefined {
  if (!refererInfo) return;
  const { location, topmostLocation, page, frameLocation, stack } = refererInfo;
  const origin = httpOrigin(page ?? topmostLocation);
  if (!origin || (location !== undefined && origin !== httpOrigin(location))) return;
  // Prebid versions without frameLocation report the executing frame last in stack.
  const frame = frameLocation === undefined ? stack?.[stack.length - 1] : frameLocation;
  if (origin === httpOrigin(frame)) return origin;
}

export function createPrebidSpec({ getGvlId, requestDiagnostics }: Pick<NexusOptions, 'getGvlId' | 'requestDiagnostics'> = {}) {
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
