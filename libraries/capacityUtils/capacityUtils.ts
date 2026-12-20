/**
 * Helpers for checking `alwaysHasCapacity` against the protocol an endpoint answered over.
 * They import nothing, so standalone bundles (such as the debugging module's) can use them.
 */

/**
 * `remove`: the flag is set but the endpoint answered over HTTP/1.x, where the browser queues requests
 * beyond its per-origin connection limit.
 * `add`: the endpoint answered over HTTP/2 or HTTP/3 and the flag is not set.
 */
export type CapacityRecommendation = 'remove' | 'add';

type PerformanceLike = Pick<Performance, 'getEntriesByName' | 'getEntriesByType'>;

function protocolOf(entries: PerformanceEntryList): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const protocol = (entries[i] as PerformanceResourceTiming).nextHopProtocol;
    if (typeof protocol === 'string' && protocol !== '') return protocol;
  }
  return null;
}

function originAndPath(url: string): string | null {
  try {
    const { origin, pathname } = new URL(url);
    return `${origin}${pathname}`;
  } catch (e) {
    return null;
  }
}

/**
 * The `nextHopProtocol` the browser recorded for `url`, or null when it is unknown. Entries whose URL differs
 * only in the query string also count, since compression or GET parameters can change it.
 * Cross-origin entries report an empty protocol unless the server sends Timing-Allow-Origin, and a full
 * resource timing buffer drops entries; both read as unknown.
 */
export function getNextHopProtocol(url: string, perf: PerformanceLike | undefined = globalThis.performance): string | null {
  if (typeof url !== 'string' || perf == null || typeof perf.getEntriesByName !== 'function') return null;
  const exact = protocolOf(perf.getEntriesByName(url, 'resource'));
  if (exact != null || typeof perf.getEntriesByType !== 'function') return exact;
  const target = originAndPath(url);
  if (target == null) return null;
  return protocolOf(perf.getEntriesByType('resource').filter((entry) => originAndPath(entry.name) === target));
}

/**
 * True for HTTP/2 or HTTP/3, false for HTTP/1.x, null for anything else (including an unknown protocol).
 */
export function isMultiplexedProtocol(protocol: string | null | undefined): boolean | null {
  if (typeof protocol !== 'string') return null;
  const value = protocol.toLowerCase();
  if (/^h[23](\b|-|c$)/.test(value) || value === 'hq' || value.startsWith('hq-')) return true;
  if (value.startsWith('http/1') || value === 'http/0.9') return false;
  return null;
}

export function getCapacityRecommendation(protocol: string | null | undefined, alwaysHasCapacity: boolean | undefined): CapacityRecommendation | null {
  const multiplexed = isMultiplexedProtocol(protocol);
  if (multiplexed === false && alwaysHasCapacity) return 'remove';
  if (multiplexed === true && !alwaysHasCapacity) return 'add';
  return null;
}
