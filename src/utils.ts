import { config } from './config.js';

import { PbPromise } from './utils/promise.js';
import dlv from 'dlv/index.js';
import { isArray, isFn, isPlainObject, isStr } from './utils/objects.js';
import * as logging from './utils/logging.js';
import * as debug from './utils/debug.js';
import { sendPixel, sendPolitePixel, writeHtmlIntoIframe } from './utils/pixels.js';
import { getUnknownCallerReferrerPolicy } from './activities/pageDetail.js';
import type { Size } from './types/common.d.ts';
import type { AnyFunction } from './types/functions.d.ts';

export const deepAccess: (obj: any, path: string | ReadonlyArray<string | number>, def?: any) => any = dlv;
export { dset as deepSetValue } from 'dset';
export * from './utils/objects.js';
export { getWinDimensions, resetWinDimensions, getScreenOrientation } from './utils/winDimensions.js';
export { compressDataWithGZip, isGzipCompressionSupported } from './utils/gzip.js';

// many tests stub out these methods, which does not work if we use `export from` - hence the roundabout rebinding
export const logInfo = logging.logInfo;
export const logWarn = logging.logWarn;
export const logError = logging.logError;
export const logMessage = logging.logMessage;
export const prefixLog = logging.prefixLog;
export const debugTurnedOn = debug.debugTurnedOn;

/* utility method to get incremental integer starting from 1 */
var getIncrementalInteger = (function (): () => number {
  var count = 0;
  return function (): number {
    count++;
    return count;
  };
})();

// generate a random string (to be used as a dynamic JSONP callback)
export function getUniqueIdentifierStr(): string {
  return getIncrementalInteger() + Math.random().toString(16).substring(2);
}

/**
 * Returns a random v4 UUID of the form xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx,
 * where each x is replaced with a random hexadecimal digit from 0 to f,
 * and y is replaced with a random hexadecimal digit from 8 to b.
 * https://gist.github.com/jed/982883 via node-uuid
 */
export function generateUUID(placeholder?: number | string): string {
  if (!placeholder && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return placeholder
    ? (Number(placeholder) ^ _getRandomData() >> Number(placeholder) / 4).toString(16)
    : ('' + [1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, generateUUID);
}

/**
 * Returns random data using the Crypto API if available and Math.random if not
 * Method is from https://gist.github.com/jed/982883 like generateUUID, direct link https://gist.github.com/jed/982883#gistcomment-45104
 */
function _getRandomData(): number {
  if (window && window.crypto && window.crypto.getRandomValues) {
    return window.crypto.getRandomValues(new Uint8Array(1))[0] % 16;
  } else {
    return Math.random() * 16;
  }
}

export function getBidIdParameter<P extends Record<string, any>, K extends string>(key: K, paramsObj: P): NonNullable<P[K]> | '' {
  return paramsObj?.[key] || '';
}

// parse a query string object passed in bid params
// bid params should be an object such as {key: "value", key1 : "value1"}
// aliases to formatQS
export function parseQueryStringParameters(queryObj: Record<string, any>): string {
  let result = '';
  for (var k in queryObj) {
    if (queryObj.hasOwnProperty(k)) { result += k + '=' + encodeURIComponent(queryObj[k]) + '&'; }
  }
  result = result.replace(/&$/, '');
  return result;
}

// transform an AdServer targeting bids into a query string to send to the adserver
export function transformAdServerTargetingObj(targeting: Record<string, any>): string {
  // we expect to receive targeting for a single slot at a time
  if (targeting && Object.getOwnPropertyNames(targeting).length > 0) {
    return Object.keys(targeting)
      .map(key => `${key}=${encodeURIComponent(targeting[key])}`).join('&');
  } else {
    return '';
  }
}

type SizeDimension = number | string;
type SizeTuple<T = SizeDimension> = [T, T];

/**
 * Parse a GPT-Style general size Array like `[[300, 250]]` or `"300x250,970x90"` into an array of width, height tuples `[[300, 250]]` or '[[300,250], [970,90]]'
 */
export function sizesToSizeTuples(sizes: string | number[] | number[][]): Size[];
export function sizesToSizeTuples<T extends SizeDimension>(sizes: T[] | T[][]): SizeTuple<T>[];
export function sizesToSizeTuples(sizes: unknown): SizeTuple<unknown>[];
export function sizesToSizeTuples(sizes: unknown): SizeTuple<unknown>[] {
  if (typeof sizes === 'string') {
    // multiple sizes will be comma-separated
    return sizes
      .split(/\s*,\s*/)
      .map(sz => sz.match(/^(\d+)x(\d+)$/i))
      .filter(match => match)
      .map(([_, w, h]) => [parseInt(w, 10), parseInt(h, 10)]);
  } else if (Array.isArray(sizes)) {
    if (isValidGPTSingleSize(sizes)) {
      return [sizes];
    }
    return sizes.filter(isValidGPTSingleSize);
  }
  return [];
}

/**
 * Parse a GPT-Style general size Array like `[[300, 250]]` or `"300x250,970x90"` into an array of sizes `["300x250"]` or '['300x250', '970x90']'
 * @return {Array.<string>}  Array of strings like `["300x250"]` or `["300x250", "728x90"]`
 */
export function parseSizesInput(sizeObj: string | SizeDimension[] | SizeDimension[][]): string[] {
  return sizesToSizeTuples(sizeObj).map(sizeTupleToSizeString);
}

export function sizeTupleToSizeString(size: SizeTuple): string {
  return size[0] + 'x' + size[1];
}

// Parse a GPT style single size array, (i.e [300, 250])
// into an AppNexus style string, (i.e. 300x250)
export function parseGPTSingleSizeArray(singleSize: SizeDimension[]): string | undefined {
  if (isValidGPTSingleSize(singleSize)) {
    return sizeTupleToSizeString(singleSize);
  }
}

export function sizeTupleToRtbSize<T extends SizeTuple>(size: T): { w: T[0]; h: T[1] } {
  return { w: size[0], h: size[1] };
}

// Parse a GPT style single size array, (i.e [300, 250])
// into OpenRTB-compatible (imp.banner.w/h, imp.banner.format.w/h, imp.video.w/h) object(i.e. {w:300, h:250})
export function parseGPTSingleSizeArrayToRtbSize<T extends SizeDimension>(singleSize: T[]): { w: T; h: T } | undefined {
  if (isValidGPTSingleSize(singleSize)) {
    return sizeTupleToRtbSize(singleSize);
  }
}

function isValidGPTSingleSize<T>(singleSize: T[]): singleSize is SizeTuple<T>;
function isValidGPTSingleSize(singleSize: unknown): boolean {
  // if we aren't exactly 2 items in this array, it is invalid
  return isArray(singleSize) && singleSize.length === 2 && (!isNaN(singleSize[0]) && !isNaN(singleSize[1]));
}

/**
 * The top window of `win`'s frame tree.
 */
export function getWindowTop(win: Window = window): Window | null {
  // eslint-disable-next-line prebid/no-window-top
  return win.top;
}

/**
 * `win`'s parent window. Like `window.top.parent`, the parent of the top window is itself.
 */
export function getParentWindow(win: Window): Window {
  // eslint-disable-next-line prebid/no-window-top
  return win === getWindowTop(win) ? win : win.parent;
}

/**
 * The element embedding `win`, or null for the top window.
 */
export function getFrameElement(win: Window): Element | null {
  // eslint-disable-next-line prebid/no-window-top
  return win === getWindowTop(win) ? null : win.frameElement;
}

export function getWindowSelf(): Window {
  return window.self;
}

export function getWindowLocation(): Location {
  return window.location;
}

export function getDocument(): Document {
  return document;
}

export function canAccessWindowTop(): boolean {
  try {
    if (getWindowTop().location.href) {
      return true;
    }
  } catch (e) {
    return false;
  }
}

/**
 * Returns the window to use for fingerprinting reads: win if provided, otherwise top or self.
 * @param {Window} [win]
 * @returns {Window}
 */
export function getFallbackWindow(win?: Window): Window {
  if (win) {
    return win;
  }
  return canAccessWindowTop() ? getWindowTop() : getWindowSelf();
}

export const createIframe = (() => {
  const DEFAULTS = {
    border: '0px',
    hspace: '0',
    vspace: '0',
    marginWidth: '0',
    marginHeight: '0',
    scrolling: 'no',
    frameBorder: '0',
    allowtransparency: 'true'
  };
  return (doc: Document, attrs: Record<string, any>, style: Record<string, string> = {}): HTMLIFrameElement => {
    const f = doc.createElement('iframe');
    Object.assign(f, Object.assign({}, DEFAULTS, attrs));
    Object.assign(f.style, style);
    return f;
  };
})();

export function createInvisibleIframe(doc: Document = document, attrs: Record<string, any> = {}, style: Record<string, string> = {}): HTMLIFrameElement {
  return createIframe(doc, {
    id: getUniqueIdentifierStr(),
    width: 0,
    height: 0,
    src: 'about:blank',
    ...attrs
  }, {
    display: 'none',
    height: '0px',
    width: '0px',
    border: '0px',
    ...style
  });
}

/*
 *   Check if a given parameter name exists in query string
 *   and if it does return the value
 */
export function getParameterByName(name: string): string {
  return parseQS(getWindowLocation().search)[name] || '';
}

/**
 * Return if the object is "empty";
 * this includes falsey, no keys, or no items at indices
 * @param {*} object object to test
 * @return {Boolean} if object is empty
 */
export function isEmpty(object: unknown): boolean {
  if (!object) return true;
  if (isArray(object) || isStr(object)) {
    return !(object.length > 0);
  }
  return Object.keys(object).length <= 0;
}

/**
 * Return if string is empty, null, or undefined
 * @param str string to test
 * @returns {boolean} if string is empty
 */
export function isEmptyStr(str: unknown): boolean {
  return isStr(str) && (!str || str.length === 0);
}

/**
 * Iterate object with the function
 * falls back to es5 `forEach`
 * @param {Array|Object} object
 * @param {Function} fn - The function to execute for each element. It receives three arguments: value, key, and the original object.
 * @returns {void}
 */
export function _each<T>(object: T[] | Record<string, T>, fn: (value: T, key: any) => void): void {
  if (isFn(object?.forEach)) return object.forEach(fn, this);
  Object.entries(object || {}).forEach(([k, v]) => fn.call(this, v, k));
}

export function contains(a: string | null | undefined, obj: string): boolean;
export function contains<T>(a: readonly T[] | null | undefined, obj: T): boolean;
export function contains(a: any, obj: unknown): boolean {
  return isFn(a?.includes) && a.includes(obj);
}

/**
 * Map an array or object into another array
 * given a function
 * @param {Array|Object} object
 * @param {Function} callback - The function to execute for each element. It receives three arguments: value, key, and the original object.
 * @return {Array}
 */
export function _map<T, R>(object: T[] | Record<string, T>, callback: (value: T, key: any, obj?: T[] | Record<string, T>) => R): R[] {
  if (isFn(object?.map)) return object.map(callback);
  return Object.entries(object || {}).map(([k, v]) => callback(v, k, object));
}

/*
* Inserts an element(elm) as targets child, by default as first child
* @param {HTMLElement} elm
* @param {HTMLElement} [doc]
* @param {string} [target]
* @param {Boolean} [asLastChildChild]
* @return {HTML Element}
*/
export function insertElement(elm: Node, doc?: Document, target?: string, asLastChildChild?: boolean): Node | undefined {
  doc = doc || document;
  let parentEl;
  if (target) {
    parentEl = doc.getElementsByTagName(target);
  } else {
    parentEl = doc.getElementsByTagName('head');
  }
  try {
    parentEl = parentEl.length ? parentEl : doc.getElementsByTagName('body');
    if (parentEl.length) {
      parentEl = parentEl[0];
      const insertBeforeEl = asLastChildChild ? null : parentEl.firstChild;
      return parentEl.insertBefore(elm, insertBeforeEl);
    }
  } catch (e) {}
}

/**
 * Returns a promise that completes when the given element triggers a 'load' or 'error' DOM event, or when
 * `timeout` milliseconds have elapsed.
 *
 * @param {HTMLElement} element
 * @param {Number} [timeout]
 * @returns {Promise}
 */
export function waitForElementToLoad(element: HTMLElement, timeout?: number): Promise<void> {
  let timer: number | null = null;
  return new PbPromise<void>((resolve) => {
    const onLoad = function() {
      element.removeEventListener('load', onLoad);
      element.removeEventListener('error', onLoad);
      if (timer != null) {
        window.clearTimeout(timer);
      }
      resolve();
    };
    element.addEventListener('load', onLoad);
    element.addEventListener('error', onLoad);
    if (timeout != null) {
      timer = window.setTimeout(onLoad, timeout);
    }
  });
}

/**
 * Fires a fire-and-forget request for `url` on the background task queue (a keepalive fetch, falling
 * back to an image pixel) for cookie sync and similar best-effort pixels.
 * @param {string} url URL string to request
 * @param {string} [credentials='include'] fetch credentials mode (e.g. `'include'`, `'omit'`); pass
 *   `'omit'` for a cookieless request — the image fallback (which cannot omit cookies) is then skipped.
 * @param {boolean} [immediate=false] fire now instead of on the background task queue
 *
 * Prefer `qualifiedPoliteTriggerPixel` (src/pixels.ts), which applies activity rules for the component using it.
 */
export function politeTriggerPixel(url: string, credentials?: RequestCredentials, immediate?: boolean): void {
  sendPolitePixel(url, { credentials, immediate, referrerPolicy: getUnknownCallerReferrerPolicy() });
}

/**
 * Request `url` as an image.
 * @param {string} url URL to request
 * @param {function} [done] called once the image loads or fails, or after `timeout`
 * @param {number} [timeout] maximum time in milliseconds to wait before calling `done`
 *
 * Prefer `qualifiedTriggerPixel` (src/pixels.ts), which applies activity rules for the component using it.
 */
export function triggerPixel(url: string, done?: () => void, timeout?: number): void {
  sendPixel(url, { done, timeout, referrerPolicy: getUnknownCallerReferrerPolicy() });
}

/**
 * Run a task at low priority when supported by the browser, or immediately as fallback.
 * @param {function} task
 */
export function runBackgroundTask(task: () => void): void {
  const scheduler = window.scheduler;
  if (scheduler?.postTask) {
    scheduler.postTask(task, { priority: 'background' }).catch(() => task());
    return;
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => task(), { timeout: 2000 });
    return;
  }
  task();
}

/**
 * Inserts an empty iframe with the specified `html`, primarily used for tracking purposes
 * (though could be for other purposes)
 * @param {string} htmlCode snippet of HTML code used for tracking purposes
 *
 * Prefer `qualifiedInsertHtmlIntoIframe` (src/pixels.ts), which applies activity rules for the component using it.
 */
export function insertHtmlIntoIframe(htmlCode: string): void {
  writeHtmlIntoIframe(htmlCode, getUnknownCallerReferrerPolicy());
}

/**
 * Creates a snippet of HTML that retrieves the specified `url`
 * @param  {string} url URL to be requested
 * @param encode
 * @return {string}     HTML snippet that contains the img src = set to `url`
 */
export function createTrackPixelHtml(url: string, encode: (url: string) => string = encodeURI): string {
  if (!url) {
    return '';
  }

  const escapedUrl = encode(url);
  let img = '<div style="position:absolute;left:0px;top:0px;visibility:hidden;">';
  img += '<img src="' + escapedUrl + '"></div>';
  return img;
};

// The encodeMacroURI implementation below was written by a bot (Claude Code).

// A macro name bypasses encodeURI, since its braces are emitted literally, so it is escaped against
// this set instead. Of these, only the double quote can close the attribute value that
// createTrackPixelHtml writes; the rest are escaped because an encoded URL is not guaranteed to end
// up in a double-quoted attribute - in an unquoted one, whitespace and the backtick end the value
// and `<` and `>` delimit the tag - and because none of them belong in a URI in the first place.
// The whitespace is spelled out rather than written `\s`, which also matches non-ASCII whitespace:
// that is left alone, so a macro name is passed through byte-for-byte where escaping is not needed.
const HTML_UNSAFE_CHARS = /["<>`\t\n\v\f\r ]/g;

// Characters encodeURI and encodeURIComponent encode differently. A macro name containing any of
// them is not recognised as a macro, so its braces stay percent-encoded like the rest of the URL.
// Matched with matchAll, which works on a copy; exec would advance lastIndex on this shared object
// and carry the offset over into the next call.
const MACRO = /\$\{([^}#$&+,/:;=?@]+)\}/g;

/**
 * encodeURI, but preserves macros of the form '${MACRO}' (e.g. '${AUCTION_PRICE}')
 *
 * A macro's braces are emitted literally so that downstream substitution can find them. The macro
 * name is otherwise passed through unchanged, except for the characters in HTML_UNSAFE_CHARS.
 * @param url
 * @return {string}
 */
export function encodeMacroURI(url: string): string {
  let encoded = '';
  let from = 0;
  // @ts-expect-error TODO matchAll requires at least ES2020 in tsconfig.json
  for (const match of url.matchAll(MACRO)) {
    encoded += encodeURI(url.slice(from, match.index)) +
      '${' + match[1].replace(HTML_UNSAFE_CHARS, encodeURIComponent) + '}';
    from = match.index + match[0].length;
  }
  return encoded + encodeURI(url.slice(from));
}

export function uniques<T>(value: T, index: number, arry: T[]): boolean {
  return arry.indexOf(value) === index;
}

export function flatten<T>(a: T[], b: T | T[]): T[] {
  return a.concat(b);
}

export function getBidRequest(id: string, bidderRequests: Array<{ bids: any[] }>): Record<string, any> | undefined {
  if (!id) {
    return;
  }
  return bidderRequests.flatMap(br => br.bids)
    .find(bid => ['bidId', 'adId', 'bid_id'].some(prop => bid[prop] === id));
}

export function getValue(obj: Record<string, unknown>, key: string): unknown {
  return obj[key];
}

export function getBidderCodes(adUnits: Array<{ bids?: Array<{ bidder?: string }> }>): string[] {
  // this could memoize adUnits
  return adUnits.map(unit => (unit.bids ?? []).map(bid => bid.bidder)
    .reduce(flatten, [])).reduce(flatten, []).filter((bidder) => typeof bidder !== 'undefined').filter(uniques);
}

export function isGptPubadsDefined(): true | undefined {
  if (window.googletag && isFn(window.googletag.pubads) && isFn(window.googletag.pubads().getSlots)) {
    return true;
  }
}

export function isApnGetTagDefined(): true | undefined {
  if (window.apntag && isFn(window.apntag.getTag)) {
    return true;
  }
}

export const sortByHighestCpm = (a: { cpm: number }, b: { cpm: number }): number => {
  return b.cpm - a.cpm;
};

/**
 * Fisher–Yates shuffle
 * http://stackoverflow.com/a/6274398
 * https://bost.ocks.org/mike/shuffle/
 * istanbul ignore next
 */
export function shuffle<T>(array: T[]): T[] {
  let counter = array.length;

  // while there are elements in the array
  while (counter > 0) {
    // pick a random index
    const index = Math.floor(Math.random() * counter);

    // decrease counter by 1
    counter--;

    // and swap the last element with it
    const temp = array[counter];
    array[counter] = array[index];
    array[index] = temp;
  }

  return array;
}

export function inIframe(): boolean {
  try {
    return getWindowSelf() !== getWindowTop();
  } catch (e) {
    return true;
  }
}

/**
 * https://iabtechlab.com/wp-content/uploads/2016/03/SafeFrames_v1.1_final.pdf
 */
export function isSafeFrameWindow(): boolean {
  if (!inIframe()) {
    return false;
  }

  const ws = getWindowSelf();
  return !!(ws.$sf && ws.$sf.ext);
}

/**
 * Geometry of a SafeFrame container, as returned by `$sf.ext.geom()`.
 */
export interface SafeFrameGeometry {
  self?: { t: number; r: number; b: number; l: number; w: number; h: number };
  exp?: { t: number; b: number; l: number; r: number };
  win?: { w: number; h: number };
  view?: { x: number; y: number; w: number; h: number };
}

/**
 * Returns the result of calling the function $sf.ext.geom() if it exists
 * @see https://iabtechlab.com/wp-content/uploads/2016/03/SafeFrames_v1.1_final.pdf — 5.4 Function $sf.ext.geom
 * @returns {Object | undefined} geometric information about the container
 */
export function getSafeframeGeometry(): SafeFrameGeometry | undefined {
  try {
    const ws = getWindowSelf();
    return isFn(ws.$sf.ext.geom) ? ws.$sf.ext.geom() : undefined;
  } catch (e) {
    logError('Error getting SafeFrame geometry', e);
    return undefined;
  }
}

export function isSafariBrowser(): boolean {
  return /^((?!chrome|chromium|android|crios|fxios).)*safari/i.test(navigator.userAgent);
}

export function isFirefoxBrowser(): boolean {
  return /firefox|fxios/i.test(navigator.userAgent);
}

export function isChromeIOSBrowser(): boolean {
  return /crios|crmo/i.test(navigator.userAgent);
}

export function replaceMacros(str: string | undefined, subs: Record<string, any>): string | undefined {
  if (!str) return;
  return Object.entries(subs).reduce((str, [key, val]) => {
    return str.replace(new RegExp('\\$\\{' + key + '\\}', 'g'), val || '');
  }, str);
}

export function replaceAuctionPrice(str: string | undefined, cpm: number | string): string | undefined {
  return replaceMacros(str, { AUCTION_PRICE: cpm });
}

export function replaceClickThrough(str: string | undefined, clicktag: string): string | undefined {
  if (!str || !clicktag || typeof clicktag !== 'string') return;
  return str.replace(/\${CLICKTHROUGH}/g, clicktag);
}

export function timestamp(): number {
  return new Date().getTime();
}

/**
 * The returned value represents the time elapsed since the time origin. @see https://developer.mozilla.org/en-US/docs/Web/API/Performance/now
 * @returns {number}
 */
export function getPerformanceNow(): number {
  return (window.performance && window.performance.now && window.performance.now()) || 0;
}

/**
 * Returns the difference between `timing.domLoading` and `timing.navigationStart`.
 * This function uses the deprecated `Performance.timing` API and should be removed in future.
 * It has not been updated yet because it is still used in some modules.
 * @deprecated
 * @param {Window} w The window object used to perform the api call. default to window.self
 * @returns {number}
 */
export function getDomLoadingDuration(w?: Window): number {
  let domLoadingDuration = -1;

  w = w || getWindowSelf();

  const performance = w.performance;

  if (w.performance?.timing) {
    if (w.performance.timing.navigationStart > 0) {
      const val = performance.timing.domLoading - performance.timing.navigationStart;
      if (val > 0) {
        domLoadingDuration = val;
      }
    }
  }

  return domLoadingDuration;
}

/**
 * When the deviceAccess flag config option is false, no cookies should be read or set
 * @returns {boolean}
 */
export function hasDeviceAccess(): boolean {
  return config.getConfig('deviceAccess') !== false;
}

/**
 * @returns {(boolean|undefined)}
 */
export function checkCookieSupport(): boolean | undefined {
  // eslint-disable-next-line no-restricted-properties
  if (window.navigator.cookieEnabled || !!document.cookie.length) {
    return true;
  }
}

/**
 * Given a function, return a function which only executes the original after
 * it's been called numRequiredCalls times.
 *
 * Note that the arguments from the previous calls will *not* be forwarded to the original function.
 * Only the final call's arguments matter.
 *
 * @param {function} func The function which should be executed, once the returned function has been executed
 *   numRequiredCalls times.
 * @param {number} numRequiredCalls The number of times which the returned function needs to be called before
 *   func is.
 */
export function delayExecution<A extends unknown[]>(func: (...args: A) => void, numRequiredCalls: number): (...args: A) => void {
  if (numRequiredCalls < 1) {
    throw new Error(`numRequiredCalls must be a positive number. Got ${numRequiredCalls}`);
  }
  let numCalls = 0;
  return function (this: unknown, ...args: A): void {
    numCalls++;
    if (numCalls === numRequiredCalls) {
      func.apply(this, args);
    }
  };
}

/**
 * https://stackoverflow.com/a/34890276/428704
 * @param {Array} xs
 * @param {string} key
 * @returns {Object} {${key_value}: ${groupByArray}, key_value: {groupByArray}}
 */
export function groupBy<T>(xs: T[], key: string): Record<string, T[]> {
  return xs.reduce(function(rv: Record<string, T[]>, x) {
    const k = String((x as Record<string, unknown>)[key]);
    (rv[k] = rv[k] || []).push(x);
    return rv;
  }, {});
}

/**
 * Validates an adunit's `mediaTypes` parameter
 * @param mediaTypes mediaTypes parameter to validate
 * @return If object is valid
 */
export function isValidMediaTypes(mediaTypes: Record<string, any>): boolean {
  const SUPPORTED_MEDIA_TYPES = ['banner', 'native', 'video', 'audio'];
  const SUPPORTED_STREAM_TYPES = ['instream', 'outstream'];

  const types = Object.keys(mediaTypes);

  if (!types.every(type => SUPPORTED_MEDIA_TYPES.includes(type))) {
    return false;
  }

  if (FEATURES.VIDEO && mediaTypes.video && mediaTypes.video.context) {
    return SUPPORTED_STREAM_TYPES.includes(mediaTypes.video.context);
  }

  return true;
}

/**
 * Returns user configured bidder params from adunit
 * @param {Object} adUnits
 * @param {string} adUnitCode code
 * @param {string} bidder code
 * @return {Array} user configured param for the given bidder adunit configuration
 */
export function getUserConfiguredParams(adUnits: Array<{ code: string; bids: Array<{ bidder: string; params?: Record<string, unknown> }> }>, adUnitCode: string, bidder: string): Record<string, unknown>[] {
  return adUnits
    .filter(adUnit => adUnit.code === adUnitCode)
    .flatMap((adUnit) => adUnit.bids)
    .filter((bidderData) => bidderData.bidder === bidder)
    .map((bidderData) => bidderData.params || {});
}

export const compareCodeAndSlot = (slot: googletag.Slot, adUnitCode: string): boolean => slot.getAdUnitPath() === adUnitCode || slot.getSlotElementId() === adUnitCode;

/**
 * Returns filter function to match adUnitCode in slot
 * @param slot GoogleTag slot
 * @return filter function
 */
export function isAdUnitCodeMatchingSlot(slot: googletag.Slot): (adUnitCode: string) => boolean {
  const customGptSlotMatching = config.getConfig('customGptSlotMatching');
  const match = isFn(customGptSlotMatching) && customGptSlotMatching(slot);
  return isFn(match) ? match : (adUnitCode: string) => compareCodeAndSlot(slot, adUnitCode);
}

/**
 * Constructs warning message for when unsupported bidders are dropped from an adunit
 * @param {Object} adUnit ad unit from which the bidder is being dropped
 * @param {string} adUnit.code the ad unit code
 * @param {Object} [adUnit.mediaTypes] the ad unit media types
 * @param {string} bidder bidder code that is not compatible with the adUnit
 * @return {string} warning message to display when condition is met
 */
export function unsupportedBidderMessage(adUnit: { code: string; mediaTypes?: Record<string, any> }, bidder: string): string {
  const mediaType = Object.keys(adUnit.mediaTypes || { 'banner': 'banner' }).join(', ');

  return `
    ${adUnit.code} is a ${mediaType} ad unit
    containing bidders that don't support ${mediaType}: ${bidder}.
    This bidder won't fetch demand.
  `;
}

/**
 * Returns a new object with undefined properties removed from given object
 * @param obj the object to clean
 */
export function cleanObj(obj: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(obj).filter(([_, v]) => typeof v !== 'undefined'));
}

/**
 * Create a new object with selected properties.  Also allows property renaming and transform functions.
 * @param obj the original object
 * @param properties An array of desired properties
 */
export function pick(obj: Record<string, any>, properties: ReadonlyArray<string | ((...args: any[]) => any)>): Record<string, any> {
  if (typeof obj !== 'object') {
    return {};
  }
  return properties.reduce((newObj, prop, i) => {
    if (typeof prop === 'function') {
      return newObj;
    }

    let newProp = prop;
    const match = prop.match(/^(.+?)\sas\s(.+?)$/i);

    if (match) {
      prop = match[1];
      newProp = match[2];
    }

    let value = obj[prop];
    if (typeof properties[i + 1] === 'function') {
      value = (properties[i + 1] as (...args: any[]) => any)(value, newObj);
    }
    if (typeof value !== 'undefined') {
      newObj[newProp] = value;
    }

    return newObj;
  }, {});
}

export function parseQS(query: string): Record<string, any> {
  return !query ? {} : query
    .replace(/^\?/, '')
    .split('&')
    .reduce((acc, criteria) => {
      let [k, v] = criteria.split('=');
      if (/\[\]$/.test(k)) {
        k = k.replace('[]', '');
        acc[k] = acc[k] || [];
        acc[k].push(v);
      } else {
        acc[k] = v || '';
      }
      return acc;
    }, {});
}

export function formatQS(query: Record<string, any>): string {
  return Object
    .keys(query)
    .map(k => Array.isArray(query[k])
      ? query[k].map(v => `${k}[]=${v}`).join('&')
      : `${k}=${query[k]}`)
    .join('&');
}

export interface ParsedUrl<S = Record<string, any>> {
  href: string;
  protocol: string;
  hostname: string;
  port: number;
  pathname: string;
  search: S;
  hash: string;
  host: string;
}

export interface ParseUrlOptions {
  noDecodeWholeURL?: boolean;
  decodeSearchAsString?: boolean;
}

export function parseUrl(url: string, options: ParseUrlOptions & { decodeSearchAsString: true }): ParsedUrl<string>;
export function parseUrl(url: string, options?: ParseUrlOptions & { decodeSearchAsString?: false }): ParsedUrl;
export function parseUrl(url: string, options?: ParseUrlOptions | Record<string, any>): ParsedUrl<string | Record<string, any>>;
export function parseUrl(url: string, options?: ParseUrlOptions): ParsedUrl<string | Record<string, any>> {
  const parsed = document.createElement('a');
  if (options && 'noDecodeWholeURL' in options && options.noDecodeWholeURL) {
    parsed.href = url;
  } else {
    parsed.href = decodeURIComponent(url);
  }
  // in window.location 'search' is string, not object
  const qsAsString = (options && 'decodeSearchAsString' in options && options.decodeSearchAsString);
  return {
    href: parsed.href,
    protocol: (parsed.protocol || '').replace(/:$/, ''),
    hostname: parsed.hostname,
    port: +parsed.port,
    pathname: parsed.pathname.replace(/^(?!\/)/, '/'),
    search: (qsAsString) ? parsed.search : parseQS(parsed.search || ''),
    hash: (parsed.hash || '').replace(/^#/, ''),
    host: parsed.host || window.location.host
  };
}

export function buildUrl(obj: Partial<Omit<ParsedUrl, 'search'>> & { search?: Record<string, any> }): string {
  return (obj.protocol || 'http') + '://' +
    (obj.host ||
      obj.hostname + (obj.port ? `:${obj.port}` : '')) +
    (obj.pathname || '') +
    (obj.search ? `?${formatQS(obj.search || {})}` : '') +
    (obj.hash ? `#${obj.hash}` : '');
}

/**
 * This function deeply compares two objects checking for their equivalence.
 * @param {Object} obj1
 * @param {Object} obj2
 * @param {Object} [options] - Options for comparison.
 * @param {boolean} [options.checkTypes=false] - If set, two objects with identical properties but different constructors will *not* be considered equivalent.
 * @returns {boolean} - Returns `true` if the objects are equivalent, `false` otherwise.
 */
export function deepEqual(obj1: any, obj2: any, { checkTypes = false } = {}): boolean {
  // Quick reference check
  if (obj1 === obj2) return true;

  // If either is null or not an object, do a direct equality check
  if (
    typeof obj1 !== 'object' || obj1 === null ||
    typeof obj2 !== 'object' || obj2 === null
  ) {
    return false;
  }
  // Cache the Array checks
  const isArr1 = Array.isArray(obj1);
  const isArr2 = Array.isArray(obj2);
  // Special case: both are arrays
  if (isArr1 && isArr2) {
    if (obj1.length !== obj2.length) return false;
    for (let i = 0; i < obj1.length; i++) {
      if (!deepEqual(obj1[i], obj2[i], { checkTypes })) {
        return false;
      }
    }
    return true;
  } else if (isArr1 || isArr2) {
    return false;
  }

  // If we’re checking types, compare constructors (e.g., plain object vs. Date)
  if (checkTypes && obj1.constructor !== obj2.constructor) {
    return false;
  }

  // Compare object keys. Cache keys for both to avoid repeated calls.
  const keys1 = Object.keys(obj1);
  const keys2 = Object.keys(obj2);

  if (keys1.length !== keys2.length) return false;

  for (const key of keys1) {
    // If `obj2` doesn't have this key or sub-values aren't equal, bail out.
    if (!Object.prototype.hasOwnProperty.call(obj2, key)) {
      return false;
    }
    if (!deepEqual(obj1[key], obj2[key], { checkTypes })) {
      return false;
    }
  }

  return true;
}

export function mergeDeep(target: Record<string, any>, ...sources: any[]): any {
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    if (!isPlainObject(source)) {
      continue;
    }
    mergeDeepHelper(target, source);
  }
  return target;
}

function mergeDeepHelper(target: any, source: any): void {
  // quick check
  if (!isPlainObject(target) || !isPlainObject(source)) {
    return;
  }

  const keys = Object.keys(source);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key === '__proto__' || key === 'constructor') {
      continue;
    }
    const val = source[key];

    if (isPlainObject(val)) {
      if (!isPlainObject(target[key])) {
        target[key] = {};
      }
      mergeDeepHelper(target[key], val);
    } else if (Array.isArray(val)) {
      if (!Array.isArray(target[key])) {
        target[key] = [...val];
      } else {
        // deduplicate
        const targetArr = target[key] as any[];
        val.forEach(obj => {
          if (!targetArr.some(item => deepEqual(item, obj))) {
            targetArr.push(obj);
          }
        });
      }
    } else {
      // direct assignment
      target[key] = val;
    }
  }
}

/**
 * returns a hash of a string using a fast algorithm
 * source: https://stackoverflow.com/a/52171480/845390
 * @param str
 * @param seed (optional)
 * @returns {string}
 */
export function cyrb53Hash(str: string, seed: number = 0): string {
  // IE doesn't support imul
  // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/imul#Polyfill
  const imul = function(opA: number, opB: number) {
    if (isFn(Math.imul)) {
      return Math.imul(opA, opB);
    } else {
      opB |= 0; // ensure that opB is an integer. opA will automatically be coerced.
      // floating points give us 53 bits of precision to work with plus 1 sign bit
      // automatically handled for our convenience:
      // 1. 0x003fffff /*opA & 0x000fffff*/ * 0x7fffffff /*opB*/ = 0x1fffff7fc00001
      //    0x1fffff7fc00001 < Number.MAX_SAFE_INTEGER /*0x1fffffffffffff*/
      var result = (opA & 0x003fffff) * opB;
      // 2. We can remove an integer coersion from the statement above because:
      //    0x1fffff7fc00001 + 0xffc00000 = 0x1fffffff800001
      //    0x1fffffff800001 < Number.MAX_SAFE_INTEGER /*0x1fffffffffffff*/
      if (opA & 0xffc00000) result += (opA & 0xffc00000) * opB | 0;
      return result | 0;
    }
  };

  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch: number; i < str.length; i++) {
    ch = str.charCodeAt(i);
    h1 = imul(h1 ^ ch, 2654435761);
    h2 = imul(h2 ^ ch, 1597334677);
  }
  h1 = imul(h1 ^ (h1 >>> 16), 2246822507) ^ imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = imul(h2 ^ (h2 >>> 16), 2246822507) ^ imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString();
}

/**
 * returns the result of `JSON.parse(data)`, or undefined if that throws an error.
 * @param data
 * @returns {any}
 */
export function safeJSONParse<T>(data: string): T | undefined {
  try {
    return JSON.parse(data);
  } catch (e) {}
}

export function safeJSONEncode(data: unknown): string | undefined {
  try {
    return JSON.stringify(data);
  } catch (e) {
    return '';
  }
}

/**
 * Returns a memoized version of `fn`.
 *
 * @param fn
 * @param key cache key generator, invoked with the same arguments passed to `fn`.
 *        By default, the first argument is used as key.
 * @return {*}
 */
export type Memoized<T extends AnyFunction> = ((...args: Parameters<T>) => ReturnType<T>) & {
  clear: () => void;
  invalidate: (...args: any[]) => void;
};

export function memoize<T extends AnyFunction>(fn: T, key: (...args: Parameters<T>) => unknown = (...args: any[]) => args[0]): Memoized<T> {
  const cache = new Map();
  const memoized = function (this: unknown, ...args: Parameters<T>): ReturnType<T> {
    const cacheKey = key.apply(this, args);
    if (!cache.has(cacheKey)) {
      cache.set(cacheKey, fn.apply(this, args));
    }
    return cache.get(cacheKey);
  } as Memoized<T>;
  memoized.clear = cache.clear.bind(cache);
  memoized.invalidate = function (this: unknown, ...args: any[]) {
    cache.delete(key.apply(this, args));
  };
  return memoized;
}

/**
 * Returns a Unix timestamp for given time value and unit.
 * @param {number} timeValue numeric value, defaults to 0 (which means now)
 * @param {string} timeUnit defaults to days (or 'd'), use 'm' for minutes. Any parameter that isn't 'd' or 'm' will return Date.now().
 * @returns {number}
 */
export function getUnixTimestampFromNow(timeValue: number = 0, timeUnit: string = 'd'): number {
  const acceptableUnits = ['m', 'd'];
  if (acceptableUnits.indexOf(timeUnit) < 0) {
    return Date.now();
  }
  const millisecondsOffset = timeUnit === 'm'
    ? timeValue * 60 * 1000
    : timeValue * 24 * 60 * 60 * 1000;
  return Date.now() + (timeValue && timeValue > 0 ? millisecondsOffset : 0);
}

/**
 * Converts given object into an array, so {key: 1, anotherKey: 'fred', third: ['fred']} is turned
 * into [{key: 1}, {anotherKey: 'fred'}, {third: ['fred']}]
 * @param {Object} obj the object
 * @returns {Array}
 */
export function convertObjectToArray(obj: Record<string, any>): Array<Record<string, any>> {
  return Object.keys(obj).map(key => {
    return { [key]: obj[key] };
  });
}

/**
 * Sets dataset attributes on a script
 * @param {HTMLScriptElement} script
 * @param {object} attributes
 */
export function setScriptAttributes(script: HTMLScriptElement, attributes: Record<string, string>): void {
  Object.entries(attributes).forEach(([k, v]) => script.setAttribute(k, v));
}

/**
 * Perform a binary search for `el` on an ordered array `arr`.
 *
 * @returns the lowest nonnegative integer I that satisfies:
 *   key(arr[i]) >= key(el) for each i between I and arr.length
 *
 *   (if one or more matches are found for `el`, returns the index of the first;
 *   if the element is not found, return the index of the first element that's greater;
 *   if no greater element exists, return `arr.length`)
 */
export function binarySearch<T>(arr: T[], el: T, key: (el: T) => unknown = (el) => el): number {
  let left = 0;
  let right = arr.length && arr.length - 1;
  const target = key(el);
  while (right - left > 1) {
    const middle = left + Math.round((right - left) / 2);
    if (target > key(arr[middle])) {
      left = middle;
    } else {
      right = middle;
    }
  }
  while (arr.length > left && target > key(arr[left])) {
    left++;
  }
  return left;
}

/**
 * Checks if an object has non-serializable properties.
 * Non-serializable properties are functions and RegExp objects.
 *
 * @param {Object} obj - The object to check.
 * @param {Set} checkedObjects - A set of properties that have already been checked.
 * @returns {boolean} - Returns true if the object has non-serializable properties, false otherwise.
 */
export function hasNonSerializableProperty(obj: Record<string, any>, checkedObjects: Set<unknown> = new Set()): boolean {
  for (const key in obj) {
    const value = obj[key];
    const type = typeof value;

    if (
      value === undefined ||
      type === 'function' ||
      type === 'symbol' ||
      value instanceof RegExp ||
      value instanceof Map ||
      value instanceof Set ||
      value instanceof Date ||
      (value !== null && type === 'object' && Object.prototype.hasOwnProperty.call(value, 'toJSON'))
    ) {
      return true;
    }
    if (value !== null && type === 'object' && value.constructor === Object) {
      if (checkedObjects.has(value)) {
        // circular reference, means we have a non-serializable property
        return true;
      }
      checkedObjects.add(value);
      if (hasNonSerializableProperty(value, checkedObjects)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns the value of a nested property in an array of objects.
 *
 * @param {Array} collection - Array of objects.
 * @param {String} key - Key of nested property.
 * @returns {any|undefined} - Value of nested property.
 */
export function setOnAny(collection: unknown[], key: string): unknown {
  for (let i = 0, result: unknown; i < collection.length; i++) {
    result = deepAccess(collection[i], key);
    if (result) {
      return result;
    }
  }
  return undefined;
}

export function extractDomainFromHost(pageHost: string): string | null {
  let domain = null;
  try {
    const domains = /[-\w]+\.([-\w]+|[-\w]{3,}|[-\w]{1,3}\.[-\w]{2})$/i.exec(pageHost);
    if (domains != null && domains.length > 0) {
      domain = domains[0];
      for (let i = 1; i < domains.length; i++) {
        if (domains[i].length > domain.length) {
          domain = domains[i];
        }
      }
    }
  } catch (e) {
    domain = null;
  }
  return domain;
}

export function triggerNurlWithCpm(bid: { nurl?: string }, cpm: number | string): void {
  if (isStr(bid.nurl) && bid.nurl !== '') {
    bid.nurl = bid.nurl.replace(
      /\${AUCTION_PRICE}/,
      String(cpm)
    );
    politeTriggerPixel(bid.nurl);
  }
}
