import { config } from './config.js';
import { logWarn } from './utils.js';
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
  /**
   * If true, the GAM video ad server module uses the home page for the `url` and `description_url`
   * parameters of video-only ad units. Defaults to false.
   */
  gamVideo?: boolean;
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

export function useGamVideoHomePage(mediaTypes: object | null | undefined): boolean {
  const { scope, gamVideo } = config.getConfig('videoPageUrl') ?? {} as Partial<VideoPageUrlConfig>;
  return gamVideo === true && SCOPES.includes(scope) && isVideoOnly(mediaTypes);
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
    frameRef: null,
    frameBaseUrl: toHome(refererInfo.frameBaseUrl),
    topmostFrameRef: null,
    ampContextLocation: toHome(refererInfo.ampContextLocation),
    frameTitle: null,
    topTitle: null,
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
 * or identify the specific content item (as written, for example, by the Video Module's player providers or by
 * RTD modules).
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
 * Returns a copy of a bid's `rtd` without `jwplayer.targeting`, which the jwplayer RTD module adds to bids
 * (deprecated, read by some adapters) and which carries the content id. Its segments are still in `site.content.data`.
 */
export function reduceBidRtd(rtd: Record<string, any>): Record<string, any> {
  if (rtd?.jwplayer?.targeting == null) return rtd;
  const { targeting, ...jwplayer } = rtd.jwplayer;
  return { ...rtd, jwplayer };
}

/**
 * Returns a copy of `ext` without `data.jwTargeting.mediaID`, the video id publishers give the jwplayer RTD module
 * in `site.ext` or `ortb2Imp.ext`. The player ids are kept.
 */
function reduceJwTargeting(ext: any): any {
  if (ext?.data?.jwTargeting?.mediaID == null) return ext;
  const { mediaID, ...jwTargeting } = ext.data.jwTargeting;
  return { ...ext, data: { ...ext.data, jwTargeting } };
}

/**
 * Returns a copy of an ad unit's or bid's `ortb2Imp` without the video id given to the jwplayer RTD module.
 */
export function reduceOrtb2Imp<T>(ortb2Imp: T): T {
  const ext = (ortb2Imp as any)?.ext;
  const reduced = reduceJwTargeting(ext);
  return reduced === ext ? ortb2Imp : { ...ortb2Imp, ext: reduced };
}

/**
 * Returns a copy of `ortb2` whose `site` has the home page as `page`, no `ref`, search or keywords, its `content`
 * reduced by `reduceContent`, and no jwplayer RTD `mediaID` in `site.ext.data.jwTargeting`.
 */
export function reduceOrtb2<T extends DeepPartial<ORTBRequest>>(ortb2: T, fallbackHome?: string | null): T {
  if (ortb2?.site == null) return ortb2;
  const { ref, search, keywords, kwarray, content, ...site } = ortb2.site as any;
  if (site.page != null) {
    site.page = getHomePage(site.page) ?? fallbackHome;
    if (site.page == null) delete site.page;
  }
  if (content != null) {
    site.content = reduceContent(content);
  }
  if (site.ext != null) {
    site.ext = reduceJwTargeting(site.ext);
  }
  return { ...ortb2, site };
}
