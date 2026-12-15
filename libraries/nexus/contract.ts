import type { Size } from '../../src/types/common.d.ts';

export interface NexusPlacement {
  placementId: string;
  size: Size;
}

export const BID_PATH = '/prebid/bid';
export const DEMO_ORIGIN = 'https://demo.nexus-soft.org';
export const DEMO_BID_ENDPOINT = DEMO_ORIGIN + BID_PATH;
export const DEMO_PLACEMENT_ID = 'nexus-demo-direct-300x250';
export const REVIEW_PLACEMENT_ID = 'nexus-review-300x250';
export const BID_TTL_SECONDS = 30;

export const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);

function validDimension(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 8192;
}

export function validSize(value: unknown): value is Size {
  return Array.isArray(value) && value.length === 2 && validDimension(value[0]) && validDimension(value[1]);
}

export const sameSize = (a: Size, b: unknown): boolean => validSize(a) && validSize(b) && a[0] === b[0] && a[1] === b[1];

export function httpUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const local = url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === 'localhost';
    if (url.username || url.password || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) return null;
    return url;
  } catch {
    return null;
  }
}
