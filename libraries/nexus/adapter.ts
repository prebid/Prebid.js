import type { BidRequest, ClientBidderRequest } from '../../src/adapterManager.js';
import type { AdapterRequest, BidderSpec } from '../../src/adapters/bidderFactory.js';
import type { BannerBidResponse, BaseBid, BidMeta } from '../../src/bidfactory.js';
import type { Size } from '../../src/types/common.d.ts';
import type { ORTBBid, ORTBResponse } from '../../src/types/ortb/response.d.ts';
import {
  type NexusPlacement,
  BID_PATH, BID_TTL_SECONDS, DEMO_BID_ENDPOINT, DEMO_MAX_TIMEOUT_MS, DEMO_ORIGIN, DEMO_PLACEMENT_ID, DEMO_SIZE,
  REVIEW_PLACEMENT_ID, httpOrigin, sameSize, validId
} from './contract.js';
import { bannerFormats, matchesPixels, selectPlacements } from './placement.js';
import { type Privacy, privacySignals, supplyChain } from './signals.js';

type Auction = ClientBidderRequest<'nexus'>;
type Slot = BidRequest<'nexus'>;
type NexusBid = BannerBidResponse & Pick<BaseBid, 'width' | 'height'>;
type Creative = ORTBBid & Required<Pick<ORTBBid, 'w' | 'h' | 'adm' | 'crid'>>;
type PricedPlacement = NexusPlacement & { floor: number };

interface RequestContext extends PricedPlacement {
  id: string;
  timeout: number;
  origin: string;
  gdpr: 0 | 1;
  test?: 1;
  fallback?: PricedPlacement;
}

interface NexusRequest extends AdapterRequest {
  method: 'POST';
  data: RequestContext & Privacy & { schain?: NonNullable<ReturnType<typeof supplyChain>> };
  nexus: RequestContext;
}

type NexusResponse = Partial<ORTBResponse> & {
  ext?: { nexus?: { test?: 0 | 1; placementId?: string } };
};

export interface NexusOptions {
  getOrigin?: (info: Auction['refererInfo']) => string | undefined;
  coppa?: () => boolean;
  getGvlId?: () => number | undefined;
  demoEndpoint?: string;
  bidderOrigins?: readonly string[] | null;
  diagnose?: (reason: string, bidId?: string, placementId?: string) => void;
  requestDiagnostics?: {
    track(bidId: string, placementId: string): void;
    finish(bidId: string, timedOut?: boolean): void;
    markUnattributedError(bids: Slot[]): void;
    rememberPlacement(meta: BidMeta, placementId: string): void;
  };
}

const NO_BID_HEADER = 'X-Nexus-No-Bid';
const BID_ID_HEADER = 'X-Nexus-Bid-Id';
const PLACEMENT_ID_HEADER = 'X-Nexus-Placement-Id';
const NO_BID_REASONS = [
  'timeout', 'price_floor', 'invalid_placement', 'dsp_no_bid', 'no_eligible_demand',
  'upstream_no_bid', 'upstream_error', 'auction_terminated', 'privacy', 'supply_chain', 'test_mode', 'invalid_request'
];

function knownReason(reason: string | null | undefined): reason is string {
  return typeof reason === 'string' && NO_BID_REASONS.indexOf(reason) !== -1;
}

function eligibleAuction(ortb: Auction['ortb2'] = {}) {
  // The gateway currently reconstructs an open, USD, first-price web auction.
  const restrictions = [ortb.badv, ortb.acat, ortb.bcat, ortb.bapp, ortb.wseat, ortb.bseat, ortb.wlang, ortb.wlangb];
  return !ortb.app && !ortb.dooh && !restrictions.some(list => list?.length) &&
    (ortb.at == null || ortb.at === 1) && (ortb.cur == null || (Array.isArray(ortb.cur) && ortb.cur.indexOf('USD') !== -1)) &&
    (ortb.test == null || ortb.test === 0 || ortb.test === 1);
}

function eligibleSlot(bid: Slot): boolean {
  const imp = bid?.ortb2Imp;
  const banner = bid?.mediaTypes?.banner;
  const prebid = imp?.ext?.prebid;
  if (prebid && typeof prebid === 'object' && 'is_rewarded_inventory' in prebid && prebid.is_rewarded_inventory) return false;
  return !!bid && !imp?.instl && !imp?.rwdd &&
    !imp?.pmp?.private_auction && !imp?.pmp?.deals?.length &&
    ![banner?.battr, banner?.btype, banner?.mimes, imp?.banner?.battr, imp?.banner?.btype, imp?.banner?.mimes].some(list => list?.length);
}

interface FloorMinimum {
  floorMin?: unknown;
  floorMinCur?: unknown;
}

// A malformed rule must invalidate the affected size, even if another rule quotes zero.
function usd(amount: unknown = 0, currency: unknown = 'USD'): number {
  return currency === 'USD' && typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 ? amount : NaN;
}

function sharedFloor(bid: Slot): number {
  const imp = bid.ortb2Imp;
  const banner = imp?.banner?.ext;
  const prebid = imp?.ext?.prebid as (FloorMinimum & { floors?: FloorMinimum }) | undefined;
  return Math.max(
    usd(imp?.bidfloor, imp?.bidfloorcur),
    usd(banner?.bidfloor, banner?.bidfloorcur),
    usd(prebid?.floorMin, prebid?.floorMinCur),
    usd(prebid?.floors?.floorMin, prebid?.floors?.floorMinCur ?? prebid?.floorMinCur)
  );
}

function sizeFloor(bid: Slot, size: Size, minimum: number): number {
  let floor = minimum;
  for (const format of bannerFormats(bid) ?? []) {
    if (matchesPixels(format, size)) {
      floor = Math.max(floor, usd(format.ext?.bidfloor, format.ext?.bidfloorcur));
    }
  }
  if (!Number.isFinite(floor) || typeof bid.getFloor !== 'function') return floor;
  try {
    const quote = bid.getFloor({ currency: 'USD', mediaType: 'banner', size });
    if (quote?.floor == null) return floor;
    return quote.currency === 'USD' ? Math.max(floor, usd(quote.floor)) : NaN;
  } catch {
    return NaN;
  }
}

function testPlacement(id: string): boolean {
  return id === DEMO_PLACEMENT_ID || id === REVIEW_PLACEMENT_ID;
}

function pricedPlacements(bid: Slot, placements: NexusPlacement[], testing: boolean): PricedPlacement[] {
  const priced: PricedPlacement[] = [];
  const minimum = sharedFloor(bid);
  if (!Number.isFinite(minimum)) return priced;
  for (let i = 0; i < placements.length; i++) {
    const { placementId, size } = placements[i];
    if (i > 0 && testPlacement(placementId)) continue;
    const floor = sizeFloor(bid, size, minimum);
    if (Number.isFinite(floor)) priced[priced.length] = { placementId, size, floor };
    if (testing || priced.length === 2) break;
  }
  return priced;
}

function errorPlacementId(bid: Slot, reported?: string | null): string | undefined {
  const placements = selectPlacements(bid);
  if (placements.length === 1) return placements[0].placementId;
  // Repeating getFloor here could select a different size from the one sent.
  for (const { placementId } of placements) {
    if (placementId === reported) return placementId;
  }
}

function responsePlacement(nexus: RequestContext, placementId?: string): (PricedPlacement & { id: string }) | undefined {
  if (placementId === undefined || placementId === nexus.placementId) return nexus;
  if (nexus.fallback && placementId === nexus.fallback.placementId) return { ...nexus.fallback, id: nexus.id };
}

function usableBid(bid: ORTBBid, request: PricedPlacement & { id: string }): bid is Creative {
  return bid?.impid === request.id && bid.dealid === undefined && sameSize(request.size, [bid.w, bid.h]) &&
    Number.isFinite(bid.price) && bid.price > 0 && bid.price >= request.floor && !bid.nurl &&
    typeof bid.crid === 'string' && !!bid.crid.trim() && typeof bid.adm === 'string' && !!bid.adm.trim() &&
    !/^\s*<(?:\?xml\b|VAST\b)/i.test(bid.adm) &&
    (bid.exp === undefined || (Number.isSafeInteger(bid.exp) && bid.exp > 0));
}

function platformEndpoint(value: unknown, origins: readonly string[] | null): string | null {
  const origin = httpOrigin(value, BID_PATH);
  if (!origin?.startsWith('https://') || origin === DEMO_ORIGIN) return null;
  const base = origin.replace(/^https:\/\/[1-9]\d{0,14}\./, 'https://');
  if (origins !== null && origins.indexOf(origin) === -1 && origins.indexOf(base) === -1) return null;
  return origin + BID_PATH;
}

function advertiserDomains(value: unknown): string[] {
  const domains: string[] = [];
  if (Array.isArray(value)) {
    for (const domain of value) {
      if (typeof domain === 'string' && domain.trim()) domains[domains.length] = domain;
    }
  }
  return domains;
}

export function nexusSpec(endpoint: string | null, {
  getOrigin, coppa, getGvlId, demoEndpoint, bidderOrigins = [], diagnose = () => {}, requestDiagnostics
}: NexusOptions = {}): BidderSpec<'nexus'> {
  function resolveSlot(bid: Slot) {
    if (!eligibleSlot(bid)) return;
    const placements = selectPlacements(bid);
    const primary = placements[0];
    if (!primary) return;
    const { placementId, size } = primary;
    const demo = placementId === DEMO_PLACEMENT_ID;
    const configured = bid.params.endpoint;
    let target: string | null;
    if (testPlacement(placementId) && !sameSize(size, DEMO_SIZE)) {
      diagnose('invalid_placement', bid.bidId, placementId);
      return;
    }
    if (demo) {
      target = demoEndpoint === DEMO_BID_ENDPOINT && (configured === undefined || configured === DEMO_BID_ENDPOINT)
        ? DEMO_BID_ENDPOINT : null;
    } else {
      target = configured === undefined ? endpoint : platformEndpoint(configured, bidderOrigins);
    }
    if (!target) {
      diagnose(!demo && configured === undefined ? 'missing_endpoint' : 'invalid_endpoint', bid.bidId, placementId);
      return;
    }
    return { placements, demo, target };
  }

  return {
    code: 'nexus',
    supportedMediaTypes: ['banner'],
    isBidRequestValid(bid) {
      return resolveSlot(bid) !== undefined;
    },
    buildRequests(bids, request) {
      if (!request || !eligibleAuction(request.ortb2)) return [];
      const origin = httpOrigin(getOrigin?.(request.refererInfo));
      if (!origin) {
        diagnose('invalid_origin');
        return [];
      }
      const privacy = privacySignals(request, { coppa: coppa?.(), gvlId: getGvlId?.() });
      if (!privacy) {
        diagnose('privacy');
        return [];
      }
      const schain = supplyChain(request.ortb2);
      if (schain === null) {
        diagnose('supply_chain');
        return [];
      }
      const timeout = Math.floor(request.timeout);
      if (!Number.isSafeInteger(timeout)) return [];
      if (timeout <= 0) {
        diagnose('timeout');
        return [];
      }
      const testing = request.ortb2?.test === 1;
      const requests: NexusRequest[] = [];
      for (const bid of bids) {
        if (!validId(bid?.bidId)) continue;
        const slot = resolveSlot(bid);
        if (!slot) continue;
        const { placements, demo, target } = slot;
        if (demo && origin !== DEMO_ORIGIN) continue;
        if (testPlacement(placements[0].placementId) && (!testing || schain || privacy.gdpr !== 0 || privacy.gpp)) continue;
        const [primary, fallback] = pricedPlacements(bid, placements, testing);
        if (!primary) continue;
        const { placementId, size, floor } = primary;
        const nexus: RequestContext = {
          id: bid.bidId,
          placementId,
          size,
          floor,
          timeout: demo ? Math.min(timeout, DEMO_MAX_TIMEOUT_MS) : timeout,
          origin,
          gdpr: privacy.gdpr,
          ...(testing ? { test: 1 } : {}),
          ...(fallback ? { fallback } : {})
        };
        requestDiagnostics?.track(bid.bidId, placementId);
        requests[requests.length] = {
          method: 'POST',
          url: testing ? target + '?test=1' : target,
          data: { ...nexus, ...privacy, ...(schain ? { schain } : {}) },
          options: { contentType: 'text/plain', withCredentials: false },
          nexus
        };
      }
      return requests;
    },
    onBidderError({ error, bidderRequest }) {
      const bids = bidderRequest?.bids || [];
      const id = error?.getResponseHeader?.(BID_ID_HEADER);
      let bid = !id && bids.length === 1 ? bids[0] : undefined;
      if (id) {
        for (const item of bids) {
          if (item.bidId === id) {
            bid = item;
            break;
          }
        }
      }
      if (bid) requestDiagnostics?.finish(bid.bidId, error?.timedOut === true);
      else requestDiagnostics?.markUnattributedError(bids);
      const reason = error?.getResponseHeader?.(NO_BID_HEADER);
      const known = knownReason(reason);
      if (!known && (error?.timedOut || typeof error?.status !== 'number')) return;
      const placementId = bid && errorPlacementId(bid, error?.getResponseHeader?.(PLACEMENT_ID_HEADER));
      diagnose(known ? reason : 'requestError', bid?.bidId, placementId);
    },
    interpretResponse(serverResponse, request: AdapterRequest & { nexus?: RequestContext }): NexusBid[] {
      const nexus = request?.nexus;
      if (!nexus) return [];
      requestDiagnostics?.finish(nexus.id);
      const body: NexusResponse | undefined = serverResponse?.body;
      const headers = serverResponse?.headers;
      const reason = headers?.get?.(NO_BID_HEADER);
      if (knownReason(reason)) {
        const reported = headers?.get?.(PLACEMENT_ID_HEADER);
        const placement = responsePlacement(nexus, reported ?? undefined);
        diagnose(reason, nexus.id, placement?.placementId);
      }
      if (!body || body.id !== nexus.id || body.cur !== 'USD' || !Array.isArray(body.seatbid)) return [];
      const response = body.ext?.nexus;
      const expectsTest = nexus.test === 1;
      if (!expectsTest && testPlacement(nexus.placementId)) return [];
      if (expectsTest ? response?.test !== 1 : response?.test !== undefined && response.test !== 0) return [];
      const placement = responsePlacement(nexus, response?.placementId);
      if (!placement) return [];
      let winner: Creative | undefined;
      for (const seat of body.seatbid) {
        if (!Array.isArray(seat?.bid)) continue;
        for (const bid of seat.bid) {
          if (usableBid(bid, placement) && (!winner || bid.price > winner.price)) winner = bid;
        }
      }
      if (!winner) return [];
      const meta = { advertiserDomains: advertiserDomains(winner.adomain) };
      requestDiagnostics?.rememberPlacement(meta, placement.placementId);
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
        ad: winner.adm.replace(/\$\{AUCTION_PRICE\}/g, String(winner.price)),
        meta
      }];
    }
  };
}
