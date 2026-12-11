import { registerBidder } from '../src/adapters/bidderFactory.js';
import { createPrebidSpec, logDiagnostic } from '../libraries/nexus/prebid.js';

/** @typedef {import('./nexusBidAdapter.d.ts').NexusBidderParams} NexusBidderParams */
export const spec = {
  ...createPrebidSpec(),
  onTimeout() {
    // Prebid's bidder-level timeout can include already completed HTTP calls.
    logDiagnostic('bidTimeout');
  }
};
registerBidder(spec);
