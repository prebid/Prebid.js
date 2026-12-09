/**
 * The referer detection module attempts to gather referer information from the current page that prebid.js resides in.
 * The information that it tries to collect includes:
 * The detected top url in the nav bar,
 * Whether it was able to reach the top most window (if for example it was embedded in several iframes),
 * The number of iframes it was embedded in if applicable (by default max ten iframes),
 * A list of the domains of each embedded window if applicable.
 * Canonical URL which refers to an HTML link element, with the attribute of rel="canonical", found in the <head> element of your webpage
 */

import { config } from './config.js';
import { getParentWindow, getWindowTop, logWarn } from './utils.js';

/**
 * Prepend a URL with the page's protocol (http/https), if necessary.
 */
export function ensureProtocol(url, win = window) {
  if (!url) return url;
  if (/\w+:\/\//.exec(url)) {
    // url already has protocol
    return url;
  }
  let windowProto = win.location.protocol;
  try {
    windowProto = getWindowTop(win).location.protocol;
  } catch (e) {}
  if (/^\/\//.exec(url)) {
    // url uses relative protocol ("//example.com")
    return windowProto + url;
  } else {
    return `${windowProto}//${url}`;
  }
}

/**
 * Extract the domain portion from a URL.
 * @param url - The URL to extract the domain from.
 * @param options - Options for parsing the domain.
 * @param options.noLeadingWww - If true, remove 'www.' appearing at the beginning of the domain.
 * @param options.noPort - If true, do not include the ':[port]' portion.
 * @return The extracted domain or undefined if the URL is invalid.
 */
export function parseDomain(url: string, { noLeadingWww = false, noPort = false } = {}): string | null {
  let target;
  try {
    target = new URL(ensureProtocol(url));
  } catch (e) {
    return;
  }
  target = noPort ? target.hostname : target.host;
  if (noLeadingWww && target.startsWith('www.')) {
    target = target.substring(4);
  }
  return target;
}

/**
 * This function returns canonical URL which refers to an HTML link element, with the attribute of rel="canonical", found in the <head> element of your webpage
 *
 * @param {Object} doc document
 * @returns {string|null}
 */
function getCanonicalUrl(doc) {
  try {
    const element = doc.querySelector("link[rel='canonical']");

    if (element !== null) {
      return element.href;
    }
  } catch (e) {
    // Ignore error
  }

  return null;
}

declare module './config' {
  interface Config {
    /**
     * Prebid.js will loop upward through nested iframes to find the top-most referrer. T
     * his setting limits how many iterations it will attempt before giving up and not setting referrer.
     */
    maxNestedIframes?: number;
    /**
     * Override the Prebid.js page referrer.
     */
    pageUrl?: string;
  }
}

/**
 * @param {Window} win Window
 * @returns {Function}
 */
export function detectReferer(win) {
  /**
   * This function would return a read-only array of hostnames for all the parent frames.
   * win.location.ancestorOrigins is only supported in webkit browsers. For non-webkit browsers it will return undefined.
   *
   * @param {Window} win Window object
   * @returns {(undefined|Array)} Ancestor origins or undefined
   */
  function getAncestorOrigins(win) {
    try {
      if (!win.location.ancestorOrigins) {
        return;
      }

      return win.location.ancestorOrigins;
    } catch (e) {
      // Ignore error
    }
  }

  // TODO: the meaning of "reachedTop" seems to be intentionally ambiguous - best to leave them out of
  // the typedef for now. (for example, unit tests enforce that "reachedTop" should be false in some situations where we
  // happily provide a location for the top).

  /**
   * Walk up the windows to get the origin stack and best available referrer, canonical URL, etc.
   *
   * @returns An object containing referer information.
   */
  function refererInfo() {
    const stack: string[] = [];
    const ancestors = getAncestorOrigins(win);
    const maxNestedIframes = config.getConfig('maxNestedIframes');
    const top = getWindowTop(win);

    let currentWindow;
    let bestLocation: string;
    let bestCanonicalUrl;
    let reachedTop = false;
    let level = 0;
    let valuesFromAmp = false;
    let inAmpFrame = false;
    let hasTopLocation = false;

    do {
      const previousWindow = currentWindow;
      const wasInAmpFrame = inAmpFrame;
      let currentLocation;
      let crossOrigin = false;
      let foundLocation = null;

      inAmpFrame = false;
      currentWindow = currentWindow ? getParentWindow(currentWindow) : win;

      try {
        currentLocation = currentWindow.location.href || null;
      } catch (e) {
        crossOrigin = true;
      }

      if (crossOrigin) {
        if (wasInAmpFrame) {
          const context = previousWindow.context;

          try {
            foundLocation = context.sourceUrl;
            bestLocation = foundLocation;
            hasTopLocation = true;

            valuesFromAmp = true;

            if (currentWindow === top) {
              reachedTop = true;
            }

            if (context.canonicalUrl) {
              bestCanonicalUrl = context.canonicalUrl;
            }
          } catch (e) { /* Do nothing */ }
        } else {
          logWarn('Trying to access cross domain iframe. Continuing without referrer and location');

          try {
            // the referrer to an iframe is the parent window
            const referrer = previousWindow.document.referrer;

            if (referrer) {
              foundLocation = referrer;

              if (currentWindow === top) {
                reachedTop = true;
              }
            }
          } catch (e) { /* Do nothing */ }

          if (!foundLocation && ancestors && ancestors[level - 1]) {
            foundLocation = ancestors[level - 1];
            if (currentWindow === top) {
              hasTopLocation = true;
            }
          }

          if (foundLocation && !valuesFromAmp) {
            bestLocation = foundLocation;
          }
        }
      } else {
        if (currentLocation) {
          foundLocation = currentLocation;
          bestLocation = foundLocation;
          valuesFromAmp = false;

          if (currentWindow === top) {
            reachedTop = true;

            const canonicalUrl = getCanonicalUrl(currentWindow.document);

            if (canonicalUrl) {
              bestCanonicalUrl = canonicalUrl;
            }
          }
        }

        if (currentWindow.context && currentWindow.context.sourceUrl) {
          inAmpFrame = true;
        }
      }

      stack.push(foundLocation);
      level++;
    } while (currentWindow !== top && level < maxNestedIframes);

    stack.reverse();

    let ref: string;
    try {
      ref = top.document.referrer;
    } catch (e) {}

    const location: string = reachedTop || hasTopLocation ? bestLocation : null;
    const canonicalUrl: string | null = config.getConfig('pageUrl') || bestCanonicalUrl || null;
    let page: string = config.getConfig('pageUrl') || location || ensureProtocol(canonicalUrl, win);

    if (location && location.indexOf('?') > -1 && page.indexOf('?') === -1) {
      page = `${page}${location.substring(location.indexOf('?'))}`;
    }

    let frameLocation: string;
    let frameRef: string;
    let frameBaseUrl: string;
    let ampContextLocation: string;
    let frameTitle: string;
    try {
      frameLocation = win.location.href;
      frameRef = win.document.referrer;
      frameBaseUrl = win.document.baseURI;
      ampContextLocation = win.context?.location?.href;
      frameTitle = win.document.title;
    } catch (e) {}

    // Prefer the top document when readable, even if an intermediate parent is cross-origin.
    let topmostFrameRef: string;
    let topReadable = false;
    let topTitle: string;
    try {
      topReadable = top.document != null;
      topTitle = top.document.title;
    } catch (e) {}
    if (topReadable) {
      topmostFrameRef = ref;
    } else {
      // stop at `top`, at a window that is its own parent (the real top), or after maxNestedIframes levels
      for (let w = win, levels = 0; w != null; levels++) {
        try {
          topmostFrameRef = w.document.referrer;
        } catch (e) {
          break;
        }
        const parent = getParentWindow(w);
        if (w === top || parent === w || levels >= maxNestedIframes) break;
        w = parent;
      }
    }

    return {
      /**
       * True if the top window is accessible.
       */
      reachedTop,
      isAmp: valuesFromAmp,
      /**
       * number of steps between window.self and window.top
       */
      numIframes: level - 1,
      /**
       * our best guess at the location for each frame, in the direction top -> self.
       */
      stack,
      /**
       * of the top-most frame for which we could guess the location. Outside of cross-origin scenarios, this is equivalent to `location`.
       */
      topmostLocation: bestLocation || null,
      /**
       * the browser's location, or null if not available (due to cross-origin restrictions)
       */
      location,
      /**
       * the site's canonical URL as set by the publisher, through setConfig({pageUrl}) or <link rel="canonical" />
       */
      canonicalUrl,
      /**
       * the best candidate for the current page URL: `canonicalUrl`, falling back to `location`
       */
      page,
      /**
       * the domain portion of `page`
       */
      domain: parseDomain(page) || null,
      /**
       * the referrer (document.referrer) to the current page, or null if not available (due to cross-origin restrictions)
       */
      ref: ref || null,
      /**
       * the location of the window Prebid runs in (`window.location.href`). Unlike `page`, this is the
       * iframe's own URL when Prebid runs in an iframe, and does not reflect the `pageUrl` setting.
       */
      frameLocation: frameLocation || null,
      /**
       * the referrer of the window Prebid runs in (`document.referrer`), or null if empty. Unlike `ref`,
       * this is usually the embedding page's URL when Prebid runs in an iframe.
       */
      frameRef: frameRef || null,
      /**
       * the base URL of the window Prebid runs in (`document.baseURI`), which relative URLs resolve against.
       * It differs from `frameLocation` when the page has a `<base href>`, and in `about:srcdoc` / `about:blank` iframes.
       */
      frameBaseUrl: frameBaseUrl || null,
      /**
       * the referrer (`document.referrer`) of the top window when readable, otherwise of the highest readable frame
       * when walking up from its own window.
       */
      topmostFrameRef: topmostFrameRef || null,
      /**
       * true if the top window's document can be read. When true, `ref` is the top window's referrer (null if empty).
       */
      topReadable,
      /**
       * in an AMP ad iframe, the location AMP reports in `window.context.location`; null otherwise.
       */
      ampContextLocation: ampContextLocation || null,
      /**
       * the title (`document.title`) of the window Prebid runs in, or null if empty.
       */
      frameTitle: frameTitle || null,
      /**
       * the title (`document.title`) of the top window, or null if empty or the top window can't be read.
       */
      topTitle: topTitle || null,
      /**
       * true when the publisher limited the page URL for this request (see the `videoPageUrl` setting):
       * the URLs in this object have been replaced with the site's home page and the referrers removed.
       * Adapters should not try to recover the page URL in other ways when this is set.
       */
      pageUrlReduced: false,
      // TODO: the "legacy" refererInfo object is provided here, for now, to accommodate
      // adapters that decided to just send it verbatim to their backend.
      legacy: {
        reachedTop,
        isAmp: valuesFromAmp,
        numIframes: level - 1,
        stack,
        referer: bestLocation || null,
        canonicalUrl
      }
    };
  }

  return refererInfo;
}

// cache result of fn (= referer info) as long as:
// - we are the top window
// - canonical URL tag, window location, document title and base URL have not changed
export function cacheWithLocation(fn, win = window) {
  if (getWindowTop(win) !== win) return fn;
  let canonical, href, title, base, value;
  return function () {
    const newCanonical = getCanonicalUrl(win.document);
    const newHref = win.location.href;
    const newTitle = win.document.title;
    const newBase = win.document.baseURI;
    if (canonical !== newCanonical || newHref !== href || newTitle !== title || newBase !== base) {
      canonical = newCanonical;
      href = newHref;
      title = newTitle;
      base = newBase;
      value = fn();
    }
    return value;
  };
}

export type RefererInfo = ReturnType<ReturnType<typeof detectReferer>>;
export const getRefererInfo: () => RefererInfo = cacheWithLocation(detectReferer(window));
