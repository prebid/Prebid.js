/** Parameters assigned when Nexus enables a publisher's web placement. */
export type NexusBidderParams = { endpoint?: string } & (
  | { placementId: string; placements?: never }
  | { placementId?: never; placements: { size: [number, number]; placementId: string }[] }
);

declare module '../src/adUnits' {
  interface BidderParams {
    nexus: NexusBidderParams;
  }
}
