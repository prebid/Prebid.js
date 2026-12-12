import { sameSize, validId, validSize } from './contract.js';

export function validPlacements(placements) {
  if (!Array.isArray(placements) || !placements.length || placements.length > 16) return false;
  const ids = new Set();
  const sizes = new Set();
  for (const placement of placements) {
    if (!validSize(placement?.size) || !validId(placement.placementId)) return false;
    ids.add(placement.placementId);
    sizes.add(placement.size.join('x'));
  }
  return ids.size === placements.length && sizes.size === placements.length;
}

export function selectPlacements(bid) {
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
