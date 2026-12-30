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

type PerformanceLike = Pick<Performance, 'getEntriesByType'> & Partial<Pick<Performance, 'now'>>;

/**
 * `url` resolved against the document's base URL, as the browser names its resource timing entries, or null if it
 * does not parse. Adapters may use protocol-relative or relative endpoints.
 */
export function resolveUrl(url: string): URL | null {
  try {
    return new URL(url, globalThis.document?.baseURI);
  } catch (e) {
    return null;
  }
}

function originAndPath(url: string): string | null {
  const resolved = resolveUrl(url);
  return resolved == null ? null : `${resolved.origin}${resolved.pathname}`;
}

/**
 * The `nextHopProtocol` of the newest resource timing entry for `url`, or null when it is unknown. Entries whose
 * URL differs only in the query string count as the same endpoint, since compression or GET parameters change it.
 * Cross-origin entries report an empty protocol unless the server sends Timing-Allow-Origin, and a full
 * resource timing buffer drops entries; both read as unknown. With `since` (a `performance.now()` timestamp taken
 * before the request), entries that started earlier are ignored, so an older response can't stand in for a request
 * the buffer dropped.
 */
export function getNextHopProtocol(url: string, perf: PerformanceLike | undefined = globalThis.performance, since?: number): string | null {
  if (typeof url !== 'string' || typeof perf?.getEntriesByType !== 'function') return null;
  const resolved = resolveUrl(url);
  if (resolved == null) return null;
  const target = `${resolved.origin}${resolved.pathname}`;
  const entries = perf.getEntriesByType('resource')
    .filter((entry) => originAndPath(entry.name) === target && (since == null || entry.startTime >= since));
  const protocol = (entries[entries.length - 1] as PerformanceResourceTiming | undefined)?.nextHopProtocol;
  return typeof protocol === 'string' && protocol !== '' ? protocol : null;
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
