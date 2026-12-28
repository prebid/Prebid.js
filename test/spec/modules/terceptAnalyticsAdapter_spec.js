import terceptAnalyticsAdapter from 'modules/terceptAnalyticsAdapter.js';
import { expect } from 'chai';
import adapterManager from 'src/adapterManager.js';
import { server } from 'test/mocks/xhr.js';
import { EVENTS } from 'src/constants.js';
import * as ajax from 'src/ajax.js';
import * as refererDetection from 'src/refererDetection.js';
import { config } from 'src/config.js';
import * as utils from 'src/utils.js';
import { setDebounceDelay } from 'libraries/analyticsAdapter/AnalyticsAdapter.js';

const events = require('src/events');

describe('tercept analytics adapter', function () {
  let clock;

  const AUCTION_ID = 'db377024-d866-4a24-98ac-5e430f881313';
  const BIDDER_REQUEST_ID = '155975c76e13b1';
  const BID_ID = '263efc09896d0c';
  const AD_UNIT_CODE = 'div-gpt-ad-1460505748561-0';

  const initOptions = {
    pubId: '1',
    pubKey: 243,
    hostName: 'b-s.tercept.com',
    pathName: '/prebid-analytics'
  };

  const adUnit = {
    code: AD_UNIT_CODE,
    mediaTypes: { banner: { sizes: [[300, 250], [300, 600]] } },
    bids: [{ bidder: 'appnexus', params: { placementId: 13144370 } }],
    sizes: [[300, 250], [300, 600]],
    transactionId: '6d275806-1943-4f3e-9cd5-624cbd05ad98',
    ortb2Imp: {
      ext: {
        data: {
          adserver: { adslot: '/1234567/homepage-banner' },
          pbadslot: 'homepage-banner-pbadslot'
        }
      }
    }
  };

  const auctionInit = {
    auctionId: AUCTION_ID,
    timestamp: 1576823893836,
    auctionStatus: 'inProgress',
    adUnits: [adUnit],
    adUnitCodes: [AD_UNIT_CODE],
    bidderRequests: [
      {
        bidderCode: 'appnexus',
        auctionId: AUCTION_ID,
        bidderRequestId: BIDDER_REQUEST_ID,
        bids: [{
          bidder: 'appnexus',
          params: { placementId: 13144370 },
          mediaTypes: { banner: { sizes: [[300, 250], [300, 600]] } },
          adUnitCode: AD_UNIT_CODE,
          transactionId: '6d275806-1943-4f3e-9cd5-624cbd05ad98',
          sizes: [[300, 250], [300, 600]],
          bidId: BID_ID,
          bidderRequestId: BIDDER_REQUEST_ID,
          auctionId: AUCTION_ID
        }],
        auctionStart: 1576823893836,
        timeout: 1000
      },
      {
        bidderCode: 'ix',
        auctionId: AUCTION_ID,
        bidderRequestId: '181df4d465699c',
        bids: [],
        auctionStart: 1576823893836,
        timeout: 1000
      }
    ],
    noBids: [],
    bidsReceived: [],
    winningBids: [],
    timeout: 1000
  };

  const bidRequested = {
    bidderCode: 'appnexus',
    auctionId: AUCTION_ID,
    bidderRequestId: BIDDER_REQUEST_ID,
    bids: [{
      bidder: 'appnexus',
      mediaTypes: { banner: { sizes: [[300, 250], [300, 600]] } },
      adUnitCode: AD_UNIT_CODE,
      transactionId: '6d275806-1943-4f3e-9cd5-624cbd05ad98',
      sizes: [[300, 250], [300, 600]],
      bidId: BID_ID,
      bidderRequestId: BIDDER_REQUEST_ID,
      auctionId: AUCTION_ID
    }],
    auctionStart: 1576823893836,
    timeout: 1000
  };

  // requestId matches BID_ID from BID_REQUESTED so updateBid can find it
  const bidResponse = {
    bidderCode: 'appnexus',
    width: 300,
    height: 250,
    adId: '393976d8770041',
    requestId: BID_ID,
    mediaType: 'banner',
    cpm: 0.5,
    creativeId: 96846035,
    currency: 'USD',
    netRevenue: true,
    ttl: 300,
    adUnitCode: AD_UNIT_CODE,
    auctionId: AUCTION_ID,
    responseTimestamp: 1576823894050,
    requestTimestamp: 1576823893838,
    bidder: 'appnexus',
    timeToRespond: 212,
    statusMessage: 'Bid available',
    status: 'targetingSet',
    ad: '<!-- Creative -->',
    native: { title: 'Ad Title' },
    adUrl: 'https://cdn.example.com/creative.html',
    meta: { advertiserId: 2529885 },
    adserverTargeting: { hb_bidder: 'appnexus', hb_adid: '393976d8770041', hb_pb: '0.50' }
  };

  const auctionEnd = { auctionId: AUCTION_ID };

  const bidWon = {
    bidderCode: 'appnexus',
    requestId: BID_ID,
    adUnitCode: AD_UNIT_CODE,
    auctionId: AUCTION_ID,
    size: '300x250',
    cpm: 0.5
  };

  const videoAdUnit = {
    code: AD_UNIT_CODE,
    mediaTypes: { video: { context: 'instream', playerSize: [[640, 480]] } },
    bids: [{ bidder: 'appnexus', params: { placementId: 13144370 } }],
    ortb2Imp: adUnit.ortb2Imp
  };

  const videoBidRequested = {
    bidderCode: 'appnexus',
    auctionId: AUCTION_ID,
    bidderRequestId: BIDDER_REQUEST_ID,
    bids: [{
      bidder: 'appnexus',
      mediaTypes: { video: { context: 'instream', playerSize: [[640, 480]] } },
      adUnitCode: AD_UNIT_CODE,
      transactionId: '6d275806-1943-4f3e-9cd5-624cbd05ad98',
      bidId: BID_ID,
      bidderRequestId: BIDDER_REQUEST_ID,
      auctionId: AUCTION_ID
    }],
    auctionStart: 1576823893836,
    timeout: 1000
  };

  const videoBidResponse = {
    ...bidResponse,
    mediaType: 'video',
    width: 640,
    height: 480,
    playerWidth: 640,
    playerHeight: 480,
    videoCacheKey: 'vc-key-123'
  };

  const videoBidWon = {
    ...bidWon,
    mediaType: 'video',
    size: '640x480',
    playerWidth: 640,
    playerHeight: 480
  };

  const multiFormatBidRequested = {
    ...bidRequested,
    bids: [{
      ...bidRequested.bids[0],
      mediaTypes: {
        banner: { sizes: [[300, 250]] },
        video: { context: 'outstream', playerSize: [[300, 250]] }
      }
    }]
  };

  // the sent URL comes from refererInfo; is_pl detection keys on the local window location
  function stubHref(getHref) {
    const refererStub = sinon.stub(refererDetection, 'getRefererInfo').callsFake(() => ({ frameLocation: getHref() }));
    const locationStub = sinon.stub(utils, 'getWindowLocation').callsFake(() => ({ href: getHref() }));
    return {
      restore() {
        refererStub.restore();
        locationStub.restore();
      }
    };
  }

  function emitFullAuction(id = AUCTION_ID) {
    const init = id === AUCTION_ID ? auctionInit : { ...auctionInit, auctionId: id };
    const req = id === AUCTION_ID ? bidRequested : {
      ...bidRequested,
      auctionId: id,
      bids: [{ ...bidRequested.bids[0], auctionId: id }]
    };
    events.emit(EVENTS.AUCTION_INIT, init);
    events.emit(EVENTS.BID_REQUESTED, req);
    events.emit(EVENTS.BID_RESPONSE, { ...bidResponse, auctionId: id });
    events.emit(EVENTS.AUCTION_END, { auctionId: id });
  }

  beforeEach(function () {
    clock = sinon.useFakeTimers(new Date('2025-07-25T12:00:00Z').getTime());
    sinon.stub(events, 'getEvents').returns([]);
    adapterManager.enableAnalytics({ provider: 'tercept', options: initOptions });
  });

  afterEach(function () {
    terceptAnalyticsAdapter.disableAnalytics();
    clock.restore();
    events.getEvents.restore();
  });

  // ─── Request timing ───────────────────────────────────────────────────────

  describe('request timing', function () {
    it('does not send synchronously — batch only fires on the next tick after AUCTION_END', function () {
      emitFullAuction();
      // setTimeout(..., 0) is still async; hasn't fired yet without a tick
      expect(server.requests.length).to.equal(0);
      clock.tick(0);
      expect(server.requests.length).to.equal(1);
    });

    it('sends exactly one batch request per auction after AUCTION_END', function () {
      emitFullAuction();
      clock.tick(0);
      expect(server.requests.length).to.equal(1);
    });

    it('sends one request per auction when two auctions run concurrently', function () {
      emitFullAuction('auction-a');
      emitFullAuction('auction-b');
      clock.tick(0);
      expect(server.requests.length).to.equal(2);
    });

    it('respects a custom analyticsBatchTimeout passed in initOptions', function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, analyticsBatchTimeout: 2000 } });

      emitFullAuction();
      clock.tick(1999);
      expect(server.requests.length).to.equal(0);
      clock.tick(1);
      expect(server.requests.length).to.equal(1);
    });
  });

  // ─── Payload structure ────────────────────────────────────────────────────

  describe('payload structure', function () {
    it('has auctionInit, bids and initOptions at top level', function () {
      emitFullAuction();
      clock.tick(0);
      const payload = JSON.parse(server.requests[0].requestBody);
      expect(payload).to.have.all.keys(['auctionInit', 'bids', 'initOptions']);
    });

    it('limits auctionInit.bidderRequests to first entry only', function () {
      emitFullAuction();
      clock.tick(0);
      const { auctionInit: ai } = JSON.parse(server.requests[0].requestBody);
      expect(ai.bidderRequests).to.have.length(1);
      expect(ai.bidderRequests[0].bidderCode).to.equal('appnexus');
    });

    it('attaches host, path and search to auctionInit at send time', function () {
      emitFullAuction();
      clock.tick(0);
      const { auctionInit: ai } = JSON.parse(server.requests[0].requestBody);
      expect(ai.host).to.be.a('string');
      expect(ai.path).to.be.a('string');
      expect(ai).to.have.property('search');
    });

    it('attaches the URL captured at auction start, not the live URL at flush time', function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, analyticsBatchTimeout: 2000 } });

      let href = 'https://example.com/article-1';
      const stub = stubHref(() => href);

      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: 'auction-1' });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested, auctionId: 'auction-1', bids: [{ ...bidRequested.bids[0], auctionId: 'auction-1' }]
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'auction-1' });

      // in-page navigation while auction-1's batch delay is still pending
      href = 'https://example.com/article-2';

      clock.tick(2000);

      const { auctionInit: ai } = JSON.parse(server.requests[0].requestBody);
      expect(ai.path).to.equal('/article-1');

      stub.restore();
    });

    describe('page URL', function () {
      const bidderRefererInfo = { page: 'https://example.com/full/path?q=1', frameLocation: 'https://example.com/full/path?q=1' };
      const initWithRefererInfo = {
        ...auctionInit,
        bidderRequests: [{ ...auctionInit.bidderRequests[0], refererInfo: bidderRefererInfo }]
      };

      afterEach(function () {
        config.resetConfig();
      });

      it('reads host, path and search from refererInfo', function () {
        const ownRefererInfo = { page: 'https://frame.example/page', frameLocation: 'https://frame.example:8080/some/path?q=2' };
        const stub = sinon.stub(refererDetection, 'getRefererInfo').returns(ownRefererInfo);
        try {
          events.emit(EVENTS.AUCTION_INIT, initWithRefererInfo);
          events.emit(EVENTS.BID_REQUESTED, bidRequested);
          events.emit(EVENTS.AUCTION_END, auctionEnd);
          events.emit(EVENTS.BID_WON, bidWon);
          clock.tick(0);
          const { bidWon: bw } = JSON.parse(server.requests[0].requestBody);
          expect(bw).to.include({ host: 'frame.example', path: '/some/path', search: '?q=2' });
          const { auctionInit: ai } = JSON.parse(server.requests[1].requestBody);
          expect(ai).to.include({ host: 'frame.example', path: '/some/path', search: '?q=2' });
        } finally {
          stub.restore();
        }
      });

      it('sends only the origin when transmitPageDetail is denied', function () {
        config.setConfig({ pageDetail: { reduce: true } });
        events.emit(EVENTS.AUCTION_INIT, initWithRefererInfo);
        events.emit(EVENTS.BID_REQUESTED, bidRequested);
        events.emit(EVENTS.AUCTION_END, auctionEnd);
        events.emit(EVENTS.BID_WON, bidWon);
        clock.tick(0);
        const { bidWon: bw } = JSON.parse(server.requests[0].requestBody);
        expect(bw).to.include({ host: window.location.hostname, path: '/', search: '' });
        const { auctionInit: ai } = JSON.parse(server.requests[1].requestBody);
        expect(ai).to.include({ host: window.location.hostname, path: '/', search: '' });
      });

      it('leaves out host, path and search when there is no frame location', function () {
        const stub = sinon.stub(refererDetection, 'getRefererInfo').returns({ frameLocation: null });
        try {
          emitFullAuction();
          clock.tick(0);
          const { auctionInit: ai } = JSON.parse(server.requests[0].requestBody);
          expect(ai).to.not.have.any.keys('host', 'path', 'search');
        } finally {
          stub.restore();
        }
      });

      it('still sets is_pl after an in-page navigation when transmitPageDetail is denied', function () {
        config.setConfig({ pageDetail: { reduce: true } });
        let href = 'https://example.com/article-1';
        const stub = sinon.stub(utils, 'getWindowLocation').callsFake(() => ({ href }));
        try {
          emitFullAuction();
          clock.tick(0);
          href = 'https://example.com/article-2';
          emitFullAuction('auction-2');
          clock.tick(0);
          const p2 = JSON.parse(server.requests[1].requestBody);
          expect(p2.bids[0].is_pl).to.equal(true);
          expect(p2.auctionInit.path).to.equal('/');
        } finally {
          stub.restore();
        }
      });
    });

    it('includes initOptions in the payload', function () {
      emitFullAuction();
      clock.tick(0);
      const payload = JSON.parse(server.requests[0].requestBody);
      expect(payload.initOptions).to.deep.equal(initOptions);
    });

    it('does not include ad, native or adUrl fields in bids', function () {
      emitFullAuction();
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      bids.forEach(bid => {
        expect(bid).not.to.have.property('ad');
        expect(bid).not.to.have.property('native');
        expect(bid).not.to.have.property('adUrl');
      });
    });
  });

  // ─── BID_REQUESTED ────────────────────────────────────────────────────────

  describe('BID_REQUESTED', function () {
    it('adds a bid entry per bid with renderStatus 1 and correct sizes', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].bidId).to.equal(BID_ID);
      expect(bids[0].renderStatus).to.equal(1);
      expect(bids[0].sizes).to.equal('300x250,300x600');
      expect(bids[0].bidderCode).to.equal('appnexus');
      expect(bids[0].requestId).to.equal(BIDDER_REQUEST_ID);
      expect(bids[0].mediaType).to.equal('banner');
      expect(bids[0].videoContext).to.be.null;
    });
  });

  // ─── BID_RESPONSE ─────────────────────────────────────────────────────────

  describe('BID_RESPONSE', function () {
    it('updates bid to renderStatus 2 with response fields', function () {
      emitFullAuction();
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(2);
      expect(bids[0].cpm).to.equal(0.5);
      expect(bids[0].creativeId).to.equal(96846035);
      expect(bids[0].timeToRespond).to.equal(212);
      expect(bids[0].currency).to.equal('USD');
    });
  });

  // ─── BID_TIMEOUT ──────────────────────────────────────────────────────────

  describe('BID_TIMEOUT', function () {
    it('updates bid to renderStatus 3', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_TIMEOUT, [{ auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE }]);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(3);
    });

    it('preserves mediaType set at request time — timeout event must not overwrite it with undefined', function () {
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, adUnits: [videoAdUnit] });
      events.emit(EVENTS.BID_REQUESTED, videoBidRequested);
      events.emit(EVENTS.BID_TIMEOUT, [{ auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE }]);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(3);
      expect(bids[0].mediaType).to.equal('video');
    });
  });

  // ─── NO_BID ───────────────────────────────────────────────────────────────

  describe('NO_BID', function () {
    it('updates bid to renderStatus 5', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.NO_BID, { auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus' });
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(5);
    });

    it('preserves mediaType set at request time — no_bid event must not overwrite it with undefined', function () {
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, adUnits: [videoAdUnit] });
      events.emit(EVENTS.BID_REQUESTED, videoBidRequested);
      events.emit(EVENTS.NO_BID, { auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus' });
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(5);
      expect(bids[0].mediaType).to.equal('video');
    });
  });

  // ─── BID_WON ──────────────────────────────────────────────────────────────

  describe('BID_WON', function () {
    it('sends an immediate win beacon before the batch timer fires', function () {
      emitFullAuction();
      events.emit(EVENTS.BID_WON, bidWon);
      // beacon sent synchronously — no clock tick needed
      expect(server.requests.length).to.equal(1);
      const payload = JSON.parse(server.requests[0].requestBody);
      expect(payload).to.have.property('bidWon');
    });

    it('immediate win beacon contains renderStatus 4 and win fields', function () {
      emitFullAuction();
      events.emit(EVENTS.BID_WON, bidWon);
      const { bidWon: bw } = JSON.parse(server.requests[0].requestBody);
      expect(bw.renderStatus).to.equal(4);
      expect(bw.renderedSize).to.equal('300x250');
      expect(bw.bidId).to.equal(BID_ID);
      expect(bw.auctionId).to.equal(AUCTION_ID);
      expect(bw.cpm).to.equal(0.5);
      expect(bw.host).to.be.a('string');
      expect(bw.path).to.be.a('string');
    });

    it('immediate win beacon maps adserverAdSlot and pbAdSlot', function () {
      emitFullAuction();
      events.emit(EVENTS.BID_WON, bidWon);
      const { bidWon: bw } = JSON.parse(server.requests[0].requestBody);
      expect(bw.adserverAdSlot).to.equal('/1234567/homepage-banner');
      expect(bw.pbAdSlot).to.equal('homepage-banner-pbadslot');
    });

    it('batch payload also carries the bid at renderStatus 4', function () {
      emitFullAuction();
      events.emit(EVENTS.BID_WON, bidWon);
      clock.tick(0);
      // requests[0] = win beacon, requests[1] = batch
      const { bids } = JSON.parse(server.requests[1].requestBody);
      expect(bids[0].renderStatus).to.equal(4);
      expect(bids[0].renderedSize).to.equal('300x250');
      expect(bids[0].host).to.be.a('string');
      expect(bids[0].adserverAdSlot).to.equal('/1234567/homepage-banner');
    });

    it('host in win beacon matches host in auctionInit — same property, no port discrepancy', function () {
      emitFullAuction();
      events.emit(EVENTS.BID_WON, bidWon);
      clock.tick(0);
      const beacon = JSON.parse(server.requests[0].requestBody);
      const batch = JSON.parse(server.requests[1].requestBody);
      expect(beacon.bidWon.host).to.equal(batch.auctionInit.host);
    });

    it('sends win beacon even after the batch timer has already flushed the auction', function () {
      emitFullAuction();
      clock.tick(0); // batch fires, auction deleted from pendingAuctions
      expect(server.requests.length).to.equal(1);

      events.emit(EVENTS.BID_WON, bidWon); // fires after batch timer
      expect(server.requests.length).to.equal(2);
      const { bidWon: bw } = JSON.parse(server.requests[1].requestBody);
      expect(bw.renderStatus).to.equal(4);
      expect(bw.bidId).to.equal(BID_ID);
    });

    it('late BID_WON beacon still resolves adserverAdSlot after batch has flushed', function () {
      emitFullAuction();
      clock.tick(0); // batch flushed — pendingAuctions cleared, adUnitMap must survive
      events.emit(EVENTS.BID_WON, bidWon);
      const { bidWon: bw } = JSON.parse(server.requests[1].requestBody);
      expect(bw.adserverAdSlot).to.equal('/1234567/homepage-banner');
      expect(bw.pbAdSlot).to.equal('homepage-banner-pbadslot');
    });
  });

  // ─── AD_RENDER_SUCCEEDED / AD_RENDER_FAILED (sent as events) ──────────────

  describe('AD_RENDER_SUCCEEDED', function () {
    beforeEach(function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, postAuctionEvents: true } });
    });
    it('sends an adRenderSucceeded event with the batch and leaves the bid status unchanged', function () {
      emitFullAuction();
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, {
        bid: { requestId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, size: '300x250', bidderCode: 'appnexus', cpm: 0.5 }
      });
      clock.tick(0);
      const { bids, events: sent } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(2);
      expect(sent).to.have.length(1);
      expect(sent[0].eventType).to.equal('adRenderSucceeded');
      expect(sent[0].bidId).to.equal(BID_ID);
      expect(sent[0].renderedSize).to.equal('300x250');
      expect(sent[0].eventTimestamp).to.be.a('number');
      expect(sent[0].host).to.be.a('string');
      expect(sent[0].path).to.be.a('string');
    });

    it('maps adserverAdSlot and pbAdSlot on the event', function () {
      emitFullAuction();
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, {
        bid: { requestId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, size: '300x250' }
      });
      clock.tick(0);
      const { events: sent } = JSON.parse(server.requests[0].requestBody);
      expect(sent[0].adserverAdSlot).to.equal('/1234567/homepage-banner');
      expect(sent[0].pbAdSlot).to.equal('homepage-banner-pbadslot');
    });
  });

  describe('AD_RENDER_FAILED', function () {
    beforeEach(function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, postAuctionEvents: true } });
    });
    it('sends an adRenderFailed event with reason and message', function () {
      emitFullAuction();
      events.emit(EVENTS.AD_RENDER_FAILED, {
        bid: { requestId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE },
        reason: 'exception',
        message: 'Cannot read property of undefined'
      });
      clock.tick(0);
      const { bids, events: sent } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(2);
      expect(sent[0].eventType).to.equal('adRenderFailed');
      expect(sent[0].reason).to.equal('exception');
      expect(sent[0].message).to.equal('Cannot read property of undefined');
    });

    it('records a failure that carries no bid', function () {
      emitFullAuction();
      events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'cannotFindAd', message: 'Cannot find ad', adId: 'x' });
      clock.tick(0);
      const { events: sent } = JSON.parse(server.requests[0].requestBody);
      expect(sent[0].eventType).to.equal('adRenderFailed');
      expect(sent[0].reason).to.equal('cannotFindAd');
    });
  });

  // ─── BIDDER_ERROR ─────────────────────────────────────────────────────────

  describe('BIDDER_ERROR', function () {
    it('updates each affected bid to renderStatus 6 with error message', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BIDDER_ERROR, {
        bidderRequest: {
          auctionId: AUCTION_ID,
          bids: [{ bidId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE }]
        },
        error: { message: 'Network error' }
      });
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(6);
      expect(bids[0].status).to.equal('bidError');
      expect(bids[0].error).to.equal('Network error');
      expect(bids[0].adserverAdSlot).to.equal('/1234567/homepage-banner');
    });

    it('handles error as a plain string', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BIDDER_ERROR, {
        bidderRequest: {
          auctionId: AUCTION_ID,
          bids: [{ bidId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE }]
        },
        error: 'timeout'
      });
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].error).to.equal('timeout');
    });

    it('ignores BIDDER_ERROR when bidderRequest is null', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BIDDER_ERROR, { bidderRequest: null, error: 'err' });
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      expect(server.requests.length).to.equal(1);
    });
  });

  // ─── is_pl flag ───────────────────────────────────────────────────────────

  describe('is_pl flag', function () {
    it('sets is_pl true only on the first bid of the first auction', function () {
      emitFullAuction();
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].is_pl).to.equal(true);
    });

    it('sets is_pl false on all other bids in the same auction', function () {
      const bidRequested2 = {
        ...bidRequested,
        bidderRequestId: 'second-req-id',
        bids: [{ ...bidRequested.bids[0], bidId: 'second-bid-id', bidderRequestId: 'second-req-id' }]
      };
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_REQUESTED, bidRequested2);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].is_pl).to.equal(true);
      expect(bids[1].is_pl).to.equal(false);
    });

    it('sets is_pl false on all bids of subsequent auctions', function () {
      emitFullAuction();
      clock.tick(0);

      emitFullAuction('auction-2');
      clock.tick(0);

      const p2 = JSON.parse(server.requests[1].requestBody);
      p2.bids.forEach(bid => expect(bid.is_pl).to.equal(false));
    });

    it('sets is_pl true again after an in-page navigation changes the URL', function () {
      let href = 'https://example.com/article';
      const stub = stubHref(() => href);

      emitFullAuction();
      clock.tick(0);
      const p1 = JSON.parse(server.requests[0].requestBody);
      expect(p1.bids[0].is_pl).to.equal(true);

      href = 'https://example.com/article?slide=2';
      emitFullAuction('auction-2');
      clock.tick(0);
      const p2 = JSON.parse(server.requests[1].requestBody);
      expect(p2.bids[0].is_pl).to.equal(true);

      stub.restore();
    });

    it('does not set is_pl false for a second auction on the same URL after a navigation was already counted', function () {
      let href = 'https://example.com/article';
      const stub = stubHref(() => href);

      emitFullAuction();
      clock.tick(0);

      href = 'https://example.com/article?slide=2';
      emitFullAuction('auction-2');
      clock.tick(0);

      emitFullAuction('auction-3');
      clock.tick(0);
      const p3 = JSON.parse(server.requests[2].requestBody);
      expect(p3.bids[0].is_pl).to.equal(false);

      stub.restore();
    });

    it('captures the page URL at auction start, so a delayed flush is still attributed to the correct page', function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, analyticsBatchTimeout: 2000 } });

      let href = 'https://example.com/article-1';
      const stub = stubHref(() => href);

      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: 'auction-1' });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested,
        auctionId: 'auction-1',
        bids: [{ ...bidRequested.bids[0], auctionId: 'auction-1' }]
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'auction-1' });

      // in-page navigation while auction-1's batch delay is still pending
      href = 'https://example.com/article-2';

      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: 'auction-2' });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested,
        auctionId: 'auction-2',
        bids: [{ ...bidRequested.bids[0], auctionId: 'auction-2' }]
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'auction-2' });

      clock.tick(2000);

      const p1 = JSON.parse(server.requests[0].requestBody);
      const p2 = JSON.parse(server.requests[1].requestBody);
      expect(p1.bids[0].is_pl).to.equal(true);
      expect(p2.bids[0].is_pl).to.equal(true);

      stub.restore();
    });

    it('does not consume the page-load flag when an auction flushes with zero bids', function () {
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: 'empty-auction' });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'empty-auction' });
      clock.tick(0);
      const p1 = JSON.parse(server.requests[0].requestBody);
      expect(p1.bids).to.have.length(0);

      emitFullAuction('auction-with-bids');
      clock.tick(0);
      const p2 = JSON.parse(server.requests[1].requestBody);
      expect(p2.bids[0].is_pl).to.equal(true);
    });

    it('does not let a stale auction rewind the tracked page after a newer auction already flushed', function () {
      let href = 'https://example.com/article-a';
      const stub = stubHref(() => href);

      // auction-1: first auction on page A, flushes immediately
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: 'auction-1' });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested, auctionId: 'auction-1', bids: [{ ...bidRequested.bids[0], auctionId: 'auction-1' }]
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'auction-1' });
      clock.tick(0);

      // auction-2: a second, slower auction started on the same page A — its
      // AUCTION_END is deliberately withheld so it flushes after auction-3
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: 'auction-2' });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested, auctionId: 'auction-2', bids: [{ ...bidRequested.bids[0], auctionId: 'auction-2' }]
      });

      // visitor navigates to page B
      href = 'https://example.com/article-b';

      // auction-3: starts and flushes on page B before auction-2 does
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: 'auction-3' });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested, auctionId: 'auction-3', bids: [{ ...bidRequested.bids[0], auctionId: 'auction-3' }]
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'auction-3' });
      clock.tick(0);

      // auction-2 (page A) finally flushes, after page B was already counted
      events.emit(EVENTS.AUCTION_END, { auctionId: 'auction-2' });
      clock.tick(0);

      const p3 = JSON.parse(server.requests[1].requestBody); // auction-3, page B
      const p2 = JSON.parse(server.requests[2].requestBody); // auction-2, page A, flushed last
      expect(p3.bids[0].is_pl).to.equal(true);
      expect(p2.bids[0].is_pl).to.equal(false);

      // page B must still be the tracked page: another page B auction is not re-counted
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: 'auction-4' });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested, auctionId: 'auction-4', bids: [{ ...bidRequested.bids[0], auctionId: 'auction-4' }]
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'auction-4' });
      clock.tick(0);
      const p4 = JSON.parse(server.requests[3].requestBody);
      expect(p4.bids[0].is_pl).to.equal(false);

      stub.restore();
    });
  });

  // ─── Concurrent auction isolation ─────────────────────────────────────────

  describe('concurrent auction isolation', function () {
    it('keeps bid data separate across overlapping auctions', function () {
      const id1 = 'auction-1';
      const id2 = 'auction-2';

      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: id1 });
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: id2 });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested,
        auctionId: id1,
        bids: [{ ...bidRequested.bids[0], auctionId: id1, bidId: 'bid-1' }]
      });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested,
        auctionId: id2,
        bids: [{ ...bidRequested.bids[0], auctionId: id2, bidId: 'bid-2' }]
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: id1 });
      events.emit(EVENTS.AUCTION_END, { auctionId: id2 });
      clock.tick(0);

      expect(server.requests.length).to.equal(2);
      const p1 = JSON.parse(server.requests[0].requestBody);
      const p2 = JSON.parse(server.requests[1].requestBody);
      expect(p1.auctionInit.auctionId).to.equal(id1);
      expect(p2.auctionInit.auctionId).to.equal(id2);
      expect(p1.bids[0].bidId).to.equal('bid-1');
      expect(p2.bids[0].bidId).to.equal('bid-2');
    });

    it('BID_WON for one auction does not affect bids in another', function () {
      const id1 = 'auction-x';
      const id2 = 'auction-y';

      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: id1 });
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: id2 });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested,
        auctionId: id1,
        bids: [{ ...bidRequested.bids[0], auctionId: id1, bidId: 'bid-x' }]
      });
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested,
        auctionId: id2,
        bids: [{ ...bidRequested.bids[0], auctionId: id2, bidId: 'bid-y' }]
      });
      events.emit(EVENTS.BID_WON, { ...bidWon, auctionId: id1, requestId: 'bid-x' });
      // requests[0] = immediate win beacon for id1
      events.emit(EVENTS.AUCTION_END, { auctionId: id1 });
      events.emit(EVENTS.AUCTION_END, { auctionId: id2 });
      clock.tick(0);
      // requests[1] = batch for id1, requests[2] = batch for id2

      const p1 = JSON.parse(server.requests[1].requestBody);
      const p2 = JSON.parse(server.requests[2].requestBody);
      expect(p1.bids[0].renderStatus).to.equal(4); // won
      expect(p2.bids[0].renderStatus).to.equal(1); // only requested
    });
  });

  // ─── visibilitychange flush ────────────────────────────────────────────────

  describe('visibilitychange flush', function () {
    let beaconStub;

    beforeEach(function () {
      beaconStub = sinon.stub(ajax, 'sendBeacon').returns(true);
    });

    afterEach(function () {
      beaconStub.restore();
      Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
    });

    it('flushes via sendBeacon when page becomes hidden before timer', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.AUCTION_END, auctionEnd);

      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(beaconStub.calledOnce).to.be.true;
      expect(server.requests.length).to.equal(0);
    });

    it('does not double-send via ajax after sendBeacon has already flushed', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.AUCTION_END, auctionEnd);

      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));

      clock.tick(0);
      expect(server.requests.length).to.equal(0);
    });
  });

  // ─── disableAnalytics ─────────────────────────────────────────────────────

  describe('disableAnalytics', function () {
    it('cancels pending timers so no request is sent after disable', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      terceptAnalyticsAdapter.disableAnalytics();
      clock.tick(0);
      expect(server.requests.length).to.equal(0);
    });

    it('clears pendingAuctions so re-enabled adapter starts clean', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      terceptAnalyticsAdapter.disableAnalytics();

      adapterManager.enableAnalytics({ provider: 'tercept', options: initOptions });
      emitFullAuction();
      clock.tick(0);
      // only one request — from the fresh enable, not from before disable
      expect(server.requests.length).to.equal(1);
    });

    it('resets the page-load tracker so re-enabled adapter marks first auction as page load', function () {
      emitFullAuction();
      clock.tick(0);
      const p1 = JSON.parse(server.requests[0].requestBody);
      expect(p1.bids[0].is_pl).to.equal(true);

      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: initOptions });

      emitFullAuction();
      clock.tick(0);
      const p2 = JSON.parse(server.requests[1].requestBody);
      expect(p2.bids[0].is_pl).to.equal(true);
    });
  });

  // ─── adserverAdSlot lookup ────────────────────────────────────────────────

  describe('adserverAdSlot lookup', function () {
    it('returns undefined adserverAdSlot when ad unit has no ortb2Imp', function () {
      const initNoOrtb2 = {
        ...auctionInit,
        auctionId: 'no-ortb2',
        adUnits: [{ ...adUnit, ortb2Imp: undefined }]
      };
      events.emit(EVENTS.AUCTION_INIT, initNoOrtb2);
      events.emit(EVENTS.BID_REQUESTED, {
        ...bidRequested,
        auctionId: 'no-ortb2',
        bids: [{ ...bidRequested.bids[0], auctionId: 'no-ortb2' }]
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: 'no-ortb2' });
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].adserverAdSlot).to.be.undefined;
      expect(bids[0].pbAdSlot).to.be.undefined;
    });

    it('uses correct adUnit per auctionId for slot lookup', function () {
      const id1 = 'slot-auction-1';
      const id2 = 'slot-auction-2';
      const unit1 = { ...adUnit, ortb2Imp: { ext: { data: { adserver: { adslot: '/slot/one' }, pbadslot: 'slot-one' } } } };
      const unit2 = { ...adUnit, ortb2Imp: { ext: { data: { adserver: { adslot: '/slot/two' }, pbadslot: 'slot-two' } } } };

      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: id1, adUnits: [unit1] });
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: id2, adUnits: [unit2] });
      events.emit(EVENTS.BID_WON, { ...bidWon, auctionId: id1, requestId: 'r1' });
      events.emit(EVENTS.BID_WON, { ...bidWon, auctionId: id2, requestId: 'r2' });
      // requests[0],[1] = immediate win beacons for id1, id2
      events.emit(EVENTS.AUCTION_END, { auctionId: id1 });
      events.emit(EVENTS.AUCTION_END, { auctionId: id2 });
      clock.tick(0);
      // requests[2],[3] = batch payloads for id1, id2

      const p1 = JSON.parse(server.requests[2].requestBody);
      const p2 = JSON.parse(server.requests[3].requestBody);
      expect(p1.auctionInit.auctionId).to.equal(id1);
      expect(p2.auctionInit.auctionId).to.equal(id2);
    });
  });

  // ─── Video media type ─────────────────────────────────────────────────────

  describe('video media type', function () {
    it('captures mediaType, videoContext and playerSize-based sizes for a video-only bid', function () {
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, adUnits: [videoAdUnit] });
      events.emit(EVENTS.BID_REQUESTED, videoBidRequested);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].mediaType).to.equal('video');
      expect(bids[0].videoContext).to.equal('instream');
      expect(bids[0].sizes).to.equal('640x480');
    });

    it('does not throw when there is no banner mediaType on the ad unit', function () {
      expect(() => {
        events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, adUnits: [videoAdUnit] });
        events.emit(EVENTS.BID_REQUESTED, videoBidRequested);
        events.emit(EVENTS.AUCTION_END, auctionEnd);
      }).not.to.throw();
    });

    it('captures playerWidth and playerHeight from bid response', function () {
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, adUnits: [videoAdUnit] });
      events.emit(EVENTS.BID_REQUESTED, videoBidRequested);
      events.emit(EVENTS.BID_RESPONSE, videoBidResponse);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].playerWidth).to.equal(640);
      expect(bids[0].playerHeight).to.equal(480);
      expect(bids[0].mediaType).to.equal('video');
    });

    it('captures playerWidth, playerHeight and mediaType in the BID_WON beacon', function () {
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, adUnits: [videoAdUnit] });
      events.emit(EVENTS.BID_REQUESTED, videoBidRequested);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      events.emit(EVENTS.BID_WON, videoBidWon);
      const { bidWon: bw } = JSON.parse(server.requests[0].requestBody);
      expect(bw.playerWidth).to.equal(640);
      expect(bw.playerHeight).to.equal(480);
      expect(bw.mediaType).to.equal('video');
    });

    it('sets mediaType null for multi-format ad units at request time', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, multiFormatBidRequested);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].mediaType).to.be.null;
    });

    it('multi-format bid gets correct mediaType from the bid response', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, multiFormatBidRequested);
      events.emit(EVENTS.BID_RESPONSE, bidResponse); // mediaType: 'banner'
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].mediaType).to.equal('banner');
    });
  });

  // ─── Error resilience ─────────────────────────────────────────────────────

  describe('error resilience', function () {
    it('does not throw when track() receives undefined args', function () {
      expect(() => {
        events.emit(EVENTS.AUCTION_INIT, undefined);
        events.emit(EVENTS.BID_RESPONSE, undefined);
      }).not.to.throw();
    });

    it('ignores BID_WON for an unknown auctionId without throwing', function () {
      expect(() => {
        events.emit(EVENTS.BID_WON, { ...bidWon, auctionId: 'nonexistent' });
      }).not.to.throw();
    });

    it('still flushes other auctions when one auction has unknown events applied', function () {
      emitFullAuction();
      events.emit(EVENTS.BID_RESPONSE, { ...bidResponse, auctionId: 'ghost-auction' });
      clock.tick(0);
      expect(server.requests.length).to.equal(1);
    });
  });
  // ─── timeouts: late answers must not hide them ─────────────────────────────

  describe('late answers after a timeout', function () {
    const timedOut = [{ auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus' }];
    const lateResponse = { ...bidResponse, timeToRespond: 1200, responseTimestamp: 1576823895036 };

    function startAndTimeOut() {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_TIMEOUT, timedOut);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
    }

    function batchBid() {
      const batch = server.requests.map(r => JSON.parse(r.requestBody)).find(b => b.bids);
      return batch.bids.find(b => b.bidId === BID_ID);
    }

    it('keeps status 3 when the late bid is tracked before the batch is sent', function () {
      startAndTimeOut();
      events.emit(EVENTS.BID_RESPONSE, lateResponse);
      clock.tick(0);
      const bid = batchBid();
      expect(bid.renderStatus).to.equal(3);
      expect(bid.cpm).to.be.undefined;
      expect(bid.timeToRespond).to.be.undefined;
    });

    it('keeps status 3 when a late NO_BID is tracked before the batch is sent', function () {
      startAndTimeOut();
      events.emit(EVENTS.NO_BID, { auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus', timeToRespond: 1100 });
      clock.tick(0);
      expect(batchBid().renderStatus).to.equal(3);
    });

    it('keeps status 3 when a late BIDDER_ERROR is tracked before the batch is sent', function () {
      startAndTimeOut();
      events.emit(EVENTS.BIDDER_ERROR, { bidderRequest: bidRequested, error: { timedOut: true } });
      clock.tick(0);
      const bid = batchBid();
      expect(bid.renderStatus).to.equal(3);
      expect(bid.status).to.not.equal('bidError');
    });

    it('keeps status 3 inside a longer analyticsBatchTimeout window', function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, analyticsBatchTimeout: 1500 } });
      startAndTimeOut();
      clock.tick(400);
      events.emit(EVENTS.BID_RESPONSE, lateResponse);
      clock.tick(1100);
      expect(batchBid().renderStatus).to.equal(3);
    });

    it('keeps status 3 with the real 100 ms analytics debounce, when late answers are tracked in the same drain as AUCTION_END', function () {
      const previousDelay = setDebounceDelay(100);
      try {
        startAndTimeOut();
        clock.tick(80);
        events.emit(EVENTS.BID_RESPONSE, lateResponse);
        clock.tick(500);
        expect(batchBid().renderStatus).to.equal(3);
      } finally {
        setDebounceDelay(previousDelay);
      }
    });

    it('does not let an answer tracked after AUCTION_END change a bid that never timed out', function () {
      // e.g. the late bid of a bidder that answered another ad unit in time: Prebid lists no BID_TIMEOUT for it
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      events.emit(EVENTS.BID_RESPONSE, lateResponse);
      clock.tick(0);
      expect(batchBid().renderStatus).to.equal(1);
    });

    it('still records answers tracked before AUCTION_END', function () {
      emitFullAuction();
      clock.tick(0);
      expect(batchBid().renderStatus).to.equal(2);
    });

    it('still sends the bidWon request for a timed-out bid that later wins, and keeps it a timeout in the batch', function () {
      startAndTimeOut();
      events.emit(EVENTS.BID_RESPONSE, lateResponse);
      events.emit(EVENTS.BID_WON, bidWon);
      clock.tick(0);
      const won = server.requests.map(r => JSON.parse(r.requestBody)).find(b => b.bidWon);
      expect(won.bidWon.renderStatus).to.equal(4);
      expect(won.bidWon.bidId).to.equal(BID_ID);
      expect(batchBid().renderStatus).to.equal(3);
    });

    it('reports adapter version v2.4.0', function () {
      emitFullAuction();
      clock.tick(0);
      expect(server.requests[0].url).to.include('terceptAnalyticsVersion=v2.4.0');
    });
  });

  // ─── page hide (Prebid flushOnPageHide) ──────────────────────────────────

  describe('page hide', function () {
    let beaconStub;

    beforeEach(function () {
      beaconStub = sinon.stub(ajax, 'sendBeacon').returns(true);
    });

    afterEach(function () {
      beaconStub.restore();
    });

    it('tracks the events still queued in Prebid before flushing, so the beacon carries the timeout', function () {
      const previousDelay = setDebounceDelay(100);
      try {
        events.emit(EVENTS.AUCTION_INIT, auctionInit);
        events.emit(EVENTS.BID_REQUESTED, bidRequested);
        events.emit(EVENTS.BID_TIMEOUT, [{ auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus' }]);
        events.emit(EVENTS.AUCTION_END, auctionEnd);
        // nothing has reached track() yet: the debounce has not fired
        window.dispatchEvent(new Event('pagehide'));
        expect(beaconStub.calledOnce).to.be.true;
        const blob = beaconStub.firstCall.args[1];
        return blob.text().then(text => {
          const { bids } = JSON.parse(text);
          expect(bids[0].renderStatus).to.equal(3);
          clock.tick(500);
          expect(server.requests.length).to.equal(0);
        });
      } finally {
        setDebounceDelay(previousDelay);
      }
    });

    it('sends the batch as a normal request, once, when sendBeacon refuses it', function () {
      beaconStub.callsFake(() => false);
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      window.dispatchEvent(new Event('pagehide'));
      expect(beaconStub.calledOnce).to.be.true;
      expect(server.requests.length).to.equal(1);
      expect(server.requests[0].fetch.request.keepalive).to.equal(false);
      expect(JSON.parse(server.requests[0].requestBody).auctionInit.auctionId).to.equal(AUCTION_ID);
      clock.tick(500);
      expect(server.requests.length).to.equal(1);
    });
  });
  // ─── post-auction events (late answers, renders) ──────────────────────────

  // standalone events are sent from a background task with sendBeacon; run the task at once and capture the beacons.
  // Like the browser's, the beacon refuses bodies over 64 KB
  function stubEventTransport() {
    const background = sinon.stub(utils, 'runBackgroundTask').callsFake(task => task());
    const beacon = sinon.stub(ajax, 'sendBeacon').callsFake((url, blob) => blob.size <= 64 * 1024);
    const payloads = () => Promise.all(beacon.getCalls().filter(c => c.returnValue).map(c => c.args[1].text().then(JSON.parse)));
    return { background, beacon, payloads, restore: () => { background.restore(); beacon.restore(); } };
  }

  describe('post-auction events', function () {
    const timedOut = [{ auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus' }];
    const lateResponse = { ...bidResponse, timeToRespond: 1200, responseTimestamp: 1576823895036 };
    const lateNoBid = { auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus', bidderRequestId: BIDDER_REQUEST_ID, timeToRespond: 1100 };
    const bodies = () => server.requests.map(r => JSON.parse(r.requestBody));
    let transport;

    beforeEach(function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, postAuctionEvents: true } });
      transport = stubEventTransport();
    });

    afterEach(function () {
      transport.restore();
    });

    function flushedAuction() {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_TIMEOUT, timedOut);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      clock.tick(0); // batch sent
    }

    it('sends a late answer tracked before the batch with that batch, as a lateBidResponse event', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_TIMEOUT, timedOut);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      events.emit(EVENTS.BID_RESPONSE, lateResponse);
      clock.tick(0);
      expect(server.requests.length).to.equal(1);
      const { bids, events: sent } = bodies()[0];
      expect(bids[0].renderStatus).to.equal(3);
      expect(sent).to.have.length(1);
      expect(sent[0]).to.include({ eventType: 'lateBidResponse', bidId: BID_ID, requestId: BIDDER_REQUEST_ID, bidderCode: 'appnexus', cpm: 0.5, timeToRespond: 1200 });
    });

    it('sends auction batches without keepalive, keeps keepalive on the small win request, and adds no events to it', function () {
      flushedAuction();
      events.emit(EVENTS.NO_BID, lateNoBid);
      events.emit(EVENTS.BID_WON, bidWon);
      expect(server.requests.length).to.equal(2);
      const [batch, win] = server.requests;
      expect(JSON.parse(batch.requestBody).auctionInit).to.exist;
      expect(batch.fetch.request.keepalive).to.equal(false);
      expect(JSON.parse(win.requestBody).bidWon).to.exist;
      expect(win.fetch.request.keepalive).to.equal(true);
      expect(JSON.parse(win.requestBody).events).to.be.undefined;
      expect(transport.beacon.called).to.be.false;
    });

    it('lets a late answer for an already sent auction ride on the next auction batch', function () {
      flushedAuction();
      events.emit(EVENTS.NO_BID, lateNoBid);
      emitFullAuction('auction-2');
      clock.tick(0);
      expect(server.requests.length).to.equal(2);
      const next = bodies()[1];
      expect(next.auctionInit.auctionId).to.equal('auction-2');
      expect(next.events.map(e => e.eventType)).to.deep.equal(['lateNoBid']);
      expect(next.events[0]).to.include({ bidId: BID_ID, requestId: BIDDER_REQUEST_ID, timeToRespond: 1100 });
      clock.tick(10000);
      expect(transport.beacon.called).to.be.false;
    });

    it('records a late BIDDER_ERROR as a lateBidderError event per bid', async function () {
      flushedAuction();
      events.emit(EVENTS.BIDDER_ERROR, { bidderRequest: bidRequested, error: { message: 'timed out' } });
      clock.tick(10000);
      const [payload] = await transport.payloads();
      expect(payload.events[0]).to.include({ eventType: 'lateBidderError', bidId: BID_ID, status: 'bidError', error: 'timed out' });
    });

    it('sends events on their own after maxWait, from a background task, with sendBeacon', async function () {
      flushedAuction();
      events.emit(EVENTS.BID_RESPONSE, lateResponse);
      clock.tick(9999);
      expect(transport.beacon.called).to.be.false;
      clock.tick(1);
      expect(transport.background.calledOnce).to.be.true;
      expect(transport.beacon.calledOnce).to.be.true;
      expect(transport.beacon.firstCall.args[0]).to.include('terceptAnalyticsVersion=v2.4.0');
      const [payload] = await transport.payloads();
      expect(payload.auctionInit).to.be.undefined;
      expect(payload.bidWon).to.be.undefined;
      expect(payload.initOptions.pubKey).to.equal(initOptions.pubKey);
      expect(payload.events[0].eventType).to.equal('lateBidResponse');
      expect(server.requests.length).to.equal(1);
    });

    it('schedules one background send when 25 events are waiting, 25 per request', async function () {
      flushedAuction();
      for (let i = 0; i < 26; i++) {
        events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'noAd', message: 'm' + i });
      }
      expect(transport.background.callCount).to.equal(1);
      clock.tick(10000);
      const sent = await transport.payloads();
      expect(sent.map(p => p.events.length)).to.deep.equal([25, 1]);
    });

    it('splits events sent on their own so that each beacon fits in 64 KB, and sends every event once', async function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, postAuctionEvents: { perRequest: 100 } } });
      flushedAuction();
      const message = 'x'.repeat(1000);
      for (let i = 0; i < 100; i++) {
        events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'noAd', message: i + message });
      }
      const calls = transport.beacon.getCalls();
      expect(calls.length).to.be.above(1);
      calls.forEach(call => {
        expect(call.args[1].size).to.be.at.most(64 * 1024);
        expect(call.returnValue).to.be.true;
      });
      const sent = (await transport.payloads()).flatMap(p => p.events);
      expect(sent.map(e => parseInt(e.message, 10))).to.deep.equal([...Array(100).keys()]);
      expect(server.requests.length).to.equal(1); // only the auction batch
    });

    it('sends an event too large for a beacon as a normal request', function () {
      flushedAuction();
      events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'noAd', message: 'x'.repeat(70 * 1024) });
      clock.tick(10000);
      expect(transport.beacon.calledOnce).to.be.true;
      expect(transport.beacon.firstCall.returnValue).to.be.false;
      expect(server.requests.length).to.equal(2);
      expect(server.requests[1].fetch.request.keepalive).to.equal(false);
      expect(bodies()[1].events[0].message).to.have.length(70 * 1024);
    });

    // auction-2 with a bid that JSON cannot hold (a circular meta), so its batch cannot be serialized; not flushed yet
    function unserializableAuction() {
      const id = 'auction-2';
      const meta = {};
      meta.self = meta;
      events.emit(EVENTS.AUCTION_INIT, { ...auctionInit, auctionId: id });
      events.emit(EVENTS.BID_REQUESTED, { ...bidRequested, auctionId: id, bids: [{ ...bidRequested.bids[0], auctionId: id }] });
      events.emit(EVENTS.BID_RESPONSE, { ...bidResponse, auctionId: id, meta });
      events.emit(EVENTS.AUCTION_END, { auctionId: id });
    }

    it('drops an event that cannot be serialized when it is recorded, and still sends the others', async function () {
      flushedAuction();
      const error = {};
      error.self = error;
      events.emit(EVENTS.BIDDER_ERROR, { bidderRequest: bidRequested, error });
      events.emit(EVENTS.NO_BID, lateNoBid);
      expect(() => clock.tick(10000)).to.not.throw();
      expect(transport.beacon.calledOnce).to.be.true;
      const [payload] = await transport.payloads();
      expect(payload.events.map(e => e.eventType)).to.deep.equal(['lateNoBid']);
    });

    it('does not send an auction batch that cannot be serialized, and sends the events that would have ridden on it on their own', async function () {
      flushedAuction();
      events.emit(EVENTS.NO_BID, lateNoBid);
      unserializableAuction();
      expect(() => clock.tick(0)).to.not.throw();
      expect(server.requests.length).to.equal(1); // the first auction only
      expect(transport.beacon.calledOnce).to.be.true;
      const [payload] = await transport.payloads();
      expect(payload.events.map(e => e.eventType)).to.deep.equal(['lateNoBid']);
      clock.tick(60000);
      expect(server.requests.length).to.equal(1);
      expect(transport.beacon.calledOnce).to.be.true;
    });

    it('still sends buffered events on page hide when a pending batch cannot be serialized', async function () {
      flushedAuction();
      events.emit(EVENTS.NO_BID, lateNoBid);
      unserializableAuction();
      window.dispatchEvent(new Event('pagehide'));
      expect(transport.beacon.calledOnce).to.be.true;
      const [payload] = await transport.payloads();
      expect(payload.events.map(e => e.eventType)).to.deep.equal(['lateNoBid']);
      clock.tick(60000);
      expect(server.requests.length).to.equal(1);
      expect(transport.beacon.calledOnce).to.be.true;
    });

    it('sends events as a normal request, once, when sendBeacon refuses them', function () {
      transport.beacon.callsFake(() => false);
      flushedAuction();
      events.emit(EVENTS.NO_BID, lateNoBid);
      clock.tick(10000);
      expect(transport.beacon.calledOnce).to.be.true;
      expect(server.requests.length).to.equal(2);
      expect(bodies()[1].events.map(e => e.eventType)).to.deep.equal(['lateNoBid']);
      clock.tick(60000);
      window.dispatchEvent(new Event('pagehide'));
      expect(transport.beacon.calledOnce).to.be.true;
      expect(server.requests.length).to.equal(2);
    });

    it('ignores answers for auctions it never saw', function () {
      events.emit(EVENTS.BID_RESPONSE, { ...lateResponse, auctionId: 'unknown-auction' });
      clock.tick(10000);
      expect(server.requests.length).to.equal(0);
      expect(transport.beacon.called).to.be.false;
    });

    it('sends buffered events with sendBeacon when the page is hidden, without waiting for maxWait', async function () {
      flushedAuction();
      events.emit(EVENTS.NO_BID, lateNoBid);
      window.dispatchEvent(new Event('pagehide'));
      expect(transport.beacon.calledOnce).to.be.true;
      const [payload] = await transport.payloads();
      expect(payload.events[0].eventType).to.equal('lateNoBid');
      clock.tick(10000);
      expect(transport.beacon.calledOnce).to.be.true;
    });

    it('drops buffered events and the timer when analytics is disabled', function () {
      flushedAuction();
      events.emit(EVENTS.NO_BID, lateNoBid);
      terceptAnalyticsAdapter.disableAnalytics();
      clock.tick(10000);
      expect(server.requests.length).to.equal(1);
      expect(transport.beacon.called).to.be.false;
    });
  });

  // ─── render results without render events (unchanged behaviour) ──────────

  describe('render results when render events are off', function () {
    it('records AD_RENDER_SUCCEEDED on the bid in the batch, as before', function () {
      emitFullAuction();
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, {
        bid: { requestId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, size: '300x250' }
      });
      clock.tick(0);
      const { bids, events: sent } = JSON.parse(server.requests[0].requestBody);
      expect(sent).to.be.undefined;
      expect(bids[0].renderStatus).to.equal(7);
      expect(bids[0].renderTimestamp).to.be.a('number');
      expect(bids[0].renderedSize).to.equal('300x250');
      expect(bids[0].adserverAdSlot).to.equal('/1234567/homepage-banner');
    });

    it('records AD_RENDER_FAILED on the bid in the batch, as before', function () {
      emitFullAuction();
      events.emit(EVENTS.AD_RENDER_FAILED, {
        bid: { requestId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE },
        reason: 'exception',
        message: 'Cannot read property of undefined'
      });
      clock.tick(0);
      const { bids } = JSON.parse(server.requests[0].requestBody);
      expect(bids[0].renderStatus).to.equal(8);
      expect(bids[0].reason).to.equal('exception');
      expect(bids[0].message).to.equal('Cannot read property of undefined');
    });

    it('still records render results on the bid with postAuctionEvents set but renders: false', function () {
      terceptAnalyticsAdapter.disableAnalytics();
      adapterManager.enableAnalytics({ provider: 'tercept', options: { ...initOptions, postAuctionEvents: { renders: false } } });
      emitFullAuction();
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, { bid: { requestId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, size: '300x250' } });
      clock.tick(0);
      expect(JSON.parse(server.requests[0].requestBody).bids[0].renderStatus).to.equal(7);
    });

    it('keeps a timed-out bid at 3 even when a render result arrives', function () {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_TIMEOUT, [{ auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus' }]);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, { bid: { requestId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE } });
      clock.tick(0);
      expect(JSON.parse(server.requests[0].requestBody).bids[0].renderStatus).to.equal(3);
    });
  });

  // ─── initOptions.postAuctionEvents ────────────────────────────────────────

  describe('postAuctionEvents option', function () {
    const timedOut = [{ auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus' }];
    const lateResponse = { ...bidResponse, timeToRespond: 1200 };
    const renderOk = { bid: { requestId: BID_ID, auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, size: '300x250' } };
    const bodies = () => server.requests.map(r => JSON.parse(r.requestBody));
    const eventTypes = () => bodies().flatMap(b => b.events || []).map(e => e.eventType);
    let transport;

    beforeEach(function () {
      transport = stubEventTransport();
    });

    afterEach(function () {
      transport.restore();
    });

    function enableWith(postAuctionEvents) {
      terceptAnalyticsAdapter.disableAnalytics();
      const options = { ...initOptions };
      if (postAuctionEvents !== undefined) options.postAuctionEvents = postAuctionEvents;
      adapterManager.enableAnalytics({ provider: 'tercept', options });
    }

    // a timed-out bid answers late, then a render result arrives; returns after the batch was sent
    function lateAnswerAndRender() {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_TIMEOUT, timedOut);
      events.emit(EVENTS.AUCTION_END, auctionEnd);
      events.emit(EVENTS.BID_RESPONSE, lateResponse);
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, renderOk);
      clock.tick(0);
    }

    function afterAuction(postAuctionEvents) {
      enableWith(postAuctionEvents);
      emitFullAuction();
      clock.tick(0);
    }

    it('is off when not set: no events, timeouts still kept', function () {
      enableWith(undefined);
      lateAnswerAndRender();
      clock.tick(60000);
      expect(server.requests.length).to.equal(1);
      expect(bodies()[0].events).to.be.undefined;
      expect(bodies()[0].bids[0].renderStatus).to.equal(3);
      expect(transport.beacon.called).to.be.false;
    });

    it('is off for false and for enabled: false', function () {
      [false, { enabled: false, lateAnswers: true, renders: true }].forEach(option => {
        server.requests.length = 0;
        enableWith(option);
        lateAnswerAndRender();
        clock.tick(60000);
        expect(eventTypes(), JSON.stringify(option)).to.deep.equal([]);
      });
      expect(transport.beacon.called).to.be.false;
    });

    it('true turns on late answers and renders', function () {
      enableWith(true);
      lateAnswerAndRender();
      expect(eventTypes()).to.deep.equal(['lateBidResponse', 'adRenderSucceeded']);
    });

    it('renders: false keeps late answers only', function () {
      enableWith({ renders: false });
      lateAnswerAndRender();
      expect(eventTypes()).to.deep.equal(['lateBidResponse']);
    });

    it('lateAnswers: false keeps renders only', function () {
      enableWith({ lateAnswers: false });
      lateAnswerAndRender();
      events.emit(EVENTS.NO_BID, { auctionId: AUCTION_ID, bidId: BID_ID, adUnitCode: AD_UNIT_CODE, bidder: 'appnexus' });
      events.emit(EVENTS.BIDDER_ERROR, { bidderRequest: bidRequested, error: 'x' });
      clock.tick(60000);
      expect(eventTypes()).to.deep.equal(['adRenderSucceeded']);
      expect(transport.beacon.called).to.be.false;
    });

    it('maxWait sets how long events wait before they are sent on their own', function () {
      afterAuction({ maxWait: 3000 });
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, renderOk);
      clock.tick(2999);
      expect(transport.beacon.called).to.be.false;
      clock.tick(1);
      expect(transport.beacon.calledOnce).to.be.true;
    });

    it('perRequest sets the batch size and the send threshold', async function () {
      afterAuction({ perRequest: 12 });
      for (let i = 0; i < 13; i++) events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'noAd', message: 'm' + i });
      expect(transport.beacon.calledOnce).to.be.true;
      const [payload] = await transport.payloads();
      expect(payload.events).to.have.length(12);
    });

    it('raises perRequest below 10 to 10, so events never go one request each', async function () {
      afterAuction({ perRequest: 1 });
      for (let i = 0; i < 9; i++) events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'noAd', message: 'm' + i });
      expect(transport.beacon.called).to.be.false;
      events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'noAd', message: 'm9' });
      expect(transport.beacon.calledOnce).to.be.true;
      const [payload] = await transport.payloads();
      expect(payload.events).to.have.length(10);
    });

    it('caps perRequest at 100', async function () {
      afterAuction({ perRequest: 500 });
      for (let i = 0; i < 100; i++) events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'noAd', message: 'm' + i });
      expect(transport.beacon.calledOnce).to.be.true;
      const [payload] = await transport.payloads();
      expect(payload.events).to.have.length(100);
    });

    it('falls back to the defaults for invalid timings', function () {
      afterAuction({ maxWait: -1, perRequest: 0 });
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, renderOk);
      clock.tick(9999);
      expect(transport.beacon.called).to.be.false;
      clock.tick(1);
      expect(transport.beacon.calledOnce).to.be.true;
    });
  });
});
