/**
 * Returns a part (such as `hostname` or `host`) of `refererInfo.frameLocation`, the URL of the window Prebid runs in.
 * This is what `window.location[part]` returns, but taken from the bidder request instead of the window.
 * Returns undefined if there is no frame location.
 */
export function getFrameLocationPart(refererInfo: { frameLocation?: string | null } | null | undefined, part: 'hostname' | 'host'): string | undefined {
  try {
    return new URL(refererInfo?.frameLocation)[part];
  } catch (e) {
    return undefined;
  }
}

export function tryAppendQueryString(existingUrl: string, key: string, value: string): string {
  if (value) {
    return `${existingUrl}${key}=${encodeURIComponent(value)}&`;
  }

  return existingUrl;
}
