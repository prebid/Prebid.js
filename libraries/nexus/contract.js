export const BID_PATH = '/prebid/bid';
export const DEMO_ORIGIN = 'https://demo.nexus-soft.org';
export const DEMO_BID_ENDPOINT = DEMO_ORIGIN + BID_PATH;
export const DEMO_PLACEMENT_ID = 'nexus-demo-direct-300x250';
export const REVIEW_PLACEMENT_ID = 'nexus-review-300x250';
export const BID_TTL_SECONDS = 30;
export const MAX_TIMEOUT_MS = 1000;
export const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
export const validSize = value => Array.isArray(value) && value.length === 2 &&
    value.every(n => Number.isInteger(n) && n > 0 && n <= 8192);
export const sameSize = (a, b) => validSize(a) && validSize(b) && a[0] === b[0] && a[1] === b[1];

export function httpUrl(value) {
  try {
    const url = new URL(value);
    const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
    if (url.username || url.password || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) return null;
    return url;
  } catch {
    return null;
  }
}
