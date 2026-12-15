import type { BidRequest } from '../../src/adapterManager.js';
import { type NexusPlacement, sameSize, validId, validSize } from './contract.js';

export function validPlacements(placements: unknown): placements is NexusPlacement[] {
  if (!Array.isArray(placements) || !placements.length || placements.length > 16) return false;
  const ids: string[] = [];
  const sizes: string[] = [];
  for (const placement of placements) {
    if (!validSize(placement?.size) || !validId(placement.placementId)) return false;
    const key = placement.size.join('x');
    if (ids.indexOf(placement.placementId) !== -1 || sizes.indexOf(key) !== -1) return false;
    ids.push(placement.placementId);
    sizes.push(key);
  }
  return true;
}

export function selectPlacements(bid: BidRequest<'nexus'>): NexusPlacement[] {
  const { placementId, placements } = bid.params || {};
  const declared = bid.mediaTypes?.banner?.sizes;
  const sizes = validSize(declared) ? [declared] : declared;
  if (!Array.isArray(sizes)) return [];
  if (placements !== undefined) {
    if (placementId !== undefined || !validPlacements(placements)) return [];
    return placements.filter(placement => sizes.some(size => sameSize(placement.size, size)));
  }
  if (validId(placementId) && sizes.length === 1 && validSize(sizes[0])) {
    return [{ placementId, size: sizes[0] }];
  }
  return [];
}
