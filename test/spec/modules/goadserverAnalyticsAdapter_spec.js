import { expect } from 'chai';
import goadserverAnalytics, { MAX_BODY_SIZE } from 'modules/goadserverAnalyticsAdapter.js';
import { setDebounceDelay } from 'libraries/analyticsAdapter/AnalyticsAdapter.js';
import adapterManager from 'src/adapterManager.js';
import { EVENTS } from 'src/constants.js';
import * as events from 'src/events.js';
import * as utils from 'src/utils.js';
import { getRefererInfo } from 'src/refererDetection.js';
import { activityParams } from 'src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from 'src/activities/modules.js';
import { server } from 'test/mocks/xhr.js';

const HOST = 'ads.example.com';
const TOKEN = 'pub-token-1';
const ENDPOINT = `https://${HOST}/openrtb2/analytics`;
const NOW = 1700000000000;
const AUCTION = 'auction-1';

const bid = (extra = {}) => ({
  auctionId: AUCTION,
  adUnitCode: 'div-1',
  bidderCode: 'appnexus',
  bidder: 'appnexus',
  requestId: 'bid-1',
  adId: 'ad-1',
  cpm: 1.25,
  currency: 'USD',
  mediaType: 'banner',
  creativeId: 'cr-1',
  width: 300,
  height: 250,
  size: '300x250',
  timeToRespond: 187.4,
  ...extra
});

const bidRequest = (bidId, adUnitCode = 'div-1') => ({ bidId, adUnitCode, auctionId: AUCTION, bidder: 'appnexus' });

function enable(options = { host: HOST, token: TOKEN }) {
  goadserverAnalytics.enableAnalytics({ provider: 'goadserver', options });
}

const bodies = () => server.requests.map((r) => JSON.parse(r.requestBody));
const sentEvents = () => bodies().flatMap((b) => b.events);

describe('goadserverAnalyticsAdapter', function () {
  let clock, sandbox, debounce, holdTasks, heldTasks;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers({ now: NOW });
    sandbox.stub(events, 'getEvents').returns([]);
    holdTasks = false;
    heldTasks = [];
    sandbox.stub(utils, 'runBackgroundTask').callsFake((task) => {
      if (holdTasks) heldTasks.push(task); else task();
    });
    sandbox.stub(utils, 'logError');
    debounce = setDebounceDelay(0);
  });

  afterEach(function () {
    if (goadserverAnalytics.enabled) goadserverAnalytics.disableAnalytics();
    setDebounceDelay(debounce);
    sandbox.restore();
  });

  it('registers as the goadserver analytics provider', function () {
    expect(adapterManager.getAnalyticsAdapter('goadserver').adapter).to.equal(goadserverAnalytics);
  });

  it('does not enable without a host or a token', function () {
    goadserverAnalytics.enableAnalytics({ provider: 'goadserver' });
    expect(goadserverAnalytics.enabled).to.be.false;
    for (const options of [{}, { token: TOKEN }, { host: '', token: TOKEN }, { host: HOST }, { host: HOST, token: '' }, { host: HOST, token: 42 }]) {
      enable(options);
      expect(goadserverAnalytics.enabled).to.be.false;
    }
    sinon.assert.callCount(utils.logError, 7);
    events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION });
    expect(server.requests).to.have.length(0);
  });

  it('posts text/plain with keepalive to https://{host}/openrtb2/analytics, with the token and page host', function () {
    enable();
    events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION });
    expect(server.requests).to.have.length(1);
    const request = server.requests[0];
    expect(request.url).to.equal(ENDPOINT);
    expect(request.method).to.equal('POST');
    expect(request.requestHeaders['Content-Type']).to.equal('text/plain');
    expect(request.fetch.request.keepalive).to.be.true;
    expect(request.withCredentials).to.be.false;
    const domain = getRefererInfo(activityParams(MODULE_TYPE_ANALYTICS, 'goadserver')).domain || '';
    expect(JSON.parse(request.requestBody)).to.deep.equal({
      token: TOKEN,
      host: domain.replace(/:\d+$/, ''),
      events: [{ eventType: 'auctionEnd', timestamp: NOW, auctionId: AUCTION }]
    });
  });

  it('maps each event type to the payload, omitting absent fields', function () {
    enable();
    events.emit(EVENTS.AUCTION_INIT, { auctionId: AUCTION, timestamp: 1, adUnits: [] });
    events.emit(EVENTS.BID_REQUESTED, { auctionId: AUCTION, bidderCode: 'appnexus', bids: [bidRequest('bid-1')] });
    events.emit(EVENTS.BID_RESPONSE, bid());
    events.emit(EVENTS.BID_TIMEOUT, [bidRequest('bid-2', 'div-2')]);
    events.emit(EVENTS.BID_WON, bid({ status: 'rendered', size: undefined, timeToRespond: undefined, creativeId: '' }));
    events.emit(EVENTS.NO_BID, bidRequest('bid-3'));
    events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION });
    expect(server.requests).to.have.length(1);
    const ids = { auctionId: AUCTION, adUnitCode: 'div-1', bidder: 'appnexus' };
    expect(sentEvents()).to.deep.equal([
      { eventType: 'auctionInit', timestamp: NOW, auctionId: AUCTION },
      { eventType: 'bidRequested', timestamp: NOW, ...ids, bidId: 'bid-1' },
      {
        eventType: 'bidResponse',
        timestamp: NOW,
        ...ids,
        bidId: 'bid-1',
        cpm: 1.25,
        currency: 'USD',
        mediaType: 'banner',
        creativeId: 'cr-1',
        size: '300x250',
        timeToRespond: 187
      },
      { eventType: 'bidTimeout', timestamp: NOW, auctionId: AUCTION, adUnitCode: 'div-2', bidder: 'appnexus', bidId: 'bid-2' },
      {
        eventType: 'bidWon',
        timestamp: NOW,
        ...ids,
        bidId: 'bid-1',
        cpm: 1.25,
        currency: 'USD',
        mediaType: 'banner',
        size: '300x250',
        status: 'rendered'
      },
      { eventType: 'auctionEnd', timestamp: NOW, auctionId: AUCTION }
    ]);
  });

  it('sends one bidRequested event per bid of the bidder request', function () {
    enable();
    events.emit(EVENTS.BID_REQUESTED, {
      auctionId: AUCTION,
      bidderCode: 'rubicon',
      bids: [bidRequest('b1', 'div-1'), bidRequest('b2', 'div-2'), { bidId: 'b3', adUnitCode: 'div-3' }]
    });
    events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION });
    expect(sentEvents().filter((e) => e.eventType === 'bidRequested')).to.deep.equal([
      { eventType: 'bidRequested', timestamp: NOW, auctionId: AUCTION, adUnitCode: 'div-1', bidder: 'rubicon', bidId: 'b1' },
      { eventType: 'bidRequested', timestamp: NOW, auctionId: AUCTION, adUnitCode: 'div-2', bidder: 'rubicon', bidId: 'b2' },
      { eventType: 'bidRequested', timestamp: NOW, auctionId: AUCTION, adUnitCode: 'div-3', bidder: 'rubicon', bidId: 'b3' }
    ]);
  });

  it('sends one bidTimeout event per timed-out bid', function () {
    enable();
    events.emit(EVENTS.BID_TIMEOUT, [bidRequest('b1', 'div-1'), { ...bidRequest('b2', 'div-2'), bidder: 'ix' }]);
    events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION });
    expect(sentEvents().filter((e) => e.eventType === 'bidTimeout')).to.deep.equal([
      { eventType: 'bidTimeout', timestamp: NOW, auctionId: AUCTION, adUnitCode: 'div-1', bidder: 'appnexus', bidId: 'b1' },
      { eventType: 'bidTimeout', timestamp: NOW, auctionId: AUCTION, adUnitCode: 'div-2', bidder: 'ix', bidId: 'b2' }
    ]);
  });

  it('sends on auctionEnd at once, without waiting for the flush interval', function () {
    enable();
    events.emit(EVENTS.BID_RESPONSE, bid());
    expect(server.requests).to.have.length(0);
    events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION });
    expect(server.requests).to.have.length(1);
    expect(sentEvents().map((e) => e.eventType)).to.deep.equal(['bidResponse', 'auctionEnd']);
    clock.tick(10000);
    expect(server.requests).to.have.length(1);
  });

  it('sends other events after the flush interval, 5000 ms by default', function () {
    enable();
    events.emit(EVENTS.BID_RESPONSE, bid());
    clock.tick(4999);
    events.emit(EVENTS.BID_WON, bid());
    expect(server.requests).to.have.length(0);
    clock.tick(1);
    expect(server.requests).to.have.length(1);
    expect(sentEvents().map((e) => e.eventType)).to.deep.equal(['bidResponse', 'bidWon']);
  });

  it('takes the flush interval from the options', function () {
    enable({ host: HOST, token: TOKEN, flushInterval: 1000 });
    events.emit(EVENTS.BID_RESPONSE, bid());
    clock.tick(999);
    expect(server.requests).to.have.length(0);
    clock.tick(1);
    expect(server.requests).to.have.length(1);
  });

  it('splits a queue of more than 500 events into requests of at most 500', function () {
    enable();
    const bids = Array.from({ length: 1200 }, (_, i) => ({ bidId: String(i), adUnitCode: 'd' }));
    events.emit(EVENTS.BID_REQUESTED, { auctionId: 'a', bidderCode: 'b', bids });
    events.emit(EVENTS.AUCTION_END, { auctionId: 'a' });
    expect(bodies().map((b) => b.events.length)).to.deep.equal([500, 500, 201]);
    expect(bodies().every((b) => b.token === TOKEN)).to.be.true;
    expect(sentEvents().slice(0, 1200).map((e) => e.bidId)).to.deep.equal(bids.map((b) => b.bidId));
  });

  it('keeps each request body under the keepalive size limit', function () {
    enable();
    const adUnitCode = 'x'.repeat(1000);
    events.emit(EVENTS.BID_REQUESTED, { auctionId: 'a', bidderCode: 'b', bids: Array.from({ length: 200 }, (_, i) => ({ bidId: String(i), adUnitCode })) });
    events.emit(EVENTS.AUCTION_END, { auctionId: 'a' });
    expect(server.requests.length).to.be.greaterThan(1);
    server.requests.forEach((r) => expect(r.requestBody.length).to.be.at.most(MAX_BODY_SIZE + 200));
    expect(sentEvents()).to.have.length(201);
    server.requests.forEach((r) => expect(r.fetch.request.keepalive).to.be.true);
  });

  it('sends queued events with keepalive when the page is hidden, before the flush interval', function () {
    enable();
    events.emit(EVENTS.BID_RESPONSE, bid());
    window.dispatchEvent(new Event('pagehide'));
    expect(server.requests).to.have.length(1);
    expect(server.requests[0].fetch.request.keepalive).to.be.true;
    expect(sentEvents().map((e) => e.eventType)).to.deep.equal(['bidResponse']);
    clock.tick(5000);
    expect(server.requests).to.have.length(1);
  });

  it('sends on page hide the events whose background send has not run yet, and only once', function () {
    enable();
    holdTasks = true;
    events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION });
    expect(server.requests).to.have.length(0);
    window.dispatchEvent(new Event('pagehide'));
    expect(server.requests).to.have.length(1);
    heldTasks.forEach((task) => task());
    expect(server.requests).to.have.length(1);
  });

  it('disableAnalytics drops queued events, the timer and the options', function () {
    enable();
    events.emit(EVENTS.BID_RESPONSE, bid());
    goadserverAnalytics.disableAnalytics();
    expect(goadserverAnalytics.enabled).to.be.false;
    clock.tick(5000);
    window.dispatchEvent(new Event('pagehide'));
    expect(server.requests).to.have.length(0);

    enable({ host: 'other.example.com', token: 'token-2' });
    events.emit(EVENTS.AUCTION_END, { auctionId: 'auction-2' });
    expect(server.requests).to.have.length(1);
    expect(server.requests[0].url).to.equal('https://other.example.com/openrtb2/analytics');
    expect(bodies()[0].token).to.equal('token-2');
    expect(sentEvents()).to.deep.equal([{ eventType: 'auctionEnd', timestamp: NOW + 5000, auctionId: 'auction-2' }]);
  });
});
