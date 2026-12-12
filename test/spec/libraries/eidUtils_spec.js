import { expect } from 'chai';
import sinon from 'sinon';
import { analyticsAuctionOrtb2, eidsSources, eidValue } from '../../../libraries/eidUtils/eidUtils.js';
import { auctionManager } from '../../../src/auctionManager.js';
import { registerActivityControl } from '../../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_EIDS } from '../../../src/activities/activities.js';
import { MODULE_TYPE_ANALYTICS } from '../../../src/activities/modules.js';
import * as events from '../../../src/events.js';
import { EVENTS } from '../../../src/constants.js';
import { config } from '../../../src/config.js';
import AnalyticsAdapter, { setDebounceDelay } from '../../../libraries/analyticsAdapter/AnalyticsAdapter.js';

describe('eidUtils', () => {
  const ORTB2 = {
    user: {
      eids: [
        { source: 'a.com', uids: [{ id: 'a-1' }, { id: 'a-2' }] },
        { source: 'b.com', uids: [{ id: 'b-1' }] }
      ],
      ext: {
        eids: [
          { source: 'b.com', uids: [{ id: 'b-2' }] },
          { source: 'c.com', uids: [{ id: 'c-1' }] },
          { uids: [{ id: 'no-source' }] }
        ]
      }
    }
  };

  describe('eidsSources', () => {
    it('lists unique sources across user.eids and user.ext.eids', () => {
      expect(eidsSources(ORTB2)).to.eql(['a.com', 'b.com', 'c.com']);
    });

    [undefined, {}, { user: {} }, { user: { ext: {} } }, { user: { eids: [], ext: { eids: [] } } }].forEach(ortb2 => {
      it(`returns an empty list for ${JSON.stringify(ortb2)}`, () => {
        expect(eidsSources(ortb2)).to.eql([]);
      });
    });
  });

  describe('eidValue', () => {
    it('returns the first id of the first EID with the given source', () => {
      expect(eidValue(ORTB2, 'a.com')).to.equal('a-1');
      expect(eidValue(ORTB2, 'b.com')).to.equal('b-1');
    });

    it('looks in user.ext.eids', () => {
      expect(eidValue(ORTB2, 'c.com')).to.equal('c-1');
    });

    it('returns undefined when there is no EID with that source', () => {
      expect(eidValue(ORTB2, 'd.com')).to.equal(undefined);
    });

    [undefined, {}, { user: { ext: { eids: [{ source: 'a.com' }] } } }, { user: { ext: { eids: [{ source: 'a.com', uids: [] }] } } }].forEach(ortb2 => {
      it(`returns undefined for ${JSON.stringify(ortb2)}`, () => {
        expect(eidValue(ortb2, 'a.com')).to.equal(undefined);
      });
    });
  });

  describe('analyticsAuctionOrtb2', () => {
    let sandbox;
    const GLOBAL_FPD = { user: { ext: { eids: [{ source: 'a.com', uids: [{ id: 'a-1' }] }] } } };

    beforeEach(() => {
      sandbox = sinon.createSandbox();
      sandbox.stub(auctionManager.index, 'getAuction').callsFake(({ auctionId }) => {
        if (auctionId === 'auction-1') {
          return { getFPD: () => ({ global: GLOBAL_FPD, bidder: {} }) };
        }
      });
    });

    afterEach(() => {
      sandbox.restore();
    });

    it("returns the auction's global FPD", () => {
      expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(GLOBAL_FPD);
    });

    it('returns undefined for an unknown auction', () => {
      expect(analyticsAuctionOrtb2({ auctionId: 'other' }, 'testAnalytics')).to.equal(undefined);
    });

    it('returns undefined without an auction', () => {
      expect(analyticsAuctionOrtb2(undefined, 'testAnalytics')).to.equal(undefined);
    });

    describe('for a replayed AUCTION_INIT payload', () => {
      let args;
      beforeEach(() => {
        events.clearEvents();
        args = { auctionId: 'auction-1' };
        events.emit(EVENTS.AUCTION_INIT, args);
        // the auction is evicted from the auction manager after AUCTION_INIT was emitted
        auctionManager.index.getAuction.callsFake(() => undefined);
      });

      it('returns the FPD captured when AUCTION_INIT was emitted', () => {
        expect(analyticsAuctionOrtb2(args, 'testAnalytics')).to.equal(GLOBAL_FPD);
      });

      it('returns it for a copy of the payload, matched by auction ID', () => {
        expect(analyticsAuctionOrtb2({ analyticsLabels: { l: 1 }, ...args }, 'testAnalytics')).to.equal(GLOBAL_FPD);
      });

      it('does not return it for a different auction ID', () => {
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-2' }, 'testAnalytics')).to.equal(undefined);
      });

      it('does not return it once the AUCTION_INIT event has left the event history', () => {
        events.clearEvents();
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(undefined);
      });

      it('indexes the event history once per task', async () => {
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(GLOBAL_FPD);
        events.clearEvents();
        // same task: the index built by the first lookup is reused
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(GLOBAL_FPD);
        await new Promise(resolve => setTimeout(resolve));
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(undefined);
      });

      it('rebuilds the index when another AUCTION_INIT is emitted', () => {
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-2' }, 'testAnalytics')).to.equal(undefined);
        auctionManager.index.getAuction.callsFake(({ auctionId }) => auctionId === 'auction-2' ? { getFPD: () => ({ global: GLOBAL_FPD }) } : undefined);
        events.emit(EVENTS.AUCTION_INIT, { auctionId: 'auction-2' });
        auctionManager.index.getAuction.callsFake(() => undefined);
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-2' }, 'testAnalytics')).to.equal(GLOBAL_FPD);
      });

      describe('to an analytics adapter enabled with analyticsLabels', () => {
        let adapter, tracked, previousDelay;
        beforeEach(() => {
          previousDelay = setDebounceDelay(0);
          config.setConfig({ analyticsLabels: { label: 'value' } });
          tracked = [];
          adapter = new AnalyticsAdapter({ analyticsType: 'endpoint', url: 'https://localhost:9999/endpoint' });
          adapter.track = ({ eventType, args }) => {
            if (eventType === EVENTS.AUCTION_INIT && args.auctionId === 'auction-1') {
              tracked.push({ args, ortb2: analyticsAuctionOrtb2(args, 'testAnalytics') });
            }
          };
        });
        afterEach(() => {
          adapter.disableAnalytics();
          config.resetConfig();
          setDebounceDelay(previousDelay);
        });

        it('returns the FPD captured when AUCTION_INIT was emitted for the labelled copy', () => {
          adapter.enableAnalytics();
          expect(tracked.length).to.equal(1);
          expect(tracked[0].args).to.not.equal(args);
          expect(tracked[0].args.analyticsLabels).to.eql({ label: 'value' });
          expect(tracked[0].ortb2).to.equal(GLOBAL_FPD);
        });
      });

      it('still returns undefined when transmitEids is denied', () => {
        const unregister = registerActivityControl(ACTIVITY_TRANSMIT_EIDS, 'test', () => ({ allow: false }));
        try {
          expect(analyticsAuctionOrtb2(args, 'testAnalytics')).to.equal(undefined);
        } finally {
          unregister();
        }
      });
    });

    it('returns undefined when transmitEids is denied to the analytics adapter', () => {
      const unregister = registerActivityControl(ACTIVITY_TRANSMIT_EIDS, 'test', (params) => {
        if (params.componentType === MODULE_TYPE_ANALYTICS && params.componentName === 'testAnalytics') {
          return { allow: false };
        }
      });
      try {
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(undefined);
        expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'otherAnalytics')).to.equal(GLOBAL_FPD);
      } finally {
        unregister();
      }
    });
  });
});
