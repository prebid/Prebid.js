import { config } from './config.js';
import { logWarn } from './utils.js';
import { hook } from './hook.js';
import type { RefererInfo } from './refererDetection.js';
import type { ORTBRequest } from './types/ortb/request.d.ts';
import type { DeepPartial } from './types/objects.d.ts';

export const VIDEO_PAGE_URL_SCOPES = {
  ANY_VIDEO_ONLY: 'anyVideoOnly',
  ALL_VIDEO_ONLY: 'allVideoOnly',
} as const;

export type VideoPageUrlScope = typeof VIDEO_PAGE_URL_SCOPES[keyof typeof VIDEO_PAGE_URL_SCOPES];

export interface VideoPageUrlConfig {
  /**
   * Which bidder requests have their page URL limited to the site's home page:
   *  - 'anyVideoOnly': requests that include at least one video-only ad unit;
   *  - 'allVideoOnly': requests where every ad unit is video-only.
   * An ad unit is video-only when its `mediaTypes` has `video` and no other media type.
   */
  scope: VideoPageUrlScope;
}

declare module './config' {
  interface Config {
    /**
     * Limit the page URL sent with bid requests for video-only ad units to the site's home page,
     * and remove the fields that identify or describe the page and its video content.
     */
    videoPageUrl?: VideoPageUrlConfig;
  }
}

const SCOPES = Object.values(VIDEO_PAGE_URL_SCOPES) as string[];

/**
 * Returns true if `videoPageUrl` is configured with a valid scope.
 */
export function isVideoPageUrlEnabled(): boolean {
  return SCOPES.includes(config.getConfig('videoPageUrl')?.scope);
}

config.getConfig('videoPageUrl', ({ videoPageUrl }) => {
  if (videoPageUrl != null && !SCOPES.includes(videoPageUrl.scope)) {
    logWarn(`videoPageUrl.scope must be one of ${SCOPES.join(', ')}; videoPageUrl is disabled`, videoPageUrl);
  }
});

export function isVideoOnly(mediaTypes: object | null | undefined): boolean {
  const types = Object.entries(mediaTypes ?? {}).filter(([, def]) => def != null).map(([type]) => type);
  return types.length === 1 && types[0] === 'video';
}

/**
 * Returns true if `videoPageUrl` is configured and its scope rule applies to a request containing
 * ad units with the given media types.
 */
export function shouldReducePageUrl(mediaTypes: Array<object | null | undefined>): boolean {
  const scope = config.getConfig('videoPageUrl')?.scope;
  if (mediaTypes.length === 0) return false;
  switch (scope) {
    case VIDEO_PAGE_URL_SCOPES.ANY_VIDEO_ONLY:
      return mediaTypes.some(isVideoOnly);
    case VIDEO_PAGE_URL_SCOPES.ALL_VIDEO_ONLY:
      return mediaTypes.every(isVideoOnly);
    default:
      return false;
  }
}

/**
 * The origin of `url` with a trailing slash, e.g. 'https://example.com/'; null if it has none.
 */
export function getHomePage(url: string | null | undefined): string | null {
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? null : `${origin}/`;
  } catch (e) {
    return null;
  }
}

export function reduceRefererInfo(refererInfo: RefererInfo): RefererInfo {
  const home = getHomePage(refererInfo.page ?? refererInfo.topmostLocation);
  const toHome = (url: string | null) => url == null ? url : home;
  const stack = refererInfo.stack.map(toHome);
  return {
    ...refererInfo,
    page: home,
    topmostLocation: toHome(refererInfo.topmostLocation),
    location: toHome(refererInfo.location),
    canonicalUrl: toHome(refererInfo.canonicalUrl),
    ref: null,
    frameLocation: toHome(refererInfo.frameLocation),
    pageUrlReduced: true,
    stack,
    legacy: {
      ...refererInfo.legacy,
      stack,
      referer: toHome(refererInfo.legacy?.referer),
      canonicalUrl: toHome(refererInfo.legacy?.canonicalUrl),
    }
  };
}

/**
 * `site.content` fields removed when the page URL is reduced: the content URL, and the fields that name, describe
 * or identify the specific content item.
 */
export const REMOVED_CONTENT_FIELDS = [
  'id', 'url', 'title', 'description', 'keywords', 'kwarray',
  'series', 'season', 'episode', 'artist', 'album', 'isrc'
] as const;

/**
 * Returns a copy of `content.data` without the content identifiers (`cids`, `ext.cids`) of each entry.
 * Entries left without segments are dropped.
 */
function reduceContentData(data: any[]): any[] {
  return data
    .filter(datum => datum != null)
    .map(({ cids, ...datum }) => {
      if (datum.ext != null) {
        const { cids: extCids, ...ext } = datum.ext;
        datum.ext = ext;
      }
      return datum;
    })
    .filter(datum => Array.isArray(datum.segment) && datum.segment.length > 0);
}

/**
 * Returns a copy of `content` without the fields in REMOVED_CONTENT_FIELDS, `ext.description`, and the content
 * identifiers in `data`. Attributes that describe the content generically (such as `len`, `livestream`, `context`,
 * `genre`, `cat`, `language` or `prodq`) are kept.
 */
export function reduceContent(content: any): any {
  const reduced = { ...content };
  REMOVED_CONTENT_FIELDS.forEach(field => delete reduced[field]);
  if (reduced.ext != null) {
    const { description, ...ext } = reduced.ext;
    reduced.ext = ext;
  }
  if (Array.isArray(reduced.data)) {
    reduced.data = reduceContentData(reduced.data);
    if (reduced.data.length === 0) delete reduced.data;
  }
  return reduced;
}

/**
 * Returns true if the page URL was limited for this bidder request (or Prebid Server request), because
 * the publisher's `videoPageUrl` setting applies to it.
 *
 * Modules that add data identifying the page or its content to requests outside of the ORTB fields that core reduces
 * (see `reduceOrtb2`) should check this, for example from an `after` hook on `makeBidRequests`, and leave that
 * data out of the requests for which it returns true.
 */
export function isPageUrlReduced(request: { refererInfo?: Partial<RefererInfo> } | null | undefined): boolean {
  return request?.refererInfo?.pageUrlReduced === true;
}

/**
 * Returns a copy of `ortb2` whose `site` has the home page as `page`, no `ref`, search or keywords, and its
 * `content` reduced by `reduceContent`.
 *
 * Core applies it to the FPD of every reduced bidder request, and to the FPD sent to Prebid Server for a reduced
 * Prebid Server request. Modules that write identifying data of their own into the FPD can add an `after` hook
 * that removes it from the result.
 */
export const reduceOrtb2 = hook('sync', function (ortb2: DeepPartial<ORTBRequest>, fallbackHome?: string | null): DeepPartial<ORTBRequest> {
  if (ortb2?.site == null) return ortb2;
  const { ref, search, keywords, kwarray, content, ...site } = ortb2.site as any;
  if (site.page != null) {
    site.page = getHomePage(site.page) ?? fallbackHome;
    if (site.page == null) delete site.page;
  }
  if (content != null) {
    site.content = reduceContent(content);
  }
  return { ...ortb2, site };
}, 'reducePageUrlOrtb2');
