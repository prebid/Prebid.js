import { expect } from 'chai';
import sinon from 'sinon';
import { analyticsAuctionOrtb2 } from '../../../libraries/eidUtils/analyticsEids.js';
import { eidsSources } from '../../../libraries/eidUtils/eidUtils.js';
import { auctionManager } from '../../../src/auctionManager.js';
import { registerActivityControl } from '../../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_EIDS } from '../../../src/activities/activities.js';
import { MODULE_TYPE_ANALYTICS } from '../../../src/activities/modules.js';

describe('analyticsAuctionOrtb2', () => {
  let sandbox, liveAuctions;

  function eidsFPD(...sources) {
    return { user: { ext: { eids: sources.map(source => ({ source, uids: [{ id: `${source}-id` }] })) } } };
  }

  function mockAuction(auctionId, global) {
    return {
      getAuctionId: () => auctionId,
      getFPD: () => ({ global, bidder: {} })
    };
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

  it('accepts an event payload with other properties', () => {
    liveAuctions.push(mockAuction('auction-1', eidsFPD('a.com')));
    const payload = { auctionId: 'auction-1', bidderRequests: [{ bidderCode: 'b' }], adUnits: [] };
    expect(eidsSources(analyticsAuctionOrtb2(payload, 'testAnalytics'))).to.eql(['a.com']);
  });

  it('returns only the EIDs of the global FPD', () => {
    liveAuctions.push(mockAuction('auction-1', { site: { page: 'https://example.com' }, user: { id: 'u', eids: [{ source: 'a.com', uids: [{ id: 'a' }] }], ext: { eids: [{ source: 'b.com', uids: [{ id: 'b' }] }] } } }));
    expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.eql({
      user: { eids: [{ source: 'a.com', uids: [{ id: 'a' }] }, { source: 'b.com', uids: [{ id: 'b' }] }] }
    });
  });

  it('reflects the EIDs in the auction FPD at the time of the call', () => {
    const global = eidsFPD('a.com');
    liveAuctions.push(mockAuction('auction-1', global));
    global.user.ext.eids.push({ source: 'late.com', uids: [{ id: 'x' }] });
    expect(eidsSources(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics'))).to.eql(['a.com', 'late.com']);
  });

  it('returns undefined when the auction has no global FPD', () => {
    liveAuctions.push(mockAuction('auction-1', undefined));
    expect(analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics')).to.equal(undefined);
  });

  it('returns undefined for an unknown or evicted auction', () => {
    expect(analyticsAuctionOrtb2({ auctionId: 'other', bidderRequests: [] }, 'testAnalytics')).to.equal(undefined);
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

  it('does not read the auction when transmitEids is denied', () => {
    liveAuctions.push(mockAuction('auction-1', eidsFPD('a.com')));
    const unregister = registerActivityControl(ACTIVITY_TRANSMIT_EIDS, 'test', () => ({ allow: false }));
    try {
      analyticsAuctionOrtb2({ auctionId: 'auction-1' }, 'testAnalytics');
      sinon.assert.notCalled(auctionManager.index.getAuction);
    } finally {
      unregister();
    }
  });
});
