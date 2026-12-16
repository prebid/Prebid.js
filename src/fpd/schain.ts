import { deepAccess, deepClone, deepSetValue } from '../utils.js';
import type { SupplyChain } from 'iab-openrtb/v26';
import type { ORTBRequest } from '../types/ortb/request.d.ts';
import type { DeepPartial } from '../types/objects.d.ts';

/**
 * SupplyChain object version a bidder's endpoint accepts.
 */
export type SchainVersion = '1.0' | '1.1';

declare module '../config' {
  interface Config {
    /**
     * SupplyChain version to send. When '1.0', a 1.1 schain is downgraded before it reaches the bidder:
     * nodes with `hp: 0` are dropped, `complete: 2` becomes 1 and `ver` becomes "1.0".
     * Takes precedence over the bid adapter's own `schainVersion`; usually set per bidder with `setBidderConfig`.
     */
    schainVersion?: SchainVersion;
  }
}

const SCHAIN_PATHS = ['source.ext.schain', 'source.schain'];

/**
 * True if `schain` uses anything only SupplyChain 1.1 allows, regardless of the `ver` it declares.
 */
export function usesSchain11(schain: Partial<SupplyChain>): boolean {
  return schain.complete === 2 || (Array.isArray(schain.nodes) && schain.nodes.some(node => node?.hp === 0));
}

/**
 * Convert a SupplyChain 1.1 object to 1.0: drop technical (`hp: 0`) nodes, map `complete: 2` to 1 and set `ver` to "1.0".
 * Chains that use nothing specific to 1.1 are returned unchanged.
 * Returns undefined if no node is left.
 */
export function downgradeSchain<T extends Partial<SupplyChain>>(schain: T): T | undefined {
  if (!usesSchain11(schain)) {
    return schain;
  }
  const nodes = (Array.isArray(schain.nodes) ? schain.nodes : []).filter(node => node?.hp !== 0);
  if (nodes.length === 0) {
    return undefined;
  }
  return {
    ...schain,
    ver: '1.0',
    complete: schain.complete === 2 ? 1 : schain.complete,
    nodes
  } as T;
}

/**
 * Make each schain in `ortb2` fit `version`: downgrade it for '1.0'; for '1.1', if it uses 1.1 features, mark it as `ver: "1.1"`.
 * With no `version`, the schain is left as it is.
 * Returns `ortb2` itself if nothing changes, or a copy.
 */
export function applySchainVersion<T extends DeepPartial<ORTBRequest>>(
  ortb2: T,
  version: SchainVersion | undefined,
  onDowngrade?: (removedNodes: number) => void
): T {
  let result = ortb2;
  SCHAIN_PATHS.forEach(path => {
    const schain = deepAccess(ortb2, path);
    if (schain == null) return;
    let updated = schain;
    if (version === '1.0') {
      updated = downgradeSchain(schain);
      if (updated !== schain) {
        onDowngrade?.((schain.nodes?.length ?? 0) - (updated?.nodes?.length ?? 0));
      }
    } else if (version === '1.1' && schain.ver !== '1.1' && usesSchain11(schain)) {
      updated = { ...schain, ver: '1.1' };
    }
    if (updated !== schain) {
      if (result === ortb2) {
        result = deepClone(ortb2);
      }
      if (updated == null) {
        const parent = deepAccess(result, path.split('.').slice(0, -1).join('.'));
        delete parent[path.split('.').pop()];
      } else {
        deepSetValue(result, path, updated);
      }
    }
  });
  return result;
}
