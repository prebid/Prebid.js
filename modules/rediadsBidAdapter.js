/**
 * RediAds bid adapter.
 *
 * Debug switch for testing on a live page, in the URL hash: #rediads_debug=<options>,
 * comma separated (staging, test, raw, all). See modules/rediadsBidAdapter.md.
 *
 * @typedef {import('./rediadsBidAdapter.d.ts').RediadsBidderParams} RediadsBidderParams
 */
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { registerBidder } from '../src/adapters/bidderFactory.js';
import { bidderSettings } from '../src/bidderSettings.js';
import { deepSetValue, getWinDimensions, logWarn, logError } from '../src/utils.js';
import { getBoundingClientRect } from '../libraries/boundingClientRect/boundingClientRect.js';
import { getConnectionType } from '../libraries/connectionInfo/connectionUtils.js';
import { getViewportOffset, percentInView } from '../libraries/percentInView/percentInView.js';
import { BANNER, NATIVE, VIDEO } from '../src/mediaTypes.js';

const BIDDER_CODE = 'rediads';
const ADAPTER_VERSION = 'pbjs-2.1.0';
const ENDPOINT_URL = 'https://bidding.rediads.com/openrtb2/auction';
const STAGING_ENDPOINT_URL = 'https://stagingbidding.rediads.com/openrtb2/auction';
const USER_SYNC_URL = 'https://cdn.rediads.com/cookie.html';
const DEFAULT_CURRENCY = 'USD';
const DEFAULT_GZIP_ENABLED = false;
const LOG_PREFIX = 'Rediads: ';
const DEBUG_OPTIONS = ['staging', 'test', 'raw'];
const DEBUG_HASH_RE = /rediads_debug=([a-z,]*)/i;
const MAX_TITLE = 300;
const MAX_DESCRIPTION = 500;
// One or more host labels, e.g. 'bidding2' or 'eu.bidding'. Anything else (paths, ports, URLs) is ignored.
const ENDPOINT_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

const MTYPE = { [BANNER]: 1, [VIDEO]: 2, [NATIVE]: 4 };

// Module state (per page).
const refreshCounts = {};
let lastAccountId = '';
let userSyncDone = false;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Debug options from the page URL hash, in a fixed order. Empty when debug is off.
export function getDebugOptions(hash) {
  const h = typeof hash === 'string' ? hash : ((typeof location !== 'undefined' && location.hash) || '');
  const on = {};
  const m = h.match(DEBUG_HASH_RE);
  if (m) {
    m[1].toLowerCase().split(',').forEach((o) => {
      if (o === 'all') DEBUG_OPTIONS.forEach((x) => { on[x] = true; });
      else if (DEBUG_OPTIONS.indexOf(o) !== -1) on[o] = true;
    });
  }
  // Old names, kept so existing bookmarks keep working.
  if (h.indexOf('rediads-staging') !== -1) on.staging = true;
  if (h.indexOf('rediads-test-bids') !== -1) on.test = true;
  return DEBUG_OPTIONS.filter((o) => on[o]);
}

function isValidAccountId(v) {
  return (typeof v === 'string' && v.trim() !== '') || (typeof v === 'number' && isFinite(v));
}

// Publisher opt-in: pbjs.bidderSettings = { rediads: { gzipEnabled: true } }
function isGzipEnabled() {
  const v = bidderSettings.get(BIDDER_CODE, 'gzipEnabled');
  return v === undefined ? DEFAULT_GZIP_ENABLED : v === true || v === 'true';
}

function clip(text, max) {
  if (typeof text !== 'string') return '';
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) : t;
}

function metaContent(selector) {
  try {
    const el = document.querySelector(selector);
    return (el && el.getAttribute('content')) || '';
  } catch (e) {
    return '';
  }
}

function getPageMeta() {
  const meta = {};
  try {
    meta.title = clip(document.title || metaContent('meta[property="og:title"]'), MAX_TITLE);
    meta.description = clip(
      metaContent('meta[name="description"]') || metaContent('meta[property="og:description"]'),
      MAX_DESCRIPTION
    );
  } catch (e) {
    // not in a normal document; send nothing
  }
  return meta;
}

/**
 * Where the slot is at auction time: in-view % and whether its top is inside
 * the first screen (above the fold). Uses the ad unit's div (adUnitCode is the
 * div id in RediWrap). Before the ad renders the div can be 0 px high, so the
 * first requested size is used for the area then.
 */
function getSlotGeometry(adUnitCode, size) {
  try {
    const el = adUnitCode && document.getElementById(adUnitCode);
    if (!el) return null;
    const r = getBoundingClientRect(el);
    const win = getWinDimensions();
    const vw = win.innerWidth || (win.document && win.document.documentElement.clientWidth);
    const vh = win.innerHeight || (win.document && win.document.documentElement.clientHeight);
    if (!r || !vw || !vh) return null;
    let w = r.width;
    let h = r.height;
    if ((!w || !h) && Array.isArray(size)) {
      w = w || size[0];
      h = h || size[1];
    }
    if (!w || !h) return null;
    const inView = Math.round(percentInView(el, { w, h }));
    const scrollY = win.scrollY || (win.document && win.document.documentElement.scrollTop) || 0;
    // r is relative to the ad's own frame; add the frame's offset in the top window.
    const offset = getViewportOffset(el.ownerDocument && el.ownerDocument.defaultView);
    const atf = r.top + offset.y + scrollY < vh;
    return { inView: Math.max(0, Math.min(100, inView)), atf };
  } catch (e) {
    return null;
  }
}

function guessMtype(bid) {
  const adm = typeof bid.adm === 'string' ? bid.adm.trim() : '';
  if (bid.vastXml || bid.vastUrl || /^(<\?xml[^>]*>\s*)?<vast[\s>]/i.test(adm)) return MTYPE[VIDEO];
  if (adm.charAt(0) === '{' && adm.includes('"assets"')) return MTYPE[NATIVE];
  return MTYPE[BANNER];
}

// ---------------------------------------------------------------------------
// ORTB converter
// ---------------------------------------------------------------------------

const converter = ortbConverter({
  context: {
    netRevenue: true,
    ttl: 300,
    currency: DEFAULT_CURRENCY,
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    const params = bidRequest.params || {};
    if (params.slot !== undefined && params.slot !== null && params.slot !== '') {
      imp.tagid = String(params.slot);
    }

    const code = bidRequest.adUnitCode;
    if (code) {
      refreshCounts[code] = (refreshCounts[code] || 0) + 1;
      if (imp.ext?.data?.refresh_count === undefined) {
        deepSetValue(imp, 'ext.data.refresh_count', refreshCounts[code] - 1);
      }
    }

    const size = bidRequest.mediaTypes?.banner?.sizes?.[0] ||
      bidRequest.mediaTypes?.video?.playerSize?.[0];
    const geo = getSlotGeometry(code, size);
    if (geo) {
      deepSetValue(imp, 'ext.data.inview', geo.inView);
      if (imp.banner && imp.banner.pos === undefined) imp.banner.pos = geo.atf ? 1 : 3;
      if (imp.video && imp.video.pos === undefined) imp.video.pos = geo.atf ? 1 : 3;
    }
    return imp;
  },
  request(buildRequest, imps, bidderRequest, context) {
    const request = buildRequest(imps, bidderRequest, context);

    if (context.accountId) deepSetValue(request, 'site.publisher.id', context.accountId);

    // Page meta: only fill gaps, never override what the publisher sent.
    const meta = getPageMeta();
    if (meta.title && !request.site?.content?.title) {
      deepSetValue(request, 'site.content.title', meta.title);
    }
    // Use the canonical URL Prebid resolved (it honours the publisher's pageUrl override).
    const canonical = bidderRequest?.refererInfo?.canonicalUrl;
    if (canonical && /^https?:\/\//i.test(canonical) && !request.site?.content?.url) {
      deepSetValue(request, 'site.content.url', canonical);
    }
    if (meta.description && !request.site?.ext?.data?.description) {
      deepSetValue(request, 'site.ext.data.description', meta.description);
    }

    // Device signals (standard OpenRTB fields), only when missing.
    const conn = getConnectionType();
    if (conn && request.device?.connectiontype === undefined) {
      deepSetValue(request, 'device.connectiontype', conn);
    }
    if (typeof window.devicePixelRatio === 'number' && request.device?.pxratio === undefined) {
      deepSetValue(request, 'device.pxratio', Math.round(window.devicePixelRatio * 100) / 100);
    }
    if (request.device?.js === undefined) deepSetValue(request, 'device.js', 1);

    deepSetValue(request, 'ext.rediads.adapterVersion', ADAPTER_VERSION);
    if (bidderRequest && bidderRequest.pageViewId) {
      deepSetValue(request, 'ext.rediads.pageViewId', bidderRequest.pageViewId);
    }

    if (context.debug && context.debug.length) {
      deepSetValue(request, 'ext.rediads.debug', context.debug.slice());
    }
    if (context.debug && context.debug.indexOf('test') !== -1) {
      request.test = 1;
    }
    return request;
  },
  bidResponse(buildBidResponse, bid, context) {
    const known = bid.mtype === MTYPE[BANNER] || bid.mtype === MTYPE[VIDEO] || bid.mtype === MTYPE[NATIVE];
    if (!known) bid.mtype = guessMtype(bid);
    return buildBidResponse(bid, context);
  },
});

// ---------------------------------------------------------------------------
// Spec
// ---------------------------------------------------------------------------

export const spec = {
  code: BIDDER_CODE,
  supportedMediaTypes: [BANNER, VIDEO, NATIVE],

  isBidRequestValid(bid) {
    const params = (bid && bid.params) || {};
    if (!isValidAccountId(params.account_id)) {
      logError(`${LOG_PREFIX}account_id is missing from params or is not a string / number`);
      return false;
    }
    if (params.slot !== undefined && params.slot !== null &&
      typeof params.slot !== 'string' && typeof params.slot !== 'number') {
      logError(`${LOG_PREFIX}slot must be a string`);
      return false;
    }
    return true;
  },

  buildRequests(bidRequests = [], bidderRequest) {
    if (!bidRequests.length) return [];
    const commonParams = bidRequests[0].params || {};
    const debug = getDebugOptions();
    let url = ENDPOINT_URL;

    if (debug.indexOf('staging') !== -1) {
      url = STAGING_ENDPOINT_URL;
    } else if (commonParams.endpoint) {
      if (ENDPOINT_RE.test(String(commonParams.endpoint))) {
        const u = new URL(ENDPOINT_URL);
        const hostParts = u.hostname.split('.');
        hostParts[0] = String(commonParams.endpoint);
        u.hostname = hostParts.join('.');
        url = u.toString();
      } else {
        logWarn(`${LOG_PREFIX}ignoring invalid endpoint "${commonParams.endpoint}"`);
      }
    }

    lastAccountId = isValidAccountId(commonParams.account_id) ? String(commonParams.account_id).trim() : '';

    let data;
    try {
      data = converter.toORTB({
        bidRequests,
        bidderRequest,
        context: { accountId: lastAccountId, debug },
      });
    } catch (err) {
      logError(`${LOG_PREFIX}could not build the bid request; no request sent :: ${err}`);
      return [];
    }

    if (debug.length) {
      logWarn(`${LOG_PREFIX}debug options on from the page URL: ${debug.join(', ')}`);
    }
    const gzip = isGzipEnabled() && debug.indexOf('raw') === -1;

    return [{
      method: 'POST',
      url,
      data,
      options: { endpointCompression: gzip },
    }];
  },

  interpretResponse(response, request) {
    if (!response || !response.body) return [];
    try {
      return converter.fromORTB({ response: response.body, request: request.data }).bids;
    } catch (err) {
      logError(`${LOG_PREFIX}encountered an error while processing bid responses :: ${err}`);
      return [];
    }
  },

  getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent) {
    if (userSyncDone || !syncOptions || !syncOptions.iframeEnabled || !lastAccountId) return [];
    const q = [`account_id=${encodeURIComponent(lastAccountId)}`];
    if (gdprConsent) {
      if (typeof gdprConsent.gdprApplies === 'boolean') q.push(`gdpr=${gdprConsent.gdprApplies ? 1 : 0}`);
      if (gdprConsent.consentString) q.push(`gdpr_consent=${encodeURIComponent(gdprConsent.consentString)}`);
    }
    if (uspConsent) q.push(`us_privacy=${encodeURIComponent(uspConsent)}`);
    if (gppConsent && gppConsent.gppString) {
      q.push(`gpp=${encodeURIComponent(gppConsent.gppString)}`);
      if (Array.isArray(gppConsent.applicableSections)) {
        q.push(`gpp_sid=${encodeURIComponent(gppConsent.applicableSections.join(','))}`);
      }
    }
    userSyncDone = true;
    return [{ type: 'iframe', url: `${USER_SYNC_URL}?${q.join('&')}` }];
  },
};

// Resets per-page state (refresh counts, user sync); used by the unit tests.
export function resetRediadsState() {
  Object.keys(refreshCounts).forEach((k) => delete refreshCounts[k]);
  lastAccountId = '';
  userSyncDone = false;
}

registerBidder(spec);
