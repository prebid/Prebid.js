/** Compile-only fixtures, checked by `gulp ts` and under strictFunctionTypes by the consumer fixture. */
import type { PrebidJS } from '../../src/prebidGlobal.ts';
import { bidderSettings } from '../../src/bidderSettings.ts';
import type { BidderSettings, BidderScopedSettings, BidderSettingsMap } from '../../src/bidderSettings.ts';

declare function expectType<T>(value: T): void;

export const scopedSettings: BidderScopedSettings<'adapex'> = {
  allowPriorityBids: true,
  allowHouseBids: true,
  bidCpmAdjustment(cpm, _bid, request) {
    expectType<'adapex'>(request.bidder);
    expectType<string>(request.params.seat);
    // @ts-expect-error - the bidder's declared params are checked in callbacks
    expectType<unknown>(request.params.placementId);
    return cpm;
  }
};

export const sharedSettings: BidderSettings<'adapex'> = {
  bidCpmAdjustment(cpm, _bid, request) {
    expectType<'adapex'>(request.bidder);
    expectType<string>(request.params.seat);
    return cpm;
  },
  bidDesirabilityAdjustment(cpm, _bid, request) {
    expectType<'adapex'>(request.bidder);
    return cpm;
  },
  adserverTargeting: [{ key: 'seat', val: (_bid, request) => request.params.seat }]
};

export function checkDefaultSettings() {
  const defaults = bidderSettings.settingsFor(null);
  expectType<BidderSettings<string>['bidCpmAdjustment']>(defaults.bidCpmAdjustment);
  expectType<BidderSettings<string>['bidDesirabilityAdjustment']>(defaults.bidDesirabilityAdjustment);
  expectType<BidderSettings<string>['adserverTargeting']>(defaults.adserverTargeting);
  // @ts-expect-error - bidder-only settings do not fall back to standard
  expectType<unknown>(defaults.allowPriorityBids);
  // @ts-expect-error - bidder-only settings do not fall back to standard
  expectType<unknown>(defaults.allowHouseBids);
}

export const settings: BidderSettingsMap = {
  standard: { storageAllowed: false },
  adapex: {
    ...scopedSettings,
    bidDesirabilityAdjustment(cpm, _bid, request) {
      expectType<string>(request.params.seat);
      return cpm;
    },
    adserverTargeting: [{ key: 'seat', val: (_bid, request) => request.params.seat }]
  },
  custom: {
    bidCpmAdjustment(cpm, _bid, request) {
      expectType<unknown>(request.params.anything);
      // @ts-expect-error - undeclared custom parameters remain unknown rather than any
      expectType<string>(request.params.anything);
      return cpm;
    }
  }
};

export function assignSettings(pbjs: PrebidJS) {
  pbjs.bidderSettings = settings;
}

export function checkBidderSettings(pbjs: PrebidJS) {
  pbjs.bidderSettings = {
    appnexus: {
      bidCpmAdjustment(cpm, _bid, request) {
        expectType<'appnexus'>(request.bidder);
        expectType<number | string | undefined>(request.params.placementId);
        // @ts-expect-error - callback inference uses appnexus parameters
        expectType<unknown>(request.params.seat);
        return cpm;
      }
    }
  };
  pbjs.bidderSettings.adapex = scopedSettings;
}

export const standardSettings: BidderSettingsMap = {
  standard: {
    bidCpmAdjustment(cpm, _bid, request) {
      expectType<string>(request.bidder);
      return cpm * 0.9;
    },
    bidDesirabilityAdjustment: (cpm) => cpm,
    adserverTargeting: [{ key: 'hb_bidder', val: (bid) => bid.bidderCode }]
  }
};

// @ts-expect-error - standard targeting entries keep their shape
export const invalidStandardTargeting: BidderSettingsMap = { standard: { adserverTargeting: [{ key: 'hb_pb' }] } };

// @ts-expect-error - priority bids are configured per bidder
export const invalidStandardPriority: BidderSettingsMap = { standard: { allowPriorityBids: true } };
// @ts-expect-error - house bids are configured per bidder
export const invalidStandardHouse: BidderSettingsMap = { standard: { allowHouseBids: true } };

// @ts-expect-error - shared settings keep their declared value types
export const invalidStorageAllowed: PrebidJS['bidderSettings'] = { custom: { storageAllowed: 'invalid' } };
// @ts-expect-error - known bidder settings reject unknown settings
export const invalidSetting: PrebidJS['bidderSettings'] = { adapex: { bogus: true } };
