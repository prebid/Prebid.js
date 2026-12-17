import { expect } from 'chai';
import sinon from 'sinon';
import { analyticsAuctionOrtb2 } from '../../../libraries/eidUtils/analyticsEids.js';
import { eidsSources } from '../../../libraries/eidUtils/eidUtils.js';
import { auctionManager } from '../../../src/auctionManager.js';
import { beforeInitAuction } from '../../../src/auction.js';
import { registerActivityControl } from '../../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_EIDS } from '../../../src/activities/activities.js';
import { MODULE_TYPE_ANALYTICS } from '../../../src/activities/modules.js';
import * as events from '../../../src/events.js';
import { EVENTS } from '../../../src/constants.js';
import { config } from '../../../src/config.js';
import AnalyticsAdapter, { setDebounceDelay } from '../../../libraries/analyticsAdapter/AnalyticsAdapter.js';

describe('analyticsAuctionOrtb2', () => {
  let sandbox, liveAuctions;

  function eidsFPD(...sources) {
    return { user: { ext: { eids: sources.map(source => ({ source, uids: [{ id: `${source}-id` }] })) } } };
  }

  function mockAuction(auctionId, global) {
    const bidderRequests = [{ bidderCode: 'b' }];
    return {
      getAuctionId: () => auctionId,
      getFPD: () => ({ global, bidder: {} }),
      getBidRequests: () => bidderRequests
    };
  }

  // runs the beforeInitAuction hooks for the auction and returns its AUCTION_INIT payload
  function initAuction(auction) {
    beforeInitAuction(auction);
    return { auctionId: auction.getAuctionId(), bidderRequests: auction.getBidRequests() };
  }

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    liveAuctions = [];
    sandbox.stub(auctionManager.index, 'getAuction').callsFake(({ auctionId }) => liveAuctions.find(a => a.getAuctionId() === auctionId));
  });

  afterEach(() => {
    sandbox.restore();
  });

  it("returns the live auction's global EIDs", () => {
    liveAuctions.push(mockAuction('auction-1', eidsFPD('a.com')));
    expect(eidsSources(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics'))).to.eql(['a.com']);
  });

  it('returns only the EIDs of the global FPD', () => {
    liveAuctions.push(mockAuction('auction-1', { site: { page: 'https://example.com' }, user: { id: 'u', eids: [{ source: 'a.com', uids: [{ id: 'a' }] }], ext: { eids: [{ source: 'b.com', uids: [{ id: 'b' }] }] } } }));
    expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.eql({
      user: { eids: [{ source: 'a.com', uids: [{ id: 'a' }] }, { source: 'b.com', uids: [{ id: 'b' }] }] }
    });
  });

  it('reads the live auction for bidder requests without a copy taken before AUCTION_INIT', () => {
    liveAuctions.push(mockAuction('auction-1', eidsFPD('a.com')));
    expect(eidsSources(analyticsAuctionOrtb2({ auctionId: 'auction-1', bidderRequests: [] }, 'testAnalytics'))).to.eql(['a.com']);
  });

  it('returns undefined when the auction has no global FPD', () => {
    liveAuctions.push(mockAuction('auction-1', undefined));
    expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(undefined);
  });

  it('returns undefined for an unknown auction', () => {
    expect(analyticsAuctionOrtb2({ auctionId: 'other' }, 'testAnalytics')).to.equal(undefined);
  });

  it('returns undefined without an auction', () => {
    expect(analyticsAuctionOrtb2(undefined, 'testAnalytics')).to.equal(undefined);
  });

  it('returns undefined when transmitEids is denied to the analytics adapter', () => {
    liveAuctions.push(mockAuction('auction-1', eidsFPD('a.com')));
    const unregister = registerActivityControl(ACTIVITY_TRANSMIT_EIDS, 'test', (params) => {
      if (params.componentType === MODULE_TYPE_ANALYTICS && params.componentName === 'testAnalytics') {
        return { allow: false };
      }
    });
    try {
      expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(undefined);
      expect(eidsSources(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'otherAnalytics'))).to.eql(['a.com']);
    } finally {
      unregister();
    }
  });

  describe('for an AUCTION_INIT payload', () => {
    let auction, global, payload;
    beforeEach(() => {
      global = eidsFPD('a.com');
      auction = mockAuction('auction-1', global);
      liveAuctions.push(auction);
      payload = initAuction(auction);
    });

    it('returns the EIDs copied right before AUCTION_INIT, after the auction is evicted', () => {
      liveAuctions.length = 0;
      expect(eidsSources(analyticsAuctionOrtb2(payload, 'testAnalytics'))).to.eql(['a.com']);
    });

    it('returns them for a copy of the payload', () => {
      liveAuctions.length = 0;
      expect(eidsSources(analyticsAuctionOrtb2({ analyticsLabels: { l: 1 }, ...payload }, 'testAnalytics'))).to.eql(['a.com']);
    });

    it('is not affected by EIDs added to the auction FPD later', () => {
      global.user.ext.eids.push({ source: 'late.com', uids: [{ id: 'x' }] });
      global.user.ext.eids[0].source = 'changed.com';
      expect(eidsSources(analyticsAuctionOrtb2(payload, 'testAnalytics'))).to.eql(['a.com']);
    });

    it('keeps each auction apart when they reuse an auction ID', () => {
      const other = mockAuction('auction-1', eidsFPD('b.com'));
      liveAuctions.push(other);
      const otherPayload = initAuction(other);
      expect(eidsSources(analyticsAuctionOrtb2(payload, 'testAnalytics'))).to.eql(['a.com']);
      expect(eidsSources(analyticsAuctionOrtb2(otherPayload, 'testAnalytics'))).to.eql(['b.com']);
    });

    it('still returns undefined when transmitEids is denied', () => {
      const unregister = registerActivityControl(ACTIVITY_TRANSMIT_EIDS, 'test', () => ({ allow: false }));
      try {
        expect(analyticsAuctionOrtb2(payload, 'testAnalytics')).to.equal(undefined);
      } finally {
        unregister();
      }
    });

    describe('replayed to an analytics adapter enabled with analyticsLabels', () => {
      let adapter, tracked, previousDelay;
      beforeEach(() => {
        events.clearEvents();
        events.emit(EVENTS.AUCTION_INIT, payload);
        liveAuctions.length = 0;
        previousDelay = setDebounceDelay(0);
        config.setConfig({ analyticsLabels: { label: 'value' } });
        tracked = [];
        adapter = new AnalyticsAdapter({ analyticsType: 'endpoint', url: 'https://localhost:9999/endpoint' });
        adapter.track = ({ eventType, args }) => {
          if (eventType === EVENTS.AUCTION_INIT) {
            tracked.push({ args, ortb2: analyticsAuctionOrtb2(args, 'testAnalytics') });
          }
        };
      });
      afterEach(() => {
        adapter.disableAnalytics();
        config.resetConfig();
        setDebounceDelay(previousDelay);
        events.clearEvents();
      });

      it('returns the auction-time EIDs for the labelled copy', () => {
        adapter.enableAnalytics();
        expect(tracked.length).to.equal(1);
        expect(tracked[0].args).to.not.equal(payload);
        expect(tracked[0].args.analyticsLabels).to.eql({ label: 'value' });
        expect(eidsSources(tracked[0].ortb2)).to.eql(['a.com']);
      });
    });
  });
});
