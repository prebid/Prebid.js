import { ACTIVITY_ACCESS_REQUEST_CREDENTIALS } from './activities/activities.js';
import { callerActivityParams } from './activities/activityParams.js';
import { isActivityAllowed } from './activities/rules.js';
import { config } from './config.js';
import { getReferrerPolicy, isNoReferrer, PAGE_DETAIL_DENIED_REFERRER_POLICY } from './activities/pageDetail.js';
import { buildUrl, logError, logWarn, parseUrl } from './utils.js';
import type { ModuleType } from "./activities/modules.ts";

export const dep = {
  // eslint-disable-next-line no-restricted-properties
  fetch: window.fetch.bind(window),
  makeRequest: (r, o?) => new Request(r, o),
  timeout(timeout, resource) {
    const ctl = new AbortController();
    let cancelTimer = setTimeout(() => {
      ctl.abort();
      logError(`Request timeout after ${timeout}ms`, resource);
      cancelTimer = null;
    }, timeout);
    return {
      signal: ctl.signal,
      done() {
        cancelTimer && clearTimeout(cancelTimer);
      }
    };
  }
};

const GET = 'GET';
const POST = 'POST';
const CTYPE = 'Content-Type';
const KEEPALIVE_MAX_BODY_SIZE = 64 * 1024;
export interface AjaxOptions {
  /**
   * HTTP method.
   */
  method?: string;
  /**
   * Custom HTTP headers.
   */
  customHeaders?: Record<string, string>;
  /**
   * Content type.
   */
  contentType?: string;
  /**
   * Whether 3rd party cookies (and some other less relevant features, like HTTP auth)_
   * should be enabled.
   */
  withCredentials?: boolean;
  /**
   * Fetch keepalive flag.
   */
  keepalive?: boolean
  /**
   * Referrer policy for the request. Only 'no-referrer' is used: a request's policy replaces the page's, and any other
   * could send more than the page's own. Other values are ignored, leaving the page's Referrer-Policy in charge.
   * When `transmitPageDetail` is denied to the caller, or the caller is not known, core sets 'no-referrer' regardless.
   */
  referrerPolicy?: ReferrerPolicy
}

/**
 * transform legacy `ajax` parameters into a fetch request.
 * @returns {Request}
 */
export function toFetchRequest(url, data, options: AjaxOptions = {}) {
  const method = options.method || (data ? POST : GET);
  if (method === GET && data) {
    const urlInfo = parseUrl(url, options);
    Object.assign(urlInfo.search, data);
    url = buildUrl(urlInfo);
  }
  const headers = new Headers(options.customHeaders);
  headers.set(CTYPE, options.contentType || 'text/plain');
  const rqOpts: any = {
    method,
    headers
  };
  if (method !== GET && data) {
    rqOpts.body = data;
  }
  if (options.withCredentials) {
    rqOpts.credentials = 'include';
  }
  if (isNoReferrer(options.referrerPolicy)) {
    rqOpts.referrerPolicy = options.referrerPolicy;
  }
  const request = dep.makeRequest(url, rqOpts);
  if (options.keepalive) {
    // do not set the "real" keepalive flag as Safari won't allow us to change it
    (request as any)._keepalive = true;
    // record the body size now, so that the fetcher doesn't need to read it back asynchronously
    (request as any)._bodySize = bodySize(rqOpts.body);
  }
  return request;
}

/**
 * Size in bytes of a request body, if it can be known synchronously.
 */
function bodySize(body): number | undefined {
  if (body == null) return 0;
  if (typeof body === 'string') return new Blob([body]).size;
  return undefined;
}

function knownBodySize(resource, options): number | undefined {
  if (options?.body != null) return bodySize(options.body);
  if (resource?._bodySize != null) return resource._bodySize;
  if (typeof resource === 'string' || resource instanceof URL) return 0;
  return undefined;
}

/**
 * The components a request is made for. With `credentials` false, they are not considered for
 * `accessRequestCredentials` (so credentials are always denied), only for other checks such as `transmitPageDetail`.
 */
function callerContext(callers = [], credentials = true) {
  const stack = [callers];
  return {
    attach(fn, callers) {
      return function (...args) {
        stack.push(callers);
        try {
          return fn(...args);
        } finally {
          stack.pop();
        }
      };
    },
    getCallers() {
      return stack[stack.length - 1];
    },
    getCredentialCallers() {
      return credentials ? stack[stack.length - 1] : [];
    }
  };
}

function fixedCallerContext(moduleType, moduleName) {
  return {
    attach: (fn) => fn,
    getCallers: () => [[moduleType, moduleName]],
    getCredentialCallers: () => [[moduleType, moduleName]]
  };
}

/**
 * `getReferrerPolicy` for the callers in `context`. Unknown callers are treated as denied `transmitPageDetail`, since
 * there is no component to check it for. Callers are checked with `callerActivityParams`: a bidder adapter running for
 * one of its aliases is checked as the alias.
 */
function callerReferrerPolicy(context, policy?: ReferrerPolicy): ReferrerPolicy | undefined {
  const callers = context.getCallers();
  if (callers.length === 0) return PAGE_DETAIL_DENIED_REFERRER_POLICY;
  return getReferrerPolicy(callers.map(([moduleType, moduleName]) => callerActivityParams(moduleType, moduleName)), policy);
}

/**
 * Return a version of `fetch` that automatically cancels requests after `timeout` milliseconds.
 *
 * If provided, `request` and `done` should be functions accepting a single argument.
 * `request` is invoked at the beginning of each request, and `done` at the end; both are passed its origin.
 */
export function fetcherFactory(timeout = 3000, { request, done }: any = {}, moduleType?: string, moduleName?: string): typeof window['fetch'] {
  return fetcherFactoryImpl(callerContext(), timeout, { request, done }, moduleType, moduleName);
}
(fetcherFactory as any).withCallers = (callers) => {
  // this is not intended to be used directly; see plugins/callerContext.js
  return (...args) => {
    return fetcherFactoryImpl(callerContext(callers), ...args);
  };
};

function throwingFetcher(context, timeout = 3000, { request, done }: any = {}, moduleType?: string, moduleName?: string) {
  if (moduleName && moduleType) {
    context = fixedCallerContext(moduleType, moduleName);
  }
  let start = (resource, options?) => {
    // special treatment for keepalive - because of inconsistent browser behavior,
    // start with keepalive: false when possible and flip it as a last step
    // Updating request options with new Request(oldRequest, newOptions):
    //  on Firefox, will default newOptions.keepalive = false
    //  on Safari, will not allow keepalive = true to become = false
    const keepalive = options?.keepalive ?? resource?._keepalive ?? resource?.keepalive;
    let to;
    try {
      if (timeout != null && options?.signal == null && !config.getConfig('disableAjaxTimeout')) {
        to = dep.timeout(timeout, resource);
        options = Object.assign({ signal: to.signal }, options);
      }
      const isKeepaliveRequest = resource instanceof Request && resource.keepalive === true;
      // when `transmitPageDetail` is denied to a caller, or the caller is not known, don't let the Referer header carry the page URL.
      // A `Request`'s own policy is kept only if it is 'no-referrer' (as `ajax` options are): copying the request
      // below would otherwise drop it.
      const resourcePolicy = resource instanceof Request && isNoReferrer(resource.referrerPolicy) ? resource.referrerPolicy : undefined;
      const referrerPolicy = callerReferrerPolicy(context, options?.referrerPolicy ?? resourcePolicy);
      // `new Request(request, init)` resets the referrer policy when `init` is not empty, so set it every time
      const withReferrerPolicy = (init: RequestInit): RequestInit => referrerPolicy ? { ...init, referrerPolicy } : init;
      let request = dep.makeRequest(resource, withReferrerPolicy({
        ...options,
        keepalive: isKeepaliveRequest
      }));

      if (
        request.credentials === 'include' && (
          context.getCredentialCallers().length === 0 ||
          context.getCredentialCallers().some(([moduleType, moduleName]) => !isActivityAllowed(ACTIVITY_ACCESS_REQUEST_CREDENTIALS, callerActivityParams(moduleType, moduleName)))
        )
      ) {
        request = dep.makeRequest(request, withReferrerPolicy({
          credentials: 'same-origin'
        }));
      }
      // Reuse the caller's body only when it is a string. Other bodies are buffered from `request`:
      // serializing e.g. FormData again would generate a new multipart boundary that no longer matches
      // the Content-Type header copied from `request`.
      const stringBody = typeof options?.body === 'string' ? options.body : undefined;
      const sendWithoutKeepalive = (body: Blob | string = stringBody) => {
        if (!request.keepalive) return dep.fetch(request);
        // Firefox may not expose Request.body even when blob() can read a payload.
        // Only GET and HEAD are guaranteed not to have a body.
        if (body == null && request.method !== GET && request.method !== 'HEAD') {
          return request.clone().blob().then(sendWithoutKeepalive);
        }
        // Safari cannot clear keepalive by copying a Request. Rebuild from its URL,
        // using a buffered body so that this also works without streaming uploads.
        const { url, method, headers, credentials, mode, cache, redirect, referrer, referrerPolicy, integrity, signal } = request;
        return dep.fetch(dep.makeRequest(url, {
          method,
          headers,
          credentials,
          mode,
          cache,
          redirect,
          referrer,
          referrerPolicy,
          integrity,
          signal,
          body,
          keepalive: false
        }));
      };
      let pm;
      if (keepalive) {
        const send = (size: number, body?: Blob | string) => {
          if (size > KEEPALIVE_MAX_BODY_SIZE) {
            logWarn(`Ignoring keepalive: request body exceeds ${KEEPALIVE_MAX_BODY_SIZE} bytes`, request);
            return sendWithoutKeepalive(body);
          } else {
            request = dep.makeRequest(request, withReferrerPolicy({
              keepalive: true
            }));
          }
          return dep.fetch(request);
        };
        const size = knownBodySize(resource, options);
        if (size != null) {
          // start the request synchronously: keepalive requests are often sent as the page is being unloaded
          // (e.g. on pagehide), and some browsers (Firefox) drop requests started after the handler returns
          pm = new Promise(resolve => resolve(send(size)));
        } else {
          // requests can be "used" only once - and blob() counts as usage, so clone the request
          pm = request.clone().blob().then(blob => send(blob.size, blob));
        }
      } else {
        pm = sendWithoutKeepalive();
      }
      if (to?.done != null) pm = pm.finally(to.done);
      return pm;
    } catch (e) {
      to?.done?.();
      throw e;
    }
  };

  if (request != null || done != null) {
    start = ((fetch) => function (resource, options) {
      const origin = new URL(resource?.url == null ? resource : resource.url, document.location as unknown as string).origin;
      let req = fetch(resource, options);
      request && request(origin);
      if (done) req = req.finally(() => done(origin));
      return req;
    })(start);
  }
  return { start, context };
}

function fetcherFactoryImpl(context, timeout = 3000, { request, done }: any = {}, moduleType?: string, moduleName?: string): typeof window.fetch {
  let start;
  ({ start, context } = throwingFetcher(context, timeout, { request, done }, moduleType, moduleName));
  // native fetch never throws synchronously
  const fetcher = (resource, options) => {
    try {
      return start(resource, options);
    } catch (e) {
      return Promise.reject(e);
    }
  };
  (fetcher as any).withCallers = (callers) => context.attach(fetcher, callers);
  return fetcher;
}

export type XHR = ReturnType<typeof toXHR>;

function toXHR({ status, statusText = '', headers, url }: {
  status: number;
  statusText?: string;
  headers?: Response['headers'];
  url?: string;
}, responseText: string) {
  let xml: Document;
  function getXML(onError?) {
    if (xml === undefined) {
      try {
        xml = new DOMParser().parseFromString(responseText, headers?.get(CTYPE)?.split(';')?.[0] as any);
      } catch (e) {
        xml = null;
        onError && onError(e);
      }
    }
    return xml;
  }
  return {
    // eslint-disable-next-line no-restricted-globals
    readyState: XMLHttpRequest.DONE,
    status,
    statusText,
    responseText,
    response: responseText,
    responseType: '',
    responseURL: url,
    get responseXML() {
      return getXML(logError);
    },
    getResponseHeader: (header) => headers?.has(header) ? headers.get(header) : null,
    toJSON() {
      return Object.assign({ responseXML: getXML() }, this);
    },
    timedOut: false
  };
}

/**
 * attach legacy `ajax` callbacks to a fetch promise.
 */
export function attachCallbacks(fetchPm: Promise<Response>, callback: AjaxCallback) {
  const { success, error } = typeof callback === 'object' && callback != null ? callback : {
    success: typeof callback === 'function' ? callback : () => null,
    error: (e, x) => logError('Network error', e, x)
  };
  return fetchPm.then(response => response
    .text()
    .then((responseText) => [response, responseText] as [Response, string]))
    .then(([response, responseText]) => {
      const xhr = toXHR(response, responseText);
      response.ok || response.status === 304 ? success(responseText, xhr) : error(response.statusText, xhr);
    }, (reason) => error('', Object.assign(
      toXHR({ status: 0 }, ''),
      { reason, timedOut: reason?.name === 'AbortError' }))
    );
}

export type AjaxSuccessCallback = (responseText: string, xhr: XHR) => void;
export type AjaxErrorCallback = (statusText: string, xhr: XHR) => void;
export type AjaxCallback = AjaxSuccessCallback | { success?: AjaxErrorCallback; error?: AjaxSuccessCallback };

export function ajaxBuilder(timeout = 3000, { request, done } = {} as any, moduleType?: string, moduleName?: string) {
  return ajaxBuilderImpl(callerContext(), timeout, { request, done }, moduleType, moduleName);
}
(ajaxBuilder as any).withCallers = (callers) => {
  // this is not intended to be used directly; see plugins/callerContext.js
  return (...args) => {
    return ajaxBuilderImpl(callerContext(callers), ...args);
  };
};

function ajaxBuilderImpl(context, timeout = 3000, { request, done } = {} as any, moduleType?: string, moduleName?: string) {
  const { start } = throwingFetcher(context, timeout, { request, done }, moduleType, moduleName);
  function ajax(url: string, callback?: AjaxCallback, data?: unknown, options: AjaxOptions = {}) {
    attachCallbacks(start(toFetchRequest(url, data, options)), callback);
  }
  (ajax as any).withCallers = (callers) => context.attach(ajax, callers);
  return ajax;
}

const CORS_SAFELISTED_CONTENT_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];
// bytes that make a request header value CORS-unsafe (https://fetch.spec.whatwg.org/#cors-unsafe-request-header-byte)
// eslint-disable-next-line no-control-regex
const CORS_UNSAFE_HEADER_BYTES = /[\x00-\x08\x0a-\x1f"():<>?@[\\\]{}\x7f]/;

/** True if `contentType` is a CORS-safelisted Content-Type value, which a no-cors request keeps. */
function isCorsSafelistedContentType(contentType: string): boolean {
  return contentType.length <= 128 &&
    !CORS_UNSAFE_HEADER_BYTES.test(contentType) &&
    CORS_SAFELISTED_CONTENT_TYPES.includes(contentType.split(';')[0].trim().toLowerCase());
}
// per-field allowance for the multipart boundary and headers of a FormData body
const FORM_DATA_FIELD_OVERHEAD = 128;

/**
 * Size in bytes of a beacon body, measured synchronously. For FormData it is an estimate that includes an allowance
 * for the multipart encoding.
 */
function beaconBodySize(data): number {
  const textSize = (text) => new Blob([String(text)]).size;
  if (data == null) return 0;
  if (data instanceof Blob) return data.size;
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data.byteLength;
  if (data instanceof FormData) {
    let size = 0;
    data.forEach((value, name) => {
      size += textSize(name) + FORM_DATA_FIELD_OVERHEAD +
        (value instanceof Blob ? value.size + textSize((value as File).name ?? '') : textSize(value));
    });
    return size;
  }
  // strings, URLSearchParams and other objects are sent as their string form
  return textSize(data);
}

// body bytes of the keepalive requests `fetchBeacon` has in flight
let beaconBytesInFlight = 0;

/**
 * Send `data` to `url` the way `navigator.sendBeacon` does (a POST that outlives the page, with credentials),
 * through a keepalive `fetch` that sets `referrerPolicy`. When its other keepalive beacons still in flight leave
 * too little of the browser's keepalive quota for this one, it is sent without keepalive instead (a refused keepalive
 * request can't be told apart from one that failed after reaching the server, so it is never sent again).
 * Returns false, without sending, if the body is larger than the keepalive limit or the request cannot be made, and
 * undefined, without sending, if the fetch implementation does not carry `referrerPolicy` (the XHR-backed ponyfill
 * of ES5 builds, which can restrict the Referer for no transport).
 */
function fetchBeacon(url, data, referrerPolicy: ReferrerPolicy): boolean | undefined {
  const size = beaconBodySize(data);
  if (size > KEEPALIVE_MAX_BODY_SIZE) return false;
  // like sendBeacon, use a CORS request only when the body's content type requires one
  const contentType = data instanceof Blob ? data.type : '';
  const mode = contentType && !isCorsSafelistedContentType(contentType) ? 'cors' : 'no-cors';
  const keepalive = beaconBytesInFlight + size <= KEEPALIVE_MAX_BODY_SIZE;
  try {
    const request = dep.makeRequest(url, {
      method: POST,
      body: data,
      credentials: 'include',
      mode,
      keepalive,
      referrerPolicy
    });
    if (request.referrerPolicy !== referrerPolicy) return undefined;
    let sent = dep.fetch(request);
    if (keepalive && size) {
      beaconBytesInFlight += size;
      sent = sent.finally(() => { beaconBytesInFlight -= size; });
    }
    sent.catch(() => null);
    return true;
  } catch (e) {
    return false;
  }
}

const beaconContext = callerContext();

/**
 * simple wrapper around sendBeacon such that invocations of navigator.sendBeacon can be centrally maintained.
 * verifies that the navigator and sendBeacon are defined for maximum compatibility.
 * When `transmitPageDetail` is denied to the caller, or the caller is not known (see plugins/callerContext.js), sends through a keepalive
 * `fetch` that sets a restrictive referrer policy instead, as `navigator.sendBeacon` cannot set one; when the fetch
 * implementation does not carry `referrerPolicy`, uses `navigator.sendBeacon`.
 * @param url The URL that will receive the data. Can be relative or absolute.
 * @param data An ArrayBuffer, a TypedArray, a DataView, a Blob, a string literal or object, a FormData or a URLSearchParams object containing the data to send.
 * @returns true if the user agent successfully queued the data for transfer. Otherwise, it returns false.
 */
export function sendBeacon(url: string, data?): boolean {
  const referrerPolicy = callerReferrerPolicy(beaconContext);
  if (referrerPolicy != null) {
    const sent = fetchBeacon(url, data, referrerPolicy);
    if (sent !== undefined) return sent;
  }
  if (!window.navigator || !window.navigator.sendBeacon) {
    return false;
  }
  return window.navigator.sendBeacon(url, data);
}
// this is not intended to be used directly; see plugins/callerContext.js
// (calls go through the `sendBeacon` binding, so that stubbing it still intercepts them)
(sendBeacon as any).withCallers = (callers) => beaconContext.attach((url, data) => sendBeacon(url, data), callers);

function requireNames<T extends typeof ajaxBuilder | typeof fetcherFactory>(fn: T) {
  return function (moduleType: ModuleType, moduleName: string, timeout?: number, requestCallbacks?): ReturnType<T> {
    if (!moduleType || !moduleName) {
      throw new Error('moduleType and moduleName are required');
    }
    return (fn as any)(timeout, requestCallbacks, moduleType, moduleName);
  };
}

/**
 * A version of ajaxBuilder that requires an explicit moduleType and moduleName.
 */
export const qualifiedAjaxBuilder = requireNames(ajaxBuilder);
/**
 * A version of fetcherFactory that requires an explicit moduleType and moduleName.
 */
export const qualifiedFetcherFactory = requireNames(fetcherFactory);

/**
 * A version of sendBeacon that requires an explicit moduleType and moduleName.
 */
export function qualifiedSendBeacon(moduleType: ModuleType, moduleName: string): typeof sendBeacon {
  if (!moduleType || !moduleName) {
    throw new Error('moduleType and moduleName are required');
  }
  return (sendBeacon as any).withCallers([[moduleType, moduleName]]);
}

export const ajax = ajaxBuilder();
export const fetch = fetcherFactory();

// 'ajax' / 'fetch' (together with ajaxBuilder and fetcherFactory) are automatically decorated with
// moduleType/moduleName at build time - see plugins/callerContext.js. 'noCredsAjax' / 'noCredsFetch' are decorated
// too, but their callers are used only for checks other than credentials (such as the referrer policy for
// `transmitPageDetail`), so they never include request credentials.

/**
 * A version of `ajax` that will never include request credentials (withCredentials = false).
 */
export const noCredsAjax = ajaxBuilderImpl(callerContext([], false));
/**
 * A version of `fetch` that will  never include request credentials (credentials = 'same-origin').
 */
export const noCredsFetch = fetcherFactoryImpl(callerContext([], false));

export type Ajax = typeof ajax;
