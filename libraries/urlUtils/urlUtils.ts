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

/**
 * The path of `page` (typically `refererInfo.page` or `refererInfo.topmostLocation`), or undefined if it is not an
 * absolute http(s) URL. Missing or relative URLs are not resolved against the browser's location.
 */
export function getPagePath(page: string | null | undefined): string | undefined {
  if (!page) return undefined;
  try {
    const url = new URL(page);
    return /^https?:$/.test(url.protocol) ? url.pathname : undefined;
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
