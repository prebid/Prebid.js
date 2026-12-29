import { deepAccess } from '../utils.js';
import { config } from '../config.js';
import { isActivityAllowed, registerActivityControl } from './rules.js';
import {
  type Activity,
  ACTIVITY_TRANSMIT_EIDS,
  ACTIVITY_TRANSMIT_PAGE_DETAIL,
  ACTIVITY_TRANSMIT_PRECISE_GEO,
  ACTIVITY_TRANSMIT_TID,
  ACTIVITY_TRANSMIT_UFPD
} from './activities.js';
import { scrubIPv4, scrubIPv6 } from '../utils/ipUtils.js';
import { ACTIVITY_PARAM_COMPONENT } from './params.js';

export const ORTB_UFPD_PATHS = [
  'data',
  'ext.data',
  'yob',
  'gender',
  'keywords',
  'kwarray',
  'id',
  'buyeruid',
  'customdata'
].map(f => `user.${f}`).concat('device.ifa');
export const ORTB_EIDS_PATHS = ['user.eids', 'user.ext.eids'];
export const ORTB_GEO_PATHS = ['user.geo.lat', 'user.geo.lon', 'device.geo.lat', 'device.geo.lon'];
export const ORTB_IPV4_PATHS = ['device.ip'];
export const ORTB_IPV6_PATHS = ['device.ipv6'];
/**
 * `site.content` fields that name, describe or identify the specific content item. Attributes that describe the
 * content generically (such as `len`, `livestream`, `context`, `genre`, `cat`, `language` or `prodq`) are kept.
 */
export const ORTB_CONTENT_ID_FIELDS = [
  'id', 'url', 'title', 'description', 'keywords', 'kwarray',
  'series', 'season', 'episode', 'artist', 'album', 'isrc'
];
/**
 * ORTB paths removed when `transmitPageDetail` is denied (`site.page` is replaced with the site's home page,
 * and `site.content.data` loses its content ids).
 */
export const ORTB_PAGE_DETAIL_PATHS = ['site.ref', 'site.search', 'site.keywords', 'site.kwarray', 'site.content.ext.description']
  .concat(ORTB_CONTENT_ID_FIELDS.map(f => `site.content.${f}`));
/**
 * `refererInfo` URLs replaced with the site's home page when `transmitPageDetail` is denied.
 */
export const REFERER_INFO_URL_PATHS = ['page', 'topmostLocation', 'location', 'canonicalUrl', 'frameLocation', 'legacy.referer', 'legacy.canonicalUrl'];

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

/**
 * Returns a copy of `content.data` without the content ids (`cids`, `ext.cids`) of each entry; entries left
 * without segments are dropped. Returns undefined (remove) if none are left.
 */
function redactContentData(data) {
  if (!Array.isArray(data)) return undefined;
  const redacted = data
    .filter(datum => datum != null)
    .map(({ cids, ...datum }) => {
      if (datum.ext != null) {
        const { cids: extCids, ...ext } = datum.ext;
        datum.ext = ext;
      }
      return datum;
    })
    .filter(datum => Array.isArray(datum.segment) && datum.segment.length > 0);
  return redacted.length > 0 ? redacted : undefined;
}

/**
 * @typedef TransformationRuleDef
 * @property {name}
 * @property {Array[string]} paths dot-separated list of paths that this rule applies to.
 * @property {function(*): boolean} applies a predicate that should return true if this rule applies
 * (and the transformation defined herein should be applied). The arguments are those passed to the transformation function.
 * @property {name} a name for the rule; used to debounce calls to `applies` (and avoid excessive logging):
 * if a rule with the same name was already found to apply (or not), this one will (or won't) as well.
 */

/**
 * @typedef RedactRuleDef A rule that removes, or replaces, values from an object (modifications are done in-place).
 * @augments TransformationRuleDef
 * @property {function(*): *} get? substitution functions for values that should be redacted;
 *  takes in the original (unredacted) value as an input, and returns a substitute to use in the redacted
 *  version. If it returns undefined, or this option is omitted, protected paths will be removed
 *  from the redacted object.
 */

/**
 * @param {RedactRuleDef} ruleDef
 * @return {TransformationRule}
 */
export function redactRule(ruleDef) {
  return Object.assign({
    get() {},
    run(root, path, object, property, applies) {
      const val = object && object[property];
      if (isData(val) && applies()) {
        const repl = this.get(val);
        if (repl === undefined) {
          delete object[property];
        } else {
          object[property] = repl;
        }
      }
    }
  }, ruleDef);
}

/**
 * @typedef TransformationRule
 * @augments TransformationRuleDef
 * @property {function} run rule logic - see `redactRule` for an example.
 */

/**
 * @typedef {Function} TransformationFunction
 * @param object object to transform
 * @param ...args arguments to pass down to rule's `apply` methods.
 */

/**
 * Return a transformation function that will apply the given rules to an object.
 *
 * @param {Array[TransformationRule]} rules
 * @return {TransformationFunction}
 */
export function objectTransformer(rules) {
  rules.forEach(rule => {
    rule.paths = rule.paths.map((path) => {
      const parts = path.split('.');
      const tail = parts.pop();
      return [parts.length > 0 ? parts.join('.') : null, tail];
    });
  });
  return function applyTransform(session, obj, ...args) {
    const result = [];
    const applies = sessionedApplies(session, ...args);
    rules.forEach(rule => {
      if (session[rule.name] === false) return;
      for (const [head, tail] of rule.paths) {
        const parent = head == null ? obj : deepAccess(obj, head);
        result.push(rule.run(obj, head, parent, tail, applies.bind(null, rule)));
        if (session[rule.name] === false) return;
      }
    });
    return result.filter(el => el != null);
  };
}

export function sessionedApplies(session, ...args) {
  return function applies(rule) {
    if (!session.hasOwnProperty(rule.name)) {
      session[rule.name] = !!rule.applies(...args);
    }
    return session[rule.name];
  };
}

export function isData(val) {
  return val != null && (typeof val !== 'object' || Object.keys(val).length > 0);
}

export function appliesWhenActivityDenied(activity, isAllowed = isActivityAllowed) {
  return function applies(params) {
    return !isAllowed(activity, params);
  };
}

function bidRequestTransmitRules(isAllowed = isActivityAllowed) {
  return [
    {
      name: ACTIVITY_TRANSMIT_EIDS,
      paths: ['userId', 'userIdAsEids'],
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_EIDS, isAllowed),
    },
    {
      name: ACTIVITY_TRANSMIT_TID,
      paths: ['ortb2Imp.ext.tid', 'ortb2Imp.ext.tidSource'],
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_TID, isAllowed)
    }
  ].map(redactRule);
}

export function ortb2TransmitRules(isAllowed = isActivityAllowed) {
  return [
    {
      name: ACTIVITY_TRANSMIT_UFPD,
      paths: ORTB_UFPD_PATHS,
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_UFPD, isAllowed),
    },
    {
      name: ACTIVITY_TRANSMIT_EIDS,
      paths: ORTB_EIDS_PATHS,
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_EIDS, isAllowed),
    },
    {
      name: ACTIVITY_TRANSMIT_PRECISE_GEO,
      paths: ORTB_GEO_PATHS,
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PRECISE_GEO, isAllowed),
      get(val) {
        return Math.round((val + Number.EPSILON) * 100) / 100;
      }
    },
    {
      name: ACTIVITY_TRANSMIT_PRECISE_GEO,
      paths: ORTB_IPV4_PATHS,
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PRECISE_GEO, isAllowed),
      get(val) {
        return scrubIPv4(val) ?? undefined;
      }
    },
    {
      name: ACTIVITY_TRANSMIT_PRECISE_GEO,
      paths: ORTB_IPV6_PATHS,
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PRECISE_GEO, isAllowed),
      get(val) {
        return scrubIPv6(val) ?? undefined;
      }
    },
    {
      name: ACTIVITY_TRANSMIT_TID,
      paths: ['source.tid', 'source.ext.tidSource'],
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_TID, isAllowed),
    },
    {
      name: ACTIVITY_TRANSMIT_PAGE_DETAIL,
      paths: ['site.page'],
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PAGE_DETAIL, isAllowed),
      get(val) {
        return getHomePage(val) ?? undefined;
      }
    },
    {
      name: ACTIVITY_TRANSMIT_PAGE_DETAIL,
      paths: ORTB_PAGE_DETAIL_PATHS,
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PAGE_DETAIL, isAllowed),
    }
  ].map(redactRule);
}

/**
 * ORTB rules that the redactor applies to the copies it sends, but that are left out of read guards
 * (`ortb2Guard`): their `get` returns a new object, so writes into it would not reach the guarded data.
 */
export function ortb2CopyTransmitRules(isAllowed = isActivityAllowed) {
  return [
    {
      name: ACTIVITY_TRANSMIT_PAGE_DETAIL,
      paths: ['site.content.data'],
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PAGE_DETAIL, isAllowed),
      get: redactContentData
    }
  ].map(redactRule);
}

export function refererInfoTransmitRules(isAllowed = isActivityAllowed) {
  const toHome = (url) => getHomePage(url) ?? null;
  return [
    {
      name: ACTIVITY_TRANSMIT_PAGE_DETAIL,
      paths: REFERER_INFO_URL_PATHS,
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PAGE_DETAIL, isAllowed),
      get: toHome
    },
    {
      name: ACTIVITY_TRANSMIT_PAGE_DETAIL,
      paths: ['stack', 'legacy.stack'],
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PAGE_DETAIL, isAllowed),
      get(stack) {
        return Array.isArray(stack) ? stack.map(url => url == null ? url : toHome(url)) : undefined;
      }
    },
    {
      name: ACTIVITY_TRANSMIT_PAGE_DETAIL,
      paths: ['ref'],
      applies: appliesWhenActivityDenied(ACTIVITY_TRANSMIT_PAGE_DETAIL, isAllowed),
      get: () => null
    }
  ].map(redactRule);
}

type RedactedPaths = { [A in Activity]?: string[] };
const extraPaths: { ortb2: RedactedPaths; bidRequest: RedactedPaths } = { ortb2: {}, bidRequest: {} };
let extraPathsVersion = 0;

/**
 * Adds paths that are removed from ORTB objects (`ortb2`, such as the FPD) and/or from bid requests (`bidRequest`,
 * such as `ortb2Imp` or `rtd`) when `activity` is denied, in requests to bidders and to Prebid Server alike.
 * `ortb2` paths are also hidden from what RTD modules can read of the FPD.
 *
 * For modules that add data of their own to requests, outside the paths core already redacts for that activity.
 */
export function addRedactedPaths(activity: Activity, { ortb2 = [], bidRequest = [] }: { ortb2?: string[]; bidRequest?: string[] }) {
  Object.entries({ ortb2, bidRequest }).forEach(([kind, paths]) => {
    if (paths.length > 0) {
      extraPaths[kind][activity] = (extraPaths[kind][activity] ?? []).concat(paths);
    }
  });
  extraPathsVersion++;
}

export function redactedPathsVersion() {
  return extraPathsVersion;
}

/**
 * Redaction rules for the paths added with `addRedactedPaths`.
 */
export function redactedPathRules(kind: keyof typeof extraPaths, isAllowed = isActivityAllowed) {
  return Object.entries(extraPaths[kind]).map(([activity, activityPaths]) => redactRule({
    name: activity,
    paths: [...activityPaths],
    applies: appliesWhenActivityDenied(activity, isAllowed),
  }));
}

export function redactorFactory(isAllowed = isActivityAllowed) {
  let version, redactOrtb2, redactBidRequest;
  const redactRefererInfo = objectTransformer(refererInfoTransmitRules(isAllowed));
  function transformers() {
    if (version !== extraPathsVersion) {
      version = extraPathsVersion;
      redactOrtb2 = objectTransformer(ortb2TransmitRules(isAllowed).concat(ortb2CopyTransmitRules(isAllowed), redactedPathRules('ortb2', isAllowed)));
      redactBidRequest = objectTransformer(bidRequestTransmitRules(isAllowed).concat(redactedPathRules('bidRequest', isAllowed)));
    }
  }
  return function redactor(params) {
    const session = {};
    transformers();
    return {
      ortb2(obj) { redactOrtb2(session, obj, params); return obj; },
      bidRequest(obj) { redactBidRequest(session, obj, params); return obj; },
      refererInfo(obj) { redactRefererInfo(session, obj, params); return obj; }
    };
  };
}

/**
 * Returns an object that can redact other privacy-sensitive objects according
 * to activity rules.
 *
 * @param {{}} params activity parameters to use for activity checks
 * @return {{ortb2: function({}): {}, bidRequest: function({}): {}, refererInfo: function({}): {}}} methods
 *  that can redact disallowed data from ORTB2, bid request and/or `refererInfo` objects (in place).
 */
export const redactor = redactorFactory();

declare module '../config' {
  interface Config {
    /**
     * Prebid generates unique IDs for both auctions and ad units within auctions; these can be used by DSPs
     * to correlate requests from different sources, which is useful for many applications but also a potential
     * privacy concern. Since version 8 they are disabled by default, and can be re-enabled with this flag.
     */
    enableTIDs?: boolean;
    /**
     * When enabled alongside enableTIDs, bidders receive a consistent source.tid for an auction rather than
     * bidder-specific values.
     */
    consistentTIDs?: boolean;
  }
}
// by default, TIDs are off since version 8
registerActivityControl(ACTIVITY_TRANSMIT_TID, 'enableTIDs config', () => {
  if (!config.getConfig('enableTIDs')) {
    return { allow: false, reason: 'TIDs are disabled' };
  }
});

export interface PageDetailConfig {
  /**
   * If true, deny the `transmitPageDetail` activity to every component: requests to bidders and to Prebid Server
   * get the site's home page instead of the page URL, and no referrer, keywords or content identifiers
   * (such as the content's title, URL or id). Defaults to false.
   */
  reduce?: boolean;
  /**
   * Whether `pageDetail` denies the `transmitPageDetail` activity to the GAM video module (component
   * `prebid.gamAdServerVideo`), which then uses the site's home page for the default `url` and `description_url`
   * parameters of the GAM video tag and in place of the IMA `__page-url__` macro in any parameter.
   * Defaults to the value of `reduce`: set to false to keep the GAM video tag
   * unreduced when `reduce` is true, or to true to reduce only the GAM video tag.
   */
  gamVideo?: boolean;
}

declare module '../config' {
  interface Config {
    /**
     * Limit the page URL sent with bid requests to the site's home page, and remove the fields that identify or
     * describe the page and its content. Equivalent to an `allowActivities` rule that denies `transmitPageDetail`
     * to every component (with default priority, so `allowActivities` rules can override it); `gamVideo` sets the
     * rule for the GAM video module.
     */
    pageDetail?: PageDetailConfig;
  }
}

const GAM_VIDEO_COMPONENT = 'prebid.gamAdServerVideo';

registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'pageDetail config', (params) => {
  const { reduce, gamVideo } = config.getConfig('pageDetail') ?? {};
  if (params[ACTIVITY_PARAM_COMPONENT] === GAM_VIDEO_COMPONENT && typeof gamVideo === 'boolean') {
    return gamVideo ? { allow: false, reason: 'pageDetail.gamVideo is true' } : null;
  }
  if (reduce === true) {
    return { allow: false, reason: 'pageDetail.reduce is true' };
  }
});
