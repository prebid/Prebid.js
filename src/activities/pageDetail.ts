import { isActivityAllowed } from './rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from './activities.js';
import type { ActivityParams } from './params.js';

export interface PageDocumentOptions {
  /** When `win`'s document cannot be read (e.g. a cross-origin top window), read this window's instead. */
  fallbackWin?: Window;
}

export interface DocumentTitleOptions extends PageDocumentOptions {
  /** When the document has no title, use its `og:title` meta tag. */
  ogTitle?: boolean;
}

/**
 * Runs `read` on the first readable document among `win` and `fallbackWin`; '' if neither can be read or the
 * `transmitPageDetail` activity is denied for `params`.
 */
function readPageDocument(params: ActivityParams, win: Window, fallbackWin: Window | undefined, read: (doc: Document) => string): string {
  if (!isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, params)) return '';
  for (const w of fallbackWin ? [win, fallbackWin] : [win]) {
    let doc: Document;
    try {
      doc = w.document;
    } catch (e) {
      continue; // not readable; try the fallback window, if any
    }
    try {
      return read(doc) || '';
    } catch (e) {
      return '';
    }
  }
  return '';
}

/**
 * The content of the `<meta>` tag for `name`: Open Graph tags (`og:*`) are matched on their `property` attribute,
 * as the Open Graph protocol defines them, and all others on `name`.
 */
function metaTag(doc: Document, name: string): HTMLMetaElement | null {
  const attr = name.startsWith('og:') ? 'property' : 'name';
  return doc.querySelector<HTMLMetaElement>(`meta[${attr}="${name}"]`);
}

function metaContent(doc: Document, name: string): string | undefined {
  return metaTag(doc, name)?.content;
}

/**
 * `win`'s document title, or '' if it cannot be read or the `transmitPageDetail` activity is denied for `params`
 * (the component that will send it, e.g. `activityParams(MODULE_TYPE_BIDDER, bidderRequest.bidderCode)`).
 *
 * Core deliberately does not put the title on the bid request: a module only sends it if it asks for it here.
 */
export function getDocumentTitle(params: ActivityParams, win: Window = window, { ogTitle = false, fallbackWin }: DocumentTitleOptions = {}): string {
  return readPageDocument(params, win, fallbackWin, (doc) => doc.title || (ogTitle && metaContent(doc, 'og:title')));
}

/**
 * The content of the first `<meta>` tag in `win`'s document for one of `names`, tried in order (e.g.
 * `['description', 'og:description']`): `og:*` names match the tag's `property`, others its `name`. The first tag found
 * is used even if its content is empty; later names are only tried when the earlier tags don't exist. '' if there is none,
 * the document cannot be read, or the `transmitPageDetail` activity is denied for `params`.
 *
 * Use this, not a direct DOM lookup, for page metadata (description, keywords, `og:*` tags) that leaves the page.
 */
export function getPageMeta(params: ActivityParams, names: string[], win: Window = window, { fallbackWin }: PageDocumentOptions = {}): string {
  return readPageDocument(params, win, fallbackWin, (doc) => {
    for (const name of names) {
      const tag = metaTag(doc, name);
      // the first tag that exists wins, even with empty content, as modules' `a || b` element lookups did
      if (tag) return tag.content;
    }
    return '';
  });
}
