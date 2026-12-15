import type { BidRequest } from '../../src/adapterManager.js';
import type { Size } from '../../src/types/common.d.ts';
import { type NexusPlacement, sameSize, validId, validSize } from './contract.js';

function supportsSize(sizes: Size[], target: Size): boolean {
  for (const size of sizes) {
    if (sameSize(target, size)) return true;
  }
  return false;
}

function matchingPlacements(placements: NexusPlacement[], sizes: Size[]): NexusPlacement[] {
  if (!Array.isArray(placements) || placements.length > 16) return [];
  const matches: NexusPlacement[] = [];
  const ids: string[] = [];
  const keys: string[] = [];
  for (let i = 0; i < placements.length; i++) {
    const placement = placements[i];
    if (!validSize(placement?.size) || !validId(placement.placementId)) return [];
    const key = placement.size.join('x');
    if (ids.indexOf(placement.placementId) !== -1 || keys.indexOf(key) !== -1) return [];
    ids[i] = placement.placementId;
    keys[i] = key;
    if (supportsSize(sizes, placement.size)) matches[matches.length] = placement;
  }
  return matches;
}

export function selectPlacements(bid: BidRequest<'nexus'>): NexusPlacement[] {
  const { placementId, placements } = bid.params || {};
  const declared = bid.mediaTypes?.banner?.sizes;
  const sizes = validSize(declared) ? [declared] : declared;
  if (!Array.isArray(sizes)) return [];
  if (placements !== undefined) {
    return placementId === undefined ? matchingPlacements(placements, sizes) : [];
  }
  if (validId(placementId) && sizes.length === 1 && validSize(sizes[0])) {
    return [{ placementId, size: sizes[0] }];
  }
  return [];
}
