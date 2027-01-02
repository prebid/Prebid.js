import type { EventTrackerResponse } from './types/ortb/native.d.ts';
import { attributeValue } from './utils/xml.js';

export type ParsedEventTrackers = { [type: number]: { [method: number]: string[] } };

export const TRACKER_METHOD_IMG = 1;
export const TRACKER_METHOD_JS = 2;
export const EVENT_TYPE_IMPRESSION = 1;
export const EVENT_TYPE_WIN = 500;
export const EVENT_TYPE_VIEWABLE = 2;

export function trackerScript(url: string): string {
  // Some bidders supply HTML character references. Leave one decoding pass to the browser.
  const src = attributeValue(url).replace(/&amp;(?=(?:[a-z][a-z0-9]*|#\d+|#x[\da-f]+);)/gi, '&');
  return `<script async src="${src}"></script>`;
}

/**
 * Returns a map from event type (EVENT_TYPE_*)
 * to a map from tracker method (TRACKER_METHOD_*)
 * to an array of tracking URLs
 *
 * @param {{}[]} eventTrackers an array of "Event Tracker Response Object" as defined
 *  in the ORTB native 1.2 spec (https://www.iab.com/wp-content/uploads/2018/03/OpenRTB-Native-Ads-Specification-Final-1.2.pdf, section 5.8)
 * @returns {{[type: string]: {[method: string]: string[]}}}
 */
export function parseEventTrackers(eventTrackers?: EventTrackerResponse[] | null): ParsedEventTrackers {
  return (eventTrackers ?? []).reduce<ParsedEventTrackers>((tally, { event, method, url }) => {
    const trackersForType = tally[event] = tally[event] ?? {};
    const trackersForMethod = trackersForType[method] = trackersForType[method] ?? [];
    trackersForMethod.push(url);
    return tally;
  }, {});
}
