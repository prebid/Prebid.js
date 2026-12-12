import adapterManager from '../../../src/adapterManager.js';
import growthCodeAnalyticsAdapter from '../../../modules/growthCodeAnalyticsAdapter.js';
import { expect } from 'chai';
import * as events from '../../../src/events.js';
import { EVENTS } from '../../../src/constants.js';
import { generateUUID } from '../../../src/utils.js';
import { server } from 'test/mocks/xhr.js';
import * as refererDetection from '../../../src/refererDetection.js';
import { config } from '../../../src/config.js';

describe('growthCode analytics adapter', () => {
  beforeEach(() => {
    growthCodeAnalyticsAdapter.enableAnalytics({
      provider: 'growthCodeAnalytics',
      options: {
        pid: 'TEST01',
        trackEvents: [
          'auctionInit',
          'auctionEnd',
          'bidAdjustment',
          'bidTimeout',
          'bidTimeout',
          'bidRequested',
          'bidResponse',
          'setTargeting',
          'requestBids',
          'noBid',
          'bidWon',
          'bidderDone']
      }
    });
  });

  afterEach(() => {
    growthCodeAnalyticsAdapter.disableAnalytics();
  });

  it('registers itself with the adapter manager', () => {
    const adapter = adapterManager.getAnalyticsAdapter('growthCodeAnalytics');
    expect(adapter).to.exist;
    expect(adapter.adapter).to.equal(growthCodeAnalyticsAdapter);
  });

  it('tolerates undefined or empty config', () => {
    growthCodeAnalyticsAdapter.enableAnalytics(undefined);
    growthCodeAnalyticsAdapter.enableAnalytics({});
  });

  it('sends auction end events to the backend', () => {
    const auction = {
      auctionId: generateUUID(),
      adUnits: [{
        code: 'usr1234',
        mediaTypes: {
          banner: {
            sizes: [[300, 250], [300, 600], [728, 90]]
          }
        },
        adUnitCodes: ['usr1234']
      }],
    };
    events.emit(EVENTS.AUCTION_END, auction);
    assert(server.requests.length > 0);
    const body = JSON.parse(server.requests[0].requestBody);
    var eventTypes = [];
    body.events.forEach(e => eventTypes.push(e.eventType));
    assert(eventTypes.length > 0);
    growthCodeAnalyticsAdapter.disableAnalytics();
  });

  describe('page url and referrer', () => {
    const auction = { auctionId: 'a1', adUnits: [] };
    afterEach(() => {
      config.resetConfig();
    });

    it('reads url from refererInfo.page and referer from refererInfo.ref', () => {
      const stub = sinon.stub(refererDetection, 'getRefererInfo').returns({
        page: 'https://page.example/p',
        topmostLocation: 'https://page.example/p',
        ref: 'https://ref.example/from'
      });
      try {
        events.emit(EVENTS.AUCTION_END, auction);
      } finally {
        stub.restore();
      }
      const body = JSON.parse(server.requests[0].requestBody);
      expect(body.url).to.equal('https://page.example/p');
      expect(body.referer).to.equal('https://ref.example/from');
    });

    it('sends no referer when transmitPageDetail is denied', () => {
      config.setConfig({ pageDetail: { reduce: true } });
      events.emit(EVENTS.AUCTION_END, auction);
      const body = JSON.parse(server.requests[0].requestBody);
      expect(new URL(body.url).pathname).to.equal('/');
      expect(body.referer).to.equal('');
    });
  });

  describe('event payloads', () => {
    function sentEvents() {
      return JSON.parse(server.requests[server.requests.length - 1].requestBody).events;
    }

    it('queues events and sends them on auction end with the auction start time and timeout', () => {
      events.emit(EVENTS.AUCTION_INIT, { auctionId: 'a1', timestamp: 1000, timeout: 1500 });
      events.emit(EVENTS.BID_REQUESTED, { bidderCode: 'b1', auctionId: 'a1' });
      events.emit(EVENTS.BID_TIMEOUT, [{ bidder: 'b1', auctionId: 'a1' }]);
      events.emit(EVENTS.NO_BID, { bidder: 'b2', auctionId: 'a1' });
      events.emit(EVENTS.BIDDER_DONE, { bidderCode: 'b1', auctionId: 'a1' });
      events.emit(EVENTS.REQUEST_BIDS, { adUnits: [] });
      expect(server.requests.length).to.equal(0);

      events.emit(EVENTS.AUCTION_END, { auctionId: 'a1' });
      expect(server.requests.length).to.equal(1);
      const request = server.requests[0];
      expect(request.method).to.equal('POST');
      expect(request.url).to.equal('https://analytics.gcprivacy.com/v3/pb/analytics');
      const body = JSON.parse(request.requestBody);
      expect(body.pid).to.equal('TEST01');
      const types = body.events.map(e => e.eventType);
      expect(types).to.include.members([
        EVENTS.AUCTION_INIT, EVENTS.BID_REQUESTED, EVENTS.BID_TIMEOUT, EVENTS.NO_BID,
        EVENTS.BIDDER_DONE, EVENTS.REQUEST_BIDS, EVENTS.AUCTION_END
      ]);
      const timeout = body.events.find(e => e.eventType === EVENTS.BID_TIMEOUT);
      expect(timeout.bidders).to.deep.equal([{ bidder: 'b1', auctionId: 'a1' }]);
      expect(timeout.duration).to.equal(1500);
      const end = body.events.find(e => e.eventType === EVENTS.AUCTION_END);
      expect(end.start).to.equal(1000);
      expect(end.end).to.be.a('number');
    });

    it('sends on bid won and leaves the creative out of bid responses and wins', () => {
      events.emit(EVENTS.BID_RESPONSE, { bidderCode: 'b1', ad: '<div>creative</div>', cpm: 1 });
      events.emit(EVENTS.BID_ADJUSTMENT, { bidderCode: 'b1', cpm: 1 });
      events.emit(EVENTS.SET_TARGETING, { 'ad-unit': { hb_pb: '1.00' } });
      events.emit(EVENTS.BID_WON, { bidderCode: 'b1', ad: '<div>creative</div>', adUrl: 'https://ad.example', cpm: 1 });
      expect(server.requests.length).to.equal(1);
      const sent = sentEvents();
      const response = sent.find(e => e.eventType === EVENTS.BID_RESPONSE);
      expect(response).to.not.have.property('ad');
      expect(response.cpm).to.equal(1);
      expect(sent.find(e => e.eventType === EVENTS.BID_ADJUSTMENT).bidders).to.include({ bidderCode: 'b1', cpm: 1 });
      expect(sent.find(e => e.eventType === EVENTS.SET_TARGETING).targetings).to.deep.equal({ 'ad-unit': { hb_pb: '1.00' } });
      const won = sent.find(e => e.eventType === EVENTS.BID_WON);
      expect(won).to.not.have.property('ad');
      expect(won).to.not.have.property('adUrl');
    });

    it('does not queue event types that are not in trackEvents', () => {
      growthCodeAnalyticsAdapter.disableAnalytics();
      growthCodeAnalyticsAdapter.enableAnalytics({ provider: 'growthCodeAnalytics', options: { pid: 'TEST01', trackEvents: ['auctionEnd'] } });
      events.emit(EVENTS.BID_REQUESTED, { bidderCode: 'b1' });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'a2' });
      expect(sentEvents().map(e => e.eventType)).to.deep.equal([EVENTS.AUCTION_END]);
    });

    it('does not enable without a partner id', () => {
      growthCodeAnalyticsAdapter.disableAnalytics();
      growthCodeAnalyticsAdapter.enableAnalytics({ provider: 'growthCodeAnalytics', options: { trackEvents: ['auctionEnd'] } });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'a3' });
      expect(server.requests.length).to.equal(0);
    });
  });
});
