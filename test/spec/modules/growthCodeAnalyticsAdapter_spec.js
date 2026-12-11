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
});
