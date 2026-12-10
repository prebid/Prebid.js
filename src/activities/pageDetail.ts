import { isActivityAllowed } from './rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from './activities.js';
import type { ActivityParams } from './params.js';

export interface DocumentTitleOptions {
  /** When the document has no title, use its `og:title` meta tag. */
  ogTitle?: boolean;
  /** When `win`'s document cannot be read (e.g. a cross-origin top window), read this window's instead. */
  fallbackWin?: Window;
}

/**
 * `win`'s document title, or '' if it cannot be read or the `transmitPageDetail` activity is denied for `params`
 * (the component that will send it, e.g. `activityParams(MODULE_TYPE_BIDDER, bidderRequest.bidderCode)`).
 *
 * Core deliberately does not put the title on the bid request: a module only sends it if it asks for it here.
 */
export function getDocumentTitle(params: ActivityParams, win: Window = window, { ogTitle = false, fallbackWin }: DocumentTitleOptions = {}): string {
  if (!isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, params)) return '';
  for (const w of fallbackWin ? [win, fallbackWin] : [win]) {
    try {
      const doc = w.document;
      return doc.title || (ogTitle && doc.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content) || '';
    } catch (e) {
      // not readable; try the fallback window, if any
    }
  }
  return '';
}
