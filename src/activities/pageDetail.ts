import { isActivityAllowed } from './rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from './activities.js';
import type { ActivityParams } from './params.js';

export interface PageDocumentOptions {
  /** When `win`'s document cannot be read (e.g. a cross-origin top window), read this window's instead. */
  fallbackWin?: Window;
}

export interface TitleOptions {
  /** When the document has no title, use its `og:title` meta tag. */
  ogTitle?: boolean;
}

export type DocumentTitleOptions = PageDocumentOptions & TitleOptions;

export type MetaSelector = { name: string } | { property: string };

/**
 * The document to read page detail (title, meta tags, ...) from, for data that leaves the page: `win`'s, or
 * `fallbackWin`'s if `win`'s cannot be read. `null` if neither can be read, or if the `transmitPageDetail` activity
 * is denied for `params` (the component that will send it, e.g.
 * `activityParams(MODULE_TYPE_BIDDER, bidderRequest.bidderCode)`).
 *
 * Meant for reads only; use `document` for anything else.
 */
export function getPageDocument(params: ActivityParams, win: Window = window, { fallbackWin }: PageDocumentOptions = {}): Document | null {
  if (!isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, params)) return null;
  for (const w of fallbackWin ? [win, fallbackWin] : [win]) {
    try {
      return w.document;
    } catch (e) {
      // not readable; try the fallback window, if any
    }
  }
  return null;
}

/** `doc`'s title, or with `ogTitle`, its `og:title` meta tag when it has none. */
export function getTitle(doc: Document, { ogTitle = false }: TitleOptions = {}): string {
  return doc.title || (ogTitle && getMeta(doc, { property: 'og:title' })) || '';
}

/**
 * The `content` of the first `<meta>` tag in `doc`'s `<head>` that matches one of `selectors`, tried in order, e.g.
 * `getMeta(doc, { name: 'description' }, { property: 'og:description' })`. A matching tag with no content stops the
 * search, as a `querySelector(a) || querySelector(b)` chain does. '' if no tag matches. Tags outside `<head>` are
 * ignored: meta tags belong there, and a module moved onto this helper must not start sending tags it never read.
 */
export function getMeta(doc: Document, ...selectors: MetaSelector[]): string {
  for (const selector of selectors) {
    const [attr, value] = Object.entries(selector)[0];
    const meta = doc.head?.querySelector<HTMLMetaElement>(`meta[${attr}="${value.replace(/["\\]/g, '\\$&')}"]`);
    if (meta) return meta.content || '';
  }
  return '';
}

/**
 * `getTitle` of `getPageDocument`; '' if there is no document to read.
 *
 * Core deliberately does not put the title on the bid request: a module only sends it if it asks for it here.
 */
export function getDocumentTitle(params: ActivityParams, win: Window = window, { ogTitle, fallbackWin }: DocumentTitleOptions = {}): string {
  const doc = getPageDocument(params, win, { fallbackWin });
  return doc ? getTitle(doc, { ogTitle }) : '';
}

/**
 * The referrer policy that core sets on requests made for a component that `transmitPageDetail` is denied to:
 * cross-site requests carry only the page's origin (the same home page the component gets in place of the page
 * URL), and requests from an HTTPS page to an HTTP URL carry no referrer.
 */
export const PAGE_DETAIL_DENIED_REFERRER_POLICY: ReferrerPolicy = 'strict-origin-when-cross-origin';

/**
 * Referrer policies that never send more than the origin cross-site, nor anything from an HTTPS page to an HTTP URL.
 */
const STRICT_REFERRER_POLICIES: ReadonlySet<string> = new Set<ReferrerPolicy>([
  'no-referrer',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin'
]);

/** True if `policy` never sends more than the origin cross-site, nor anything on a downgrade to HTTP. */
export function isStrictReferrerPolicy(policy: unknown): policy is ReferrerPolicy {
  return typeof policy === 'string' && STRICT_REFERRER_POLICIES.has(policy.toLowerCase());
}

/** True if `transmitPageDetail` is denied to any of the components in `params`. */
export function isPageDetailDenied(...params: ActivityParams[]): boolean {
  return params.some(p => !isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, p));
}

/**
 * The referrer policy to set on a request made for the components in `params`, given the `policy` it would
 * otherwise use (if any):
 *
 *  - if `transmitPageDetail` is allowed to all of them, `policy`, unchanged (`undefined` leaves the page's
 *    Referrer-Policy in charge);
 *  - if it is denied to any of them, `policy` if it is at least as strict as `PAGE_DETAIL_DENIED_REFERRER_POLICY`
 *    (e.g. 'no-referrer'), and `PAGE_DETAIL_DENIED_REFERRER_POLICY` otherwise (including when `policy` is unset).
 */
export function getReferrerPolicy(params: ActivityParams | ActivityParams[], policy?: ReferrerPolicy): ReferrerPolicy | undefined {
  if (!isPageDetailDenied(...(Array.isArray(params) ? params : [params]))) return policy;
  return isStrictReferrerPolicy(policy) ? policy : PAGE_DETAIL_DENIED_REFERRER_POLICY;
}
