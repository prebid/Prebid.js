type LocationPart = 'hostname' | 'host' | 'pathname';

function getUrlPart(url: string | null | undefined, part: LocationPart): string | undefined {
  try {
    return new URL(url)[part];
  } catch (e) {
    return undefined;
  }
}

/**
 * Returns a part (such as `hostname` or `host`) of `refererInfo.frameLocation`, the URL of the window Prebid runs in.
 * This is what `window.location[part]` returns, but taken from the bidder request instead of the window.
 * Returns undefined if there is no frame location.
 */
export function getFrameLocationPart(refererInfo: { frameLocation?: string | null } | null | undefined, part: LocationPart): string | undefined {
  return getUrlPart(refererInfo?.frameLocation, part);
}

/**
 * Returns a part (such as `host` or `pathname`) of `refererInfo.topmostLocation`, the URL of the top window
 * (or the topmost one referer detection could read). This is what `window.top.location[part]` returns, but taken
 * from the bidder request instead of the window. Returns undefined if there is no topmost location.
 */
export function getTopmostLocationPart(refererInfo: { topmostLocation?: string | null } | null | undefined, part: LocationPart): string | undefined {
  return getUrlPart(refererInfo?.topmostLocation, part);
}

/**
 * Reduces a URL to its origin (scheme + host + port), dropping path, query and fragment.
 * Returns null when the URL is empty, unparseable or has an opaque origin (e.g. about:blank).
 */
export function toOrigin(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') {
    return null;
  }
  try {
    const origin = new URL(url).origin;
    return origin && origin !== 'null' ? origin : null;
  } catch (e) {
    return null;
  }
}

export function tryAppendQueryString(existingUrl: string, key: string, value: string): string {
  if (value) {
    return `${existingUrl}${key}=${encodeURIComponent(value)}&`;
  }

  return existingUrl;
}
