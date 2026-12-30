/**
 * This module lets one takeover deal win several ad units of the same auction together (a page takeover or roadblock).
 * @module modules/takeover
 */

import { config } from '../../src/config.js';
import * as events from '../../src/events.js';
import { EVENTS } from '../../src/constants.js';
import { setupBeforeHookFnOnce } from '../../src/hook.js';
import { getHighestCpmBidsFromBidPool } from '../../src/targeting.js';
import { requestBids } from '../../src/prebid.js';
import { auctionManager } from '../../src/auctionManager.js';
import { BID_RESPONSE, registerOrtbProcessor } from '../../src/pbjsORTB.js';
import { getAdUnitElement } from '../../src/utils/adUnits.js';
import { getGptSlotForAdUnitCode } from '../../libraries/gptUtils/gptUtils.js';
import { percentInView } from '../../libraries/percentInView/percentInView.js';
import { isPlainObject, logInfo, logWarn } from '../../src/utils.js';
import { getHighestDesirability, priorityCompare } from '../../src/utils/reducers.js';
import { DEFAULT_PRIORITY } from '../../src/utils/desirability.js';
import type { Bid } from '../../src/bidfactory.ts';
import type { AuctionProperties } from '../../src/auction.ts';
import type { BidderCode } from '../../src/types/common.d.ts';

const MODULE_NAME = 'takeover';
const MAX_STORED_AUCTIONS = 20;
const TAKEOVER_MODES = ['all', 'max', 'viewport'] as const;
export const TAKEOVER_TARGETING_KEY = 'hb_tko';
export const EXCLUSIVITY_TARGETING_KEY = 'hb_excl';

export type TakeoverMode = typeof TAKEOVER_MODES[number];

/**
 * Page takeover terms (from ORTB `bid.ext.prebid.deal.takeover`).
 * Bids from the same bidder that share a `dealId` form one takeover.
 */
export interface TakeoverMeta {
  /**
   * `all`: every ad unit in the auction, or none. `max`: as many as the takeover wins, at least `minSlots`.
   * `viewport`: every ad unit in view when bids are requested. Defaults to `max` when missing or unknown.
   */
  mode: TakeoverMode;
  /**
   * Minimum number of ad units the takeover must win in `max` and `viewport` modes.
   */
  minSlots?: number;
  /**
   * Advertisers and categories the takeover keeps out of the ad units it did not bid on.
   */
  exclusivity?: {
    adomain?: string[];
    cat?: string[];
  };
  /**
   * Set on winning bids, to tie a takeover's bids together for analytics.
   */
  groupId?: string;
}

declare module '../../src/bidfactory' {
  interface DealMeta {
    /**
     * Page takeover terms; acted on only by the takeover module.
     */
    takeover?: TakeoverMeta;
  }
}

export type TakeoverConfig = {
  enabled: boolean;
  /**
   * Which bidders' takeovers are acted on: `priority` (default) only bidders trusted with priority bids
   * (`allowPriorityBids`), `allowlist` only the bidders in `acceptFromBidders`.
   */
  acceptFrom?: 'priority' | 'allowlist';
  acceptFromBidders?: BidderCode[];
  /**
   * Takeover modes the publisher accepts. Defaults to `['max']`.
   */
  modes?: TakeoverMode[];
  /**
   * Takeovers that would win fewer ad units than this are ignored. Defaults to 2.
   */
  minSlotsFloor?: number;
  /**
   * Margin a takeover must beat the other bids by, within a priority tier (0.1 = 10%). Defaults to 0.
   */
  premium?: number;
  /**
   * Ad units never taken over.
   */
  excludeAdUnits?: string[];
  /**
   * In `all` mode, leave ad units the takeover has no bid for empty instead of rejecting the takeover.
   */
  collapseUnfilled?: boolean;
  /**
   * Skip `requestBids` for ad units showing a takeover, until their slot is destroyed or another ad wins them.
   */
  blockRefresh?: boolean;
  /**
   * Whether takeovers may keep advertisers or categories out of the ad units they did not bid on.
   */
  allowExclusivity?: boolean;
  /**
   * Maps `hb_excl` targeting values to the IAB categories they stand for, for ad server competitive exclusions.
   */
  exclusivityLabels?: Record<string, string[]>;
  /**
   * Percentage of an ad unit's element that must be in view for `viewport` mode to include it. Defaults to 50.
   */
  viewportPercent?: number;
};

declare module '../../src/config' {
  interface Config {
    [MODULE_NAME]?: TakeoverConfig;
  }
}

export type TakeoverResult = {
  groupId: string;
  auctionId: string;
  bidderCode: BidderCode;
  dealId: string;
  mode: TakeoverMode;
  won: boolean;
  /**
   * Why the takeover lost; not set when it won.
   */
  reason?: 'outranked' | 'notEnoughSlots' | 'lostOnValue' | 'slotAlreadyRendered' | 'nothingInView';
  /**
   * Ad units the takeover won.
   */
  adUnitCodes: string[];
  /**
   * Sum of the CPMs of the takeover's winning bids.
   */
  totalCpm: number;
};

declare module '../../src/events' {
  interface Events {
    /**
     * Fired once per takeover in an auction, when the auction ends.
     */
    [EVENTS.TAKEOVER_RESULT]: [TakeoverResult];
  }
}

type Decision = {
  winnerByAdUnit: Map<string, string>;
  /**
   * Bids of this auction that lose to the decision, apart from the other bids on ad units the takeover won.
   */
  droppedAdIds: Set<string>;
  exclusivityByAdUnit: Map<string, TakeoverMeta['exclusivity']>;
};

type TakeoverGroup = {
  id: string;
  bidderCode: BidderCode;
  dealId: string;
  terms: TakeoverMeta;
  bidByAdUnit: Map<string, Bid>;
  adIds: Set<string>;
};

let takeoverConfig: TakeoverConfig | undefined;
const inViewByAuction = new Map<string, Set<string>>();
// bid -> the auctions whose takeover decisions displaced it
let displacedBy = new WeakMap<Bid, Set<string>>();
const takenOverAdUnits = new Map<string, { slot?: unknown, element?: HTMLElement | null }>();

function nonEmptyStrings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return;
  const strings = value.filter(item => typeof item === 'string' && item !== '');
  return strings.length > 0 ? strings : undefined;
}

/**
 * Normalizes ORTB `bid.ext.prebid.deal.takeover`; fields that are not correctly typed are dropped.
 */
export function getTakeoverMeta(takeover: unknown): TakeoverMeta | undefined {
  if (!isPlainObject(takeover)) return;
  const { mode, min_slots: minSlots, exclusivity } = takeover as Record<string, any>;
  const meta: TakeoverMeta = { mode: TAKEOVER_MODES.includes(mode) ? mode : 'max' };
  if (Number.isInteger(minSlots) && minSlots > 0) {
    meta.minSlots = minSlots;
  }
  if (isPlainObject(exclusivity)) {
    const adomain = nonEmptyStrings(exclusivity.adomain);
    const cat = nonEmptyStrings(exclusivity.cat);
    if (adomain || cat) {
      meta.exclusivity = { ...(adomain && { adomain }), ...(cat && { cat }) };
    }
  }
  return meta;
}

export function setTakeoverMeta(bidResponse, bid) {
  // core sets meta.deal only for bids with a dealid and valid deal metadata
  if (!bidResponse.meta?.deal) return;
  const takeover = getTakeoverMeta(bid.ext?.prebid?.deal?.takeover);
  if (takeover) {
    bidResponse.meta.deal.takeover = takeover;
  }
}

function remember<T>(store: Map<string, T>, auctionId: string, value: T) {
  store.set(auctionId, value);
  if (store.size > MAX_STORED_AUCTIONS) {
    store.delete(store.keys().next().value);
  }
}

function isEnabled() {
  return takeoverConfig?.enabled === true;
}

function acceptedModes(): TakeoverMode[] {
  return takeoverConfig.modes ?? ['max'];
}

function isAccepted(bid: Bid, bidderRequests: AuctionProperties['bidderRequests']): boolean {
  if (takeoverConfig.acceptFrom === 'allowlist') {
    return (takeoverConfig.acceptFromBidders ?? []).includes(bid.bidderCode);
  }
  return bidderRequests.find(request => request.bids?.some(bidRequest => bidRequest.bidId === bid.requestId))?.allowPriorityBids === true;
}

function groupTakeovers(auction: AuctionProperties, eligibleCodes: string[]): TakeoverGroup[] {
  const groups = new Map<string, TakeoverGroup>();
  auction.bidsReceived.forEach(bid => {
    const terms = bid.meta?.deal?.takeover;
    if (!terms || !bid.dealId || !eligibleCodes.includes(bid.adUnitCode)) return;
    if (!acceptedModes().includes(terms.mode) || !isAccepted(bid, auction.bidderRequests)) return;
    const id = `${auction.auctionId}:${bid.bidderCode}:${bid.dealId}`;
    if (!groups.has(id)) {
      groups.set(id, { id, bidderCode: bid.bidderCode, dealId: String(bid.dealId), terms, bidByAdUnit: new Map(), adIds: new Set() });
    }
    const group = groups.get(id);
    group.adIds.add(bid.adId);
    const current = group.bidByAdUnit.get(bid.adUnitCode);
    group.bidByAdUnit.set(bid.adUnitCode, current ? getHighestDesirability(current, bid) : bid);
  });
  return [...groups.values()];
}

function desirability(bid: Bid): number {
  return bid.desirability ?? bid.cpm;
}

function bestPriority(group: TakeoverGroup): number {
  return Math.min(...[...group.bidByAdUnit.values()].map(bid => bid.priority ?? DEFAULT_PRIORITY));
}

function totalDesirability(group: TakeoverGroup): number {
  return [...group.bidByAdUnit.values()].reduce((sum, bid) => sum + desirability(bid), 0);
}

function isExcluded(bid: Bid, exclusivity: TakeoverMeta['exclusivity']): boolean {
  if (!exclusivity) return false;
  // domain names are case-insensitive
  const excludedDomains = (exclusivity.adomain ?? []).map(domain => domain.toLowerCase());
  const domains = (bid.meta?.advertiserDomains ?? []).filter(domain => typeof domain === 'string');
  const categories = [bid.meta?.primaryCatId, ...(bid.meta?.secondaryCatIds ?? [])].filter(Boolean);
  return domains.some(domain => excludedDomains.includes(domain.toLowerCase())) ||
    categories.some(category => exclusivity.cat?.includes(category));
}

function bestBid(bids: Bid[]): Bid | undefined {
  return bids.length > 0 ? bids.reduce(getHighestDesirability) : undefined;
}

function scopeFor(group: TakeoverGroup, eligibleCodes: string[], auctionId: string): string[] {
  if (group.terms.mode !== 'viewport') return eligibleCodes;
  const inView = inViewByAuction.get(auctionId);
  return eligibleCodes.filter(code => inView?.has(code));
}

function exclusivityLabel(exclusivity: TakeoverMeta['exclusivity']): string | undefined {
  const categories = exclusivity?.cat ?? [];
  return Object.entries(takeoverConfig.exclusivityLabels ?? {})
    .find(([, labelCategories]) => labelCategories.some(category => categories.includes(category)))?.[0];
}

/**
 * Decides which takeover, if any, wins in an auction, and which bids it displaces.
 */
export function decideTakeovers(auction: AuctionProperties, { renderedBids = () => auctionManager.getAllWinningBids() } = {}): Decision {
  const decision: Decision = { winnerByAdUnit: new Map(), droppedAdIds: new Set(), exclusivityByAdUnit: new Map() };
  const excluded = new Set(takeoverConfig.excludeAdUnits ?? []);
  const eligibleCodes = auction.adUnitCodes.filter(code => !excluded.has(code));
  const groups = groupTakeovers(auction, eligibleCodes);
  if (groups.length === 0) return decision;

  const results: TakeoverResult[] = [];
  const result = (group: TakeoverGroup, fields: Partial<TakeoverResult>) => results.push({
    groupId: group.id,
    auctionId: auction.auctionId,
    bidderCode: group.bidderCode,
    dealId: group.dealId,
    mode: group.terms.mode,
    won: false,
    adUnitCodes: [],
    totalCpm: 0,
    ...fields
  });

  // takeovers are ranked against each other first; only one can win an auction
  groups.sort((a, b) => (bestPriority(a) - bestPriority(b)) || (totalDesirability(b) - totalDesirability(a)));
  const takeoverAdIds = new Set(groups.flatMap(group => [...group.adIds]));
  const otherBids = auction.bidsReceived.filter(bid => !takeoverAdIds.has(bid.adId));
  const otherBidsFor = (code: string) => otherBids.filter(bid => bid.adUnitCode === code);

  let winner: { group: TakeoverGroup, codes: string[], unmatched: string[] } | undefined;
  for (const group of groups) {
    if (winner) {
      result(group, { reason: 'outranked' });
      continue;
    }
    const { mode } = group.terms;
    const scope = scopeFor(group, eligibleCodes, auction.auctionId);
    if (scope.length === 0) {
      result(group, { reason: 'nothingInView' });
      continue;
    }
    if (mode === 'all' && renderedBids().some(bid => scope.includes(bid.adUnitCode) && bid.auctionId !== auction.auctionId)) {
      result(group, { reason: 'slotAlreadyRendered' });
      continue;
    }
    const matched = scope.filter(code => group.bidByAdUnit.has(code));
    // exclusivity is only charged for, and only applied to, ad units the takeover has no bid on
    const unmatched = eligibleCodes.filter(code => !group.bidByAdUnit.has(code));
    if (mode === 'all' && matched.length < scope.length && !takeoverConfig.collapseUnfilled) {
      result(group, { reason: 'notEnoughSlots' });
      continue;
    }

    const outright: string[] = [];
    const sameTier: string[] = [];
    let lostTier = false;
    matched.forEach(code => {
      const other = bestBid(otherBidsFor(code));
      const order = other ? priorityCompare(group.bidByAdUnit.get(code), other) : 1;
      if (order > 0) outright.push(code);
      else if (order === 0) sameTier.push(code);
      else lostTier = true;
    });
    if (mode === 'all' && lostTier) {
      result(group, { reason: 'outranked' });
      continue;
    }

    let won = outright;
    if (sameTier.length > 0) {
      const exclusivity = takeoverConfig.allowExclusivity ? group.terms.exclusivity : undefined;
      const exclusivityCost = unmatched.reduce((cost, code) => {
        const best = bestBid(otherBidsFor(code));
        const bestAllowed = bestBid(otherBidsFor(code).filter(bid => !isExcluded(bid, exclusivity)));
        return cost + (best ? desirability(best) : 0) - (bestAllowed ? desirability(bestAllowed) : 0);
      }, 0);
      const takeoverValue = sameTier.reduce((sum, code) => sum + desirability(group.bidByAdUnit.get(code)), 0);
      const otherValue = sameTier.reduce((sum, code) => sum + desirability(bestBid(otherBidsFor(code))), 0);
      if (takeoverValue > (1 + (takeoverConfig.premium ?? 0)) * (otherValue + exclusivityCost)) {
        won = outright.concat(sameTier);
      } else if (mode === 'all') {
        result(group, { reason: 'lostOnValue' });
        continue;
      }
    }

    const minSlots = Math.max(group.terms.minSlots ?? 1, takeoverConfig.minSlotsFloor ?? 2);
    if (mode !== 'all' && won.length < minSlots) {
      result(group, { reason: sameTier.length > 0 && !won.includes(sameTier[0]) ? 'lostOnValue' : 'notEnoughSlots' });
      continue;
    }
    winner = { group, codes: won, unmatched };
  }

  groups.forEach(group => {
    const keep = winner?.group === group ? winner.codes : [];
    auction.bidsReceived
      .filter(bid => group.adIds.has(bid.adId) && !keep.includes(bid.adUnitCode))
      .forEach(bid => decision.droppedAdIds.add(bid.adId));
  });
  if (winner) {
    const { group, codes, unmatched } = winner;
    const exclusivity = takeoverConfig.allowExclusivity ? group.terms.exclusivity : undefined;
    const label = exclusivity && exclusivityLabel(exclusivity);
    codes.forEach(code => {
      const bid = group.bidByAdUnit.get(code);
      decision.winnerByAdUnit.set(code, bid.adId);
      bid.meta.deal.takeover = { ...bid.meta.deal.takeover, groupId: group.id };
      bid.adserverTargeting = { ...bid.adserverTargeting, [TAKEOVER_TARGETING_KEY]: '1', ...(label && { [EXCLUSIVITY_TARGETING_KEY]: label }) };
    });
    if (group.terms.mode === 'all' && takeoverConfig.collapseUnfilled) {
      scopeFor(group, eligibleCodes, auction.auctionId)
        .filter(code => !codes.includes(code))
        .forEach(code => otherBidsFor(code).forEach(bid => decision.droppedAdIds.add(bid.adId)));
    }
    if (exclusivity) {
      unmatched.forEach(code => decision.exclusivityByAdUnit.set(code, exclusivity));
      otherBids
        .filter(bid => unmatched.includes(bid.adUnitCode) && isExcluded(bid, exclusivity))
        .forEach(bid => decision.droppedAdIds.add(bid.adId));
    }
    result(group, {
      won: true,
      adUnitCodes: codes,
      totalCpm: codes.reduce((sum, code) => sum + group.bidByAdUnit.get(code).cpm, 0)
    });
  }

  results.forEach(takeoverResult => events.emit(EVENTS.TAKEOVER_RESULT, takeoverResult));
  return decision;
}

/**
 * Marks the bids an auction's decision displaces, cached bids from earlier auctions included.
 */
export function applyDecision(auctionId: string, decision: Decision, pool: Bid[]) {
  pool.forEach(bid => {
    const winner = decision.winnerByAdUnit.get(bid.adUnitCode);
    if ((bid.auctionId === auctionId && decision.droppedAdIds.has(bid.adId)) ||
      (winner != null && winner !== bid.adId) ||
      isExcluded(bid, decision.exclusivityByAdUnit.get(bid.adUnitCode))) {
      if (!displacedBy.has(bid)) displacedBy.set(bid, new Set());
      displacedBy.get(bid).add(auctionId);
    }
  });
}

export function recordViewport(auction: Pick<AuctionProperties, 'auctionId' | 'adUnits'>) {
  if (!isEnabled() || !acceptedModes().includes('viewport')) return;
  const threshold = takeoverConfig.viewportPercent ?? 50;
  const inView = new Set<string>();
  auction.adUnits.forEach(adUnit => {
    const element = getAdUnitElement(adUnit as Parameters<typeof getAdUnitElement>[0]);
    if (element && percentInView(element) >= threshold) inView.add(adUnit.code);
  });
  remember(inViewByAuction, auction.auctionId, inView);
}

export function onAuctionEnd(auction: AuctionProperties) {
  if (!isEnabled()) return;
  const decision = decideTakeovers(auction);
  inViewByAuction.delete(auction.auctionId);
  applyDecision(auction.auctionId, decision, [...new Set([...auction.bidsReceived, ...auctionManager.getBidsReceived()])]);
}

export function onBidWon(bid: Bid) {
  if (bid.meta?.deal?.takeover?.groupId) {
    takenOverAdUnits.set(bid.adUnitCode, { slot: getGptSlotForAdUnitCode(bid.adUnitCode), element: getAdUnitElement(bid) });
  } else {
    takenOverAdUnits.delete(bid.adUnitCode);
  }
}

function isShowingTakeover(adUnitCode: string): boolean {
  const shown = takenOverAdUnits.get(adUnitCode);
  if (!shown) return false;
  const showing = shown.slot != null
    ? getGptSlotForAdUnitCode(adUnitCode) === shown.slot
    : shown.element?.isConnected === true;
  if (!showing) takenOverAdUnits.delete(adUnitCode);
  return showing;
}

/**
 * Removes the bids a takeover displaced before Prebid picks winners for ad server targeting.
 */
export function targetBidPoolHook(fn, bidsReceived, ...args) {
  if (!isEnabled()) return fn.call(this, bidsReceived, ...args);
  const remaining = bidsReceived.filter(bid => {
    const auctionIds = displacedBy.get(bid);
    if (auctionIds == null) return true;
    // a displacement holds only while its auction is the latest for the ad unit
    return bid.latestTargetedAuctionId != null && !auctionIds.has(bid.latestTargetedAuctionId);
  });
  return fn.call(this, remaining, ...args);
}

export function blockRefreshHook(fn, request) {
  if (!isEnabled() || !takeoverConfig.blockRefresh || takenOverAdUnits.size === 0 || !Array.isArray(request?.adUnitCodes)) {
    return fn.call(this, request);
  }
  const blocked = request.adUnitCodes.filter(isShowingTakeover);
  if (blocked.length === 0) {
    return fn.call(this, request);
  }
  logInfo(`${MODULE_NAME}: not refreshing ad units showing a takeover`, blocked);
  const adUnitCodes = request.adUnitCodes.filter(code => !blocked.includes(code));
  return fn.call(this, {
    ...request,
    adUnitCodes,
    // an empty adUnitCodes list means "every ad unit" to requestBids
    adUnits: adUnitCodes.length === 0 ? [] : (request.adUnits ?? []).filter(adUnit => !blocked.includes(adUnit.code))
  });
}

export function setConfig(newConfig: TakeoverConfig | undefined) {
  if (newConfig != null && typeof newConfig !== 'object') {
    logWarn(`${MODULE_NAME}: config must be an object; takeovers are disabled`);
    takeoverConfig = undefined;
    return;
  }
  takeoverConfig = newConfig;
}

export function reset() {
  takeoverConfig = undefined;
  inViewByAuction.clear();
  displacedBy = new WeakMap();
  takenOverAdUnits.clear();
}

config.getConfig(MODULE_NAME, conf => setConfig(conf[MODULE_NAME]));
registerOrtbProcessor({ type: BID_RESPONSE, name: 'takeover', fn: setTakeoverMeta, priority: -1 });
events.on(EVENTS.AUCTION_INIT, recordViewport);
events.on(EVENTS.AUCTION_END, onAuctionEnd);
events.on(EVENTS.BID_WON, onBidWon);
setupBeforeHookFnOnce(getHighestCpmBidsFromBidPool, targetBidPoolHook);
requestBids.before(blockRefreshHook, 15);
