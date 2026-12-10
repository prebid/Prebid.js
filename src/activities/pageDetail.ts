import { isActivityAllowed } from './rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from './activities.js';
import type { ActivityParams } from './params.js';

/**
 * `win`'s document title, or '' if it cannot be read or the `transmitPageDetail` activity is denied for `params`
 * (the component that will send it, e.g. `activityParams(MODULE_TYPE_BIDDER, bidderRequest.bidderCode)`).
 *
 * Core deliberately does not put the title on the bid request: a module only sends it if it asks for it here.
 */
export function getDocumentTitle(params: ActivityParams, win: Window = window): string {
  if (!isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, params)) return '';
  try {
    return win.document.title || '';
  } catch (e) {
    return '';
  }
}
