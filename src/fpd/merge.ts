import { config } from '../config.js';
import { deepAccess, deepClone, deepSetValue, logWarn, mergeDeep } from '../utils.js';
import type { ORTBRequest } from '../types/ortb/request.d.ts';
import type { DeepPartial } from '../types/objects.d.ts';

/**
 * FPD paths whose value is taken as a whole from bidder-specific FPD, instead of deep-merged with global FPD,
 * when `firstPartyData.replaceGlobalSchain` is set.
 *
 * `mergeDeep` concatenates arrays, so by default a bidder-specific schain's nodes are appended to the global
 * schain's nodes. Publishers that set up a separate chain for each bidder can opt in to replacing it instead.
 */
export const BIDDER_REPLACED_PATHS = [
  'source.ext.schain',
];

/**
 * Merge global and bidder-specific FPD, as seen by that bidder.
 * Everything is deep-merged as with `mergeDeep`, except that with `replaceSchain` (by default,
 * the `firstPartyData.replaceGlobalSchain` setting) values in `BIDDER_REPLACED_PATHS` that are defined in `bidder`
 * replace the global value.
 */
export function mergeBidderOrtb2<T extends DeepPartial<ORTBRequest>>(
  global: T,
  bidder: DeepPartial<ORTBRequest> | undefined,
  { replaceSchain = config.getConfig('firstPartyData.replaceGlobalSchain') === true }: { replaceSchain?: boolean } = {}
): T {
  const merged = mergeDeep({}, global, bidder);
  if (replaceSchain) {
    BIDDER_REPLACED_PATHS.forEach(path => {
      const value = deepAccess(bidder, path);
      if (value != null) {
        deepSetValue(merged, path, deepClone(value));
      }
    });
  } else {
    warnOnSchainHeaderConflict(global, bidder);
  }
  return merged;
}

const SCHAIN_HEADER_FIELDS = ['ver', 'complete'];

/**
 * Bidder schain nodes are appended to the global ones, but the merged chain takes `ver` and `complete` from the
 * bidder, which may not describe the chain as a whole.
 */
function warnOnSchainHeaderConflict(global, bidder) {
  const globalSchain = deepAccess(global, 'source.ext.schain');
  const bidderSchain = deepAccess(bidder, 'source.ext.schain');
  if (globalSchain == null || bidderSchain == null) return;
  const conflicts = SCHAIN_HEADER_FIELDS.filter(field =>
    bidderSchain[field] != null && globalSchain[field] != null && bidderSchain[field] !== globalSchain[field]
  );
  if (conflicts.length > 0) {
    logWarn(`A bidder-specific schain sets ${conflicts.join(' and ')} differently from the global schain. Its nodes are appended to the global schain, and the bidder's values are used for the merged chain. To send it as a separate chain, set firstPartyData.replaceGlobalSchain: true.`);
  }
}
