import {
  BID_PATH, BID_TTL_SECONDS, DEMO_BID_ENDPOINT, DEMO_ORIGIN, DEMO_PLACEMENT_ID, MAX_TIMEOUT_MS, REVIEW_PLACEMENT_ID, httpUrl, sameSize, validId
} from './contract.js';
import { selectPlacements } from './placement.js';
import { privacySignals, supplyChain } from './signals.js';

const NO_BID_HEADER = 'X-Nexus-No-Bid';
const BID_ID_HEADER = 'X-Nexus-Bid-Id';
const PLACEMENT_ID_HEADER = 'X-Nexus-Placement-Id';
const NO_BID_REASONS = new Set([
  'timeout', 'price_floor', 'invalid_placement', 'dsp_no_bid', 'no_eligible_demand',
  'upstream_no_bid', 'upstream_error', 'auction_terminated', 'privacy', 'supply_chain', 'test_mode', 'invalid_request'
]);

function eligibleAuction(ortb = {}) {
  // The gateway currently reconstructs an open, USD, first-price web auction.
  const restrictions = [ortb.badv, ortb.bcat, ortb.bapp, ortb.wseat, ortb.bseat, ortb.wlang, ortb.wlangb];
  return !ortb.app && !ortb.dooh && !restrictions.some(list => list?.length) &&
    (ortb.at == null || ortb.at === 1) && (ortb.cur == null || (Array.isArray(ortb.cur) && ortb.cur.includes('USD'))) &&
    (ortb.test == null || ortb.test === 0 || ortb.test === 1);
}

function eligibleSlot(bid) {
  const imp = bid?.ortb2Imp;
  const banner = bid?.mediaTypes?.banner;
  return !!(bid && selectPlacements(bid).length) &&
    !imp?.instl && !imp?.rwdd && !imp?.ext?.prebid?.is_rewarded_inventory &&
    !imp?.pmp?.private_auction && !imp?.pmp?.deals?.length &&
    ![banner?.battr, banner?.btype, banner?.mimes, imp?.banner?.battr, imp?.banner?.btype, imp?.banner?.mimes].some(list => list?.length);
}

function floorUsd(bid, size) {
  if (typeof bid.getFloor === 'function') {
    let quote;
    try {
      quote = bid.getFloor({ currency: 'USD', mediaType: 'banner', size });
    } catch {
      return null;
    }
    if (quote?.currency === 'USD' && Number.isFinite(quote.floor) && quote.floor >= 0) return quote.floor;
    if (quote?.floor != null) return null;
  }
  const { bidfloor = 0, bidfloorcur = 'USD' } = bid.ortb2Imp || {};
  return bidfloorcur === 'USD' && Number.isFinite(bidfloor) && bidfloor >= 0 ? bidfloor : null;
}

function reservePlacement(bid, alternates) {
  for (const { placementId, size } of alternates) {
    if (placementId === DEMO_PLACEMENT_ID) continue;
    const floor = floorUsd(bid, size);
    if (floor !== null) return { placementId, size, floor };
  }
}

function responsePlacement(nexus, placementId) {
  if (placementId === undefined || placementId === nexus.placementId) return nexus;
  if (placementId === nexus.fallback?.placementId) return { ...nexus.fallback, id: nexus.id };
}

function usableBid(bid, request) {
  return bid?.impid === request.id && sameSize(request.size, [bid.w, bid.h]) &&
    Number.isFinite(bid.price) && bid.price > 0 && bid.price >= request.floor && !bid.nurl &&
    typeof bid.crid === 'string' && !!bid.crid.trim() && typeof bid.adm === 'string' && !!bid.adm.trim() &&
    !/^\s*<(?:\?xml\b|VAST\b)/i.test(bid.adm) &&
    (bid.exp === undefined || (Number.isSafeInteger(bid.exp) && bid.exp > 0));
}

function platformEndpoint(value, origins) {
  const url = typeof value === 'string' ? httpUrl(value) : null;
  if (url?.protocol !== 'https:' || url.pathname !== BID_PATH || url.origin === DEMO_ORIGIN ||
      url.href !== url.origin + BID_PATH) return null;
  const xidLabel = /^[1-9]\d{0,14}\./.exec(url.hostname)?.[0];
  const base = xidLabel && 'https://' + url.host.slice(xidLabel.length);
  return origins === null || origins.includes(url.origin) || (base && origins.includes(base)) ? url.href : null;
}

export function nexusSpec(endpoint, {
  getOrigin, coppa, gpc, getGvlId, demoEndpoint, bidderOrigins = [], diagnose = () => {}, requestDiagnostics
} = {}) {
  return {
    code: 'nexus',
    supportedMediaTypes: ['banner'],
    isBidRequestValid: eligibleSlot,
    buildRequests(bids, request) {
      if (!request || !eligibleAuction(request.ortb2)) return [];
      const origin = httpUrl(getOrigin?.(request.refererInfo))?.origin;
      if (!origin) {
        diagnose('invalid_origin');
        return [];
      }
      const privacy = privacySignals(request, { coppa: coppa?.(), gpc: gpc?.(), gvlId: getGvlId?.() });
      if (!privacy) {
        diagnose('privacy');
        return [];
      }
      const schain = supplyChain(request.ortb2);
      if (schain === null) {
        diagnose('supply_chain');
        return [];
      }
      const elapsed = Math.max(0, Date.now() - request.auctionStart);
      const timeout = Math.min(MAX_TIMEOUT_MS, Math.floor(request.timeout - elapsed - 50));
      if (!Number.isInteger(timeout)) return [];
      if (timeout <= 0) {
        diagnose('timeout');
        return [];
      }
      const testing = request.ortb2?.test === 1;
      return bids.flatMap(bid => {
        if (!eligibleSlot(bid) || !validId(bid.bidId)) return [];
        const [primary, ...alternates] = selectPlacements(bid);
        const { placementId, size } = primary;
        const demoPlacement = placementId === DEMO_PLACEMENT_ID;
        if (demoPlacement && (!testing || origin !== DEMO_ORIGIN || demoEndpoint !== DEMO_BID_ENDPOINT)) return [];
        if (demoPlacement && (schain || privacy.gdpr !== 0 || privacy.gpp)) return [];
        const configured = bid.params?.endpoint;
        const target = demoPlacement ? demoEndpoint
          : configured === undefined ? endpoint : platformEndpoint(configured, bidderOrigins);
        if (!target) return [];
        const floor = floorUsd(bid, size);
        if (floor === null) return [];
        const fallback = !testing && !demoPlacement ? reservePlacement(bid, alternates) : undefined;
        const data = {
          id: bid.bidId,
          placementId,
          size,
          floor,
          timeout,
          origin,
          ...privacy,
          ...(testing ? { test: 1 } : {}),
          ...(schain ? { schain } : {}),
          ...(fallback ? { fallback } : {})
        };
        requestDiagnostics?.track(bid.bidId, placementId);
        return [{
          method: 'POST',
          url: testing ? target + '?test=1' : target,
          data: JSON.stringify(data),
          options: { contentType: 'text/plain', withCredentials: false },
          nexus: {
            id: data.id,
            endpoint: target,
            placementId,
            size,
            floor,
            timeout,
            origin,
            gdpr: privacy.gdpr,
            ...(testing ? { test: 1 } : {}),
            ...(fallback ? { fallback } : {})
          }
        }];
      });
    },
    onBidderError({ error, bidderRequest }) {
      const bids = bidderRequest?.bids || [];
      const id = error?.getResponseHeader?.(BID_ID_HEADER);
      const bid = id ? bids.find(item => item.bidId === id) : bids.length === 1 ? bids[0] : undefined;
      if (bid) requestDiagnostics?.finish(bid.bidId, error?.timedOut === true);
      else requestDiagnostics?.markUnattributedError(bids);
      const reason = error?.getResponseHeader?.(NO_BID_HEADER);
      const knownReason = NO_BID_REASONS.has(reason);
      if (!knownReason && (error?.timedOut || typeof error?.status !== 'number')) return;
      const placement = bid && selectPlacements(bid)[0];
      diagnose(knownReason ? reason : 'requestError', bid?.bidId, placement?.placementId);
    },
    interpretResponse({ body, headers } = {}, { nexus } = {}) {
      if (!nexus) return [];
      requestDiagnostics?.finish(nexus.id);
      const reason = headers?.get?.(NO_BID_HEADER);
      if (NO_BID_REASONS.has(reason)) {
        const reported = headers?.get?.(PLACEMENT_ID_HEADER);
        const placement = responsePlacement(nexus, reported ?? undefined);
        diagnose(reason, nexus.id, placement?.placementId);
      }
      if (!body || body.id !== nexus.id || body.cur !== 'USD' || !Array.isArray(body.seatbid)) return [];
      const response = body.ext?.nexus;
      const expectsTest = nexus.test === 1 || nexus.placementId === REVIEW_PLACEMENT_ID;
      if (expectsTest ? response?.test !== 1 : response?.test !== undefined && response.test !== 0) return [];
      const placement = responsePlacement(nexus, response?.placementId);
      if (!placement) return [];
      let winner;
      for (const seat of body.seatbid) {
        if (!Array.isArray(seat?.bid)) continue;
        for (const bid of seat.bid) {
          if (usableBid(bid, placement) && (!winner || bid.price > winner.price)) winner = bid;
        }
      }
      if (!winner) return [];
      const domains = Array.isArray(winner.adomain) ? winner.adomain.filter(v => typeof v === 'string' && v.trim()) : [];
      const token = response?.renderToken;
      const meta = { advertiserDomains: domains };
      requestDiagnostics?.rememberPlacement(meta, placement.placementId);
      let ad = winner.adm.replace(/\$\{AUCTION_PRICE\}/g, String(winner.price));
      if (!expectsTest && typeof token === 'string' && /^[A-Za-z0-9_-]{24}$/.test(token)) {
        const pixel = new URL('/prebid/render', nexus.endpoint);
        pixel.searchParams.set('token', token);
        ad += '<img src="' + pixel.href + '" width="1" height="1" alt="" crossorigin="anonymous" referrerpolicy="no-referrer" style="display:none">';
      }
      return [{
        requestId: nexus.id,
        cpm: winner.price,
        currency: 'USD',
        netRevenue: true,
        width: winner.w,
        height: winner.h,
        creativeId: winner.crid,
        ttl: Math.min(winner.exp ?? BID_TTL_SECONDS, BID_TTL_SECONDS),
        mediaType: 'banner',
        ad,
        meta
      }];
    }
  };
}
