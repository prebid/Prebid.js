import { type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import type { DEMO_PLACEMENT_ID, NexusPlacement } from '../libraries/nexus/contract.js';
import { createPrebidSpec, logDiagnostic } from '../libraries/nexus/prebid.js';

/** Parameters assigned when Nexus enables a publisher's web placement. */
export type NexusBidderParams =
  | { endpoint: string; placementId: string; placements?: never }
  | { endpoint: string; placementId?: never; placements: NexusPlacement[] }
  | { endpoint?: never; placementId: typeof DEMO_PLACEMENT_ID; placements?: never };

declare module '../src/adUnits' {
  interface BidderParams {
    nexus: NexusBidderParams;
  }
}

export const spec: BidderSpec<'nexus'> = {
  ...createPrebidSpec(),
  onTimeout() {
    // Prebid's bidder-level timeout can include already completed HTTP calls.
    logDiagnostic('bidTimeout');
  }
};
registerBidder(spec);
