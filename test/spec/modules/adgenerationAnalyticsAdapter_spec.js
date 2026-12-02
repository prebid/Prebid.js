import adapterManager, {
  gdprDataHandler,
  uspDataHandler,
  gppDataHandler,
  coppaDataHandler,
} from '../../../src/adapterManager.js';
import adgAnalyticsAdapter, {
  locals,
  fnv1a32,
  isSampled,
  isAllowedEndpoint,
  isValidConfigUrl,
  buildEnvelope,
  buildSendUrl,
  flush,
  dep,
} from '../../../modules/adgenerationAnalyticsAdapter.js';
import { expect } from 'chai';
import * as events from '../../../src/events.js';
import * as utils from '../../../src/utils.js';
import { EVENTS } from '../../../src/constants.js';
import { server } from '../../mocks/xhr.js';
import { setDebounceDelay } from '../../../libraries/analyticsAdapter/AnalyticsAdapter.js';
import { GDPR_ACPIDS } from '../../../src/consentHandler.js';
import { MODULE_TYPE_ANALYTICS } from '../../../src/activities/modules.js';

const PROVIDER_CODE = 'adgeneration';
const ENDPOINT = 'https://d.socdm.com/adgen/analytics';
const CUSTOM_ENDPOINT = 'https://api-test.scaleout.jp/adgen/analytics';
const CONFIG_URL = 'https://config.example.com/prebid/analytics/config-v1.json';
const DEFAULT_CONFIG_URL = 'https://i.socdm.com/sdk/prebid/analytics/config-v1.json';

// The base debounce is 0 in tests (test/mocks/analyticsStub.js), so events reach track synchronously.
const BATCH_DELAY = 1000;

const AUCTION_ID = 'test-auction-id';
const AD_UNIT_CODE = 'div-gpt-ad-1';
const AD_UNIT_CODE_2 = 'div-gpt-ad-2';
const AD_ID = 'test-ad-id-1';
const ADG_BID_ID = 'adg-bid-1';
const ADG_BID_ID_2 = 'adg-bid-2';
const ADG_LOCATION_ID = '58278';

const auctionInit = {
  auctionId: AUCTION_ID,
  timestamp: 1700000000000,
};

const bidRequested = {
  auctionId: AUCTION_ID,
  bids: [
    { adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration', bidId: ADG_BID_ID, params: { id: ADG_LOCATION_ID } },
    { adUnitCode: AD_UNIT_CODE, bidder: 'rubicon', bidId: 'rubicon-bid-1', params: { accountId: 1 } },
  ],
};

const bidResponse = {
  auctionId: AUCTION_ID,
  adUnitCode: AD_UNIT_CODE,
  bidderCode: 'adgeneration',
  adId: AD_ID,
  cpm: 120.5,
  currency: 'JPY',
  originalCpm: 120.5,
  originalCurrency: 'JPY',
  timeToRespond: 240,
  mediaType: 'banner',
  size: '300x250',
  creativeId: 'creative-1',
  dealId: '',
};

const bidWon = {
  auctionId: AUCTION_ID,
  adUnitCode: AD_UNIT_CODE,
  bidderCode: 'adgeneration',
  adId: AD_ID,
  cpm: 120.5,
  currency: 'JPY',
  mediaType: 'banner',
  size: '300x250',
  creativeId: 'creative-1',
  dealId: '',
};

describe('ADG Analytics Adapter', () => {
  let sandbox;
  let clock;
  let sendStub;
  let runBackgroundTaskStub;

  function configRequest(url = CONFIG_URL) {
    return server.requests.filter((r) => r.url === url).pop();
  }

  function respondConfig(config = {}) {
    configRequest().respond(200, { 'Content-Type': 'application/json' },
      JSON.stringify({ v: 1, endpoint: ENDPOINT, ratio: 1, ...config }));
  }

  /** Requests sent with the ajax fallback. */
  function endpointRequests() {
    return server.requests.filter((r) => r.url.startsWith(`${ENDPOINT}?t=`));
  }

  /** The config file is loaded once per page, so it is answered only on the first enable. */
  function enable(config = {}, options = {}) {
    adgAnalyticsAdapter.enableAnalytics({
      provider: PROVIDER_CODE,
      options: { configUrl: CONFIG_URL, ...options },
    });
    if (locals.configState === 'loading') respondConfig(config);
  }

  function sentBodies() {
    return sendStub.getCalls().map((call) => JSON.parse(call.args[1].body));
  }

  function sentEvents() {
    return sentBodies().flatMap((body) => body.events);
  }

  function runAuction() {
    events.emit(EVENTS.AUCTION_INIT, auctionInit);
    events.emit(EVENTS.BID_REQUESTED, bidRequested);
    events.emit(EVENTS.BID_RESPONSE, bidResponse);
    events.emit(EVENTS.NO_BID, { auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, bidder: 'rubicon' });
    events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
  }

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers();
    sandbox.stub(events, 'getEvents').returns([]);
    sendStub = sandbox.stub(dep, 'fetch').resolves();
    runBackgroundTaskStub = sandbox.stub(dep, 'runBackgroundTask').callsFake((task) => task());
    sandbox.stub(gdprDataHandler, 'getConsentData').returns(null);
    sandbox.stub(uspDataHandler, 'getConsentData').returns(null);
    sandbox.stub(gppDataHandler, 'getConsentData').returns(null);
    sandbox.stub(coppaDataHandler, 'getCoppa').returns(false);
  });

  afterEach(() => {
    // The base restores enableAnalytics only if it saved _oldEnable on enable, so this keeps the
    // custom enable wrapper even when the test never enabled the adapter.
    adgAnalyticsAdapter.disableAnalytics();
    // disableAnalytics keeps locals on purpose
    locals.reset();
    sandbox.restore();
  });

  describe('configuration', () => {
    it('registers itself with the adapter manager', () => {
      const adapter = adapterManager.getAnalyticsAdapter(PROVIDER_CODE);
      expect(adapter).to.exist;
      expect(adapter.adapter).to.equal(adgAnalyticsAdapter);
    });

    it('loads the production config file by default', () => {
      adgAnalyticsAdapter.enableAnalytics({ provider: PROVIDER_CODE, options: {} });
      const req = configRequest(DEFAULT_CONFIG_URL);
      expect(req).to.exist;
      expect(req.method).to.equal('GET');
      expect(locals.configState).to.equal('loading');
    });

    it('reads the endpoint, ratio and batchDelay from the config file', () => {
      enable({ endpoint: CUSTOM_ENDPOINT, ratio: 0.5, batchDelay: 3000 });
      expect(locals.configState).to.equal('ready');
      expect(locals.endpoint).to.equal(CUSTOM_ENDPOINT);
      expect(locals.ratio).to.equal(0.5);
      expect(locals.batchDelay).to.equal(3000);
    });

    it('sends nothing when the config endpoint is not https on an allowed domain', () => {
      ['http://d.socdm.com/adgen/analytics', 'https://example.com/analytics', 'https://socdm.com.evil.com/a', 'not-a-url', undefined]
        .forEach((endpoint) => {
          adgAnalyticsAdapter.disableAnalytics();
          locals.reset();
          enable({ endpoint });
          expect(locals.configState, String(endpoint)).to.equal('failed');
          expect(locals.endpoint, String(endpoint)).to.be.null;
        });
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
      expect(endpointRequests()).to.have.lengthOf(0);
    });

    it('sends nothing for an unsupported config version', () => {
      enable({ v: 2 });
      expect(locals.configState).to.equal('failed');
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('sends nothing when the config is not JSON', () => {
      adgAnalyticsAdapter.enableAnalytics({ provider: PROVIDER_CODE, options: { configUrl: CONFIG_URL } });
      configRequest().respond(200, {}, 'not json');
      expect(locals.configState).to.equal('failed');
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('sends nothing when the config cannot be loaded, and drops the events held for it', () => {
      adgAnalyticsAdapter.enableAnalytics({ provider: PROVIDER_CODE, options: { configUrl: CONFIG_URL } });
      runAuction();
      expect(locals.pendingEvents).to.not.be.empty;
      configRequest().respond(404, {}, 'Not Found');
      expect(locals.configState).to.equal('failed');
      expect(locals.pendingEvents).to.be.empty;
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('does not load a configUrl that is not https', () => {
      adgAnalyticsAdapter.enableAnalytics({ provider: PROVIDER_CODE, options: { configUrl: 'http://config.example.com/c.json' } });
      expect(server.requests).to.have.lengthOf(0);
      expect(locals.configState).to.equal('failed');
    });

    it('treats an invalid ratio as 0 and an invalid batchDelay as 1000', () => {
      enable({ ratio: 1.5, batchDelay: 6000 });
      expect(locals.ratio).to.equal(0);
      expect(locals.batchDelay).to.equal(1000);
      adgAnalyticsAdapter.disableAnalytics();
      locals.reset();
      enable({ ratio: '0.5', batchDelay: -1 });
      expect(locals.ratio).to.equal(0);
      expect(locals.batchDelay).to.equal(1000);
      adgAnalyticsAdapter.disableAnalytics();
      locals.reset();
      enable({ ratio: undefined, batchDelay: undefined });
      expect(locals.ratio).to.equal(0);
      expect(locals.batchDelay).to.equal(1000);
    });

    it('ignores endpoint / ratio / batchDelay given in options', () => {
      enable({}, { endpoint: CUSTOM_ENDPOINT, ratio: 0, batchDelay: 0 });
      expect(locals.endpoint).to.equal(ENDPOINT);
      expect(locals.ratio).to.equal(1);
      expect(locals.batchDelay).to.equal(1000);
    });

    it('holds events until the config arrives and keeps the time they were received', () => {
      adgAnalyticsAdapter.enableAnalytics({ provider: PROVIDER_CODE, options: { configUrl: CONFIG_URL } });
      const startedAt = Date.now();
      runAuction();
      clock.tick(500);
      expect(sendStub.called).to.be.false;
      respondConfig();
      clock.tick(BATCH_DELAY);
      const [event] = sentEvents();
      expect(event.type).to.equal('auctionEnd');
      expect(event.bidId).to.equal(ADG_BID_ID);
      expect(event.ts).to.equal(startedAt);
    });

    it('sends nothing on a page that options.sampling leaves out', () => {
      const randomStub = sandbox.stub(Math, 'random').returns(0.99);
      enable({}, { sampling: 0.5 });
      randomStub.restore();
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('sends nothing with options.sampling 0', () => {
      enable({}, { sampling: 0 });
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('sends options.sampling at the top level on a page that it keeps', () => {
      const randomStub = sandbox.stub(Math, 'random').returns(0.1);
      enable({}, { sampling: 0.5 });
      randomStub.restore();
      runAuction();
      clock.tick(BATCH_DELAY);
      const [payload] = sentBodies();
      expect(payload.sampling).to.equal(0.5);
      expect(payload.events[0]).to.not.have.property('sampling');
    });

    it('drops what it collected when a re-enable leaves the page out of options.sampling', () => {
      const randomStub = sandbox.stub(Math, 'random').returns(0.1);
      enable({}, { sampling: 0.5 });
      runAuction();
      expect(locals.queue).to.have.lengthOf(1);

      // what adapterManager.refreshAnalytics does on a consent change
      adgAnalyticsAdapter.disableAnalytics();
      randomStub.returns(0.99);
      enable({}, { sampling: 0.5 });
      randomStub.restore();
      clock.tick(BATCH_DELAY * 2);
      window.dispatchEvent(new Event('pagehide'));
      flush();

      expect(sendStub.called).to.be.false;
      expect(locals.queue).to.have.lengthOf(0);
      expect(locals.auctions).to.deep.equal({});
    });

    it('does not send sampling when the publisher does not set it', () => {
      enable();
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sentBodies()[0]).to.not.have.property('sampling');
    });

    it('validates endpoints with isAllowedEndpoint', () => {
      expect(isAllowedEndpoint('https://socdm.com/a')).to.be.true;
      expect(isAllowedEndpoint('https://d.socdm.com/a')).to.be.true;
      expect(isAllowedEndpoint('https://x.scaleout.jp/a')).to.be.true;
      expect(isAllowedEndpoint('https://rtb-pub.dev.ad-generation.jp/pbanalytics/v1')).to.be.true;
      expect(isAllowedEndpoint('https://evil-ad-generation.jp/a')).to.be.false;
      expect(isAllowedEndpoint('https://notsocdm.com/a')).to.be.false;
      expect(isAllowedEndpoint('http://d.socdm.com/a')).to.be.false;
      expect(isAllowedEndpoint(undefined)).to.be.false;
    });

    it('adds the send time as t to the endpoint, keeping its query', () => {
      expect(buildSendUrl('https://rtb.socdm.com/pbanalytics/v1', 1700000000123))
        .to.equal('https://rtb.socdm.com/pbanalytics/v1?t=1700000000123');
      expect(buildSendUrl('https://rtb.socdm.com/pbanalytics/v1?x=1', 5))
        .to.equal('https://rtb.socdm.com/pbanalytics/v1?x=1&t=5');
    });

    it('validates config URLs with isValidConfigUrl', () => {
      expect(isValidConfigUrl(DEFAULT_CONFIG_URL)).to.be.true;
      expect(isValidConfigUrl('https://pub-temp.s3.ap-northeast-1.amazonaws.com/c.json')).to.be.true;
      expect(isValidConfigUrl('http://i.socdm.com/c.json')).to.be.false;
      expect(isValidConfigUrl('')).to.be.false;
    });
  });

  describe('sampling by bidId', () => {
    it('matches the published FNV-1a 32bit test vectors', () => {
      expect(fnv1a32('')).to.equal(0x811c9dc5);
      expect(fnv1a32('a')).to.equal(0xe40c292c);
      expect(fnv1a32('foobar')).to.equal(0xbf9cf968);
    });

    it('selects no bidId at ratio 0 and every bidId at ratio 1', () => {
      for (let i = 0; i < 200; i++) {
        const bidId = utils.generateUUID();
        expect(isSampled(bidId, 0)).to.be.false;
        expect(isSampled(bidId, 1)).to.be.true;
      }
    });

    it('uses hash(bidId) % 10000 < round(ratio * 10000) as the boundary', () => {
      const bidId = 'boundary-check';
      const bucket = fnv1a32(bidId) % 10000;
      expect(isSampled(bidId, (bucket + 1) / 10000)).to.be.true;
      expect(isSampled(bidId, bucket / 10000)).to.be.false;
    });

    it('selects roughly ratio of Prebid-style bidIds', () => {
      const total = 10000;
      let hits = 0;
      for (let i = 0; i < total; i++) {
        if (isSampled(utils.generateUUID(), 0.1)) hits++;
      }
      expect(hits / total).to.be.within(0.08, 0.12);
    });

    it('sends nothing when the ADG bidId is not selected', () => {
      enable({ ratio: 0 });
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('sends nothing for slots without an ADG bid request', () => {
      enable();
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, {
        auctionId: AUCTION_ID,
        bids: [{ adUnitCode: AD_UNIT_CODE, bidder: 'rubicon', bidId: 'rubicon-bid-1' }],
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('detects ADG bid requests made through an alias', () => {
      const resolveStub = sandbox.stub(adapterManager, 'resolveAlias');
      resolveStub.callsFake((bidder) => (bidder === 'adg' ? 'adgeneration' : bidder));
      enable();
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, {
        auctionId: AUCTION_ID,
        bids: [{ adUnitCode: AD_UNIT_CODE, bidder: 'adg', bidId: ADG_BID_ID }],
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      const sent = sentEvents();
      expect(sent).to.have.lengthOf(1);
      expect(sent[0].bidId).to.equal(ADG_BID_ID);
      expect(sent[0].locationId).to.be.null;
      expect(sent[0].auctionEnd.bidders.adg.status).to.equal('requested');
    });

    it('sends the ADG location id from params.id as a string, per bidId', () => {
      enable();
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, {
        auctionId: AUCTION_ID,
        bids: [
          { adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration', bidId: ADG_BID_ID, params: { id: 58278 } },
          { adUnitCode: AD_UNIT_CODE_2, bidder: 'adgeneration', bidId: ADG_BID_ID_2, params: { id: '110569' } },
        ],
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      const byBidId = Object.fromEntries(sentEvents().map((e) => [e.bidId, e.locationId]));
      expect(byBidId).to.deep.equal({ [ADG_BID_ID]: '58278', [ADG_BID_ID_2]: '110569' });
    });
  });

  describe('auctionEnd events', () => {
    beforeEach(() => {
      enable();
    });

    it('sends one auctionEnd event per selected slot with all bidders', () => {
      runAuction();
      clock.tick(BATCH_DELAY);

      expect(sendStub.calledOnce).to.be.true;
      const [url, { body, ...init }] = sendStub.getCall(0).args;
      expect(url).to.equal(`${ENDPOINT}?t=${Date.now()}`);
      expect(init).to.deep.equal({ method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' } });

      const payload = JSON.parse(body);
      expect(payload.v).to.equal(1);
      expect(payload.analyticsVersion).to.equal('2.0.0');
      expect(payload.pbjsVersion).to.exist;
      expect(payload.page).to.be.a('string');
      expect(payload.events).to.have.lengthOf(1);

      const event = payload.events[0];
      expect(event.type).to.equal('auctionEnd');
      expect(event.bidId).to.equal(ADG_BID_ID);
      expect(event.auctionId).to.equal(AUCTION_ID);
      expect(event.adUnitCode).to.equal(AD_UNIT_CODE);
      expect(event.locationId).to.equal(ADG_LOCATION_ID);
      expect(event.ts).to.be.a('number');
      expect(event).to.not.have.property('data');
      const bidders = event.auctionEnd.bidders;
      expect(bidders.adgeneration.status).to.equal('bid');
      expect(bidders.adgeneration.bids).to.have.lengthOf(1);
      expect(bidders.adgeneration.bids[0].adId).to.equal(AD_ID);
      expect(bidders.adgeneration.bids[0].cpm).to.equal(120.5);
      expect(bidders.rubicon.status).to.equal('noBid');
    });

    it('sends a slot where ADG timed out (bidId is known from BID_REQUESTED)', () => {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_TIMEOUT, [
        { auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration', bidId: ADG_BID_ID },
      ]);
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      const [event] = sentEvents();
      expect(event.bidId).to.equal(ADG_BID_ID);
      expect(event.auctionEnd.bidders.adgeneration.status).to.equal('timeout');
    });

    it('records timeout status when BID_TIMEOUT args are object-shaped (analyticsLabels)', () => {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_TIMEOUT, {
        analyticsLabels: { foo: 'bar' },
        0: { auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, bidder: 'rubicon' },
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      expect(sentEvents()[0].auctionEnd.bidders.rubicon.status).to.equal('timeout');
    });

    it('records rejected status and reason on BID_REJECTED', () => {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_REJECTED, {
        ...bidResponse,
        rejectionReason: 'Bid does not meet price floor',
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      const adg = sentEvents()[0].auctionEnd.bidders.adgeneration;
      expect(adg.status).to.equal('rejected');
      expect(adg.rejectedBids[0].reason).to.equal('Bid does not meet price floor');
    });

    it('keeps status "bid" even if a later BID_TIMEOUT / BID_REJECTED arrives', () => {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_RESPONSE, bidResponse);
      events.emit(EVENTS.BID_TIMEOUT, [
        { auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration' },
      ]);
      events.emit(EVENTS.BID_REJECTED, { ...bidResponse, rejectionReason: 'x' });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      expect(sentEvents()[0].auctionEnd.bidders.adgeneration.status).to.equal('bid');
    });

    it('accumulates multiple BID_RESPONSE for the same bidder', () => {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_RESPONSE, bidResponse);
      events.emit(EVENTS.BID_RESPONSE, { ...bidResponse, adId: 'ad-2', cpm: 80, mediaType: 'video' });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      expect(sentEvents()[0].auctionEnd.bidders.adgeneration.bids).to.have.lengthOf(2);
    });

    it('sends one event per selected ADG bidId when a slot has several ADG bid requests', () => {
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, {
        auctionId: AUCTION_ID,
        bids: [
          { adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration', bidId: ADG_BID_ID },
          { adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration', bidId: ADG_BID_ID_2 },
        ],
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      expect(sentEvents().map((e) => e.bidId)).to.deep.equal([ADG_BID_ID, ADG_BID_ID_2]);
    });

    it('sends only the selected slots of an auction', () => {
      // ratio 1, but the second ad unit has no AdGeneration bid request
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, {
        auctionId: AUCTION_ID,
        bids: [
          { adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration', bidId: ADG_BID_ID },
          { adUnitCode: AD_UNIT_CODE_2, bidder: 'rubicon', bidId: 'rubicon-bid-2' },
        ],
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      const sent = sentEvents();
      expect(sent).to.have.lengthOf(1);
      expect(sent[0].adUnitCode).to.equal(AD_UNIT_CODE);
    });

    it('clears the auction cache after AUCTION_END', () => {
      runAuction();
      expect(locals.auctions[AUCTION_ID]).to.be.undefined;
    });
  });

  describe('multibid', () => {
    it('reports the extra bids of a bidder under the bidder, not under their targeting code', () => {
      enable();
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      const first = { ...bidResponse, bidderCode: 'rubicon', adId: 'rub-1', originalBidder: 'rubicon' };
      const second = { ...bidResponse, bidderCode: 'rub2', adId: 'rub-2', originalBidder: 'rubicon' };
      events.emit(EVENTS.BID_RESPONSE, first);
      events.emit(EVENTS.BID_RESPONSE, second);
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      events.emit(EVENTS.BID_WON, { ...bidWon, bidderCode: 'rub2', adId: 'rub-2', originalBidder: 'rubicon' });
      clock.tick(BATCH_DELAY);

      const [auctionEnd, won] = sentEvents();
      expect(auctionEnd.auctionEnd.bidders).to.not.have.property('rub2');
      expect(auctionEnd.auctionEnd.bidders.rubicon.bids.map((b) => b.adId)).to.deep.equal(['rub-1', 'rub-2']);
      expect(won.bidWon.bidder).to.equal('rubicon');
    });
  });

  describe('auctions in progress', () => {
    it('keeps at most 50, dropping the oldest', () => {
      enable();
      for (let i = 0; i < 51; i++) {
        events.emit(EVENTS.AUCTION_INIT, { auctionId: `auction-${i}`, timestamp: 0 });
      }
      expect(Object.keys(locals.auctions)).to.have.lengthOf(50);
      expect(locals.auctions).to.not.have.property('auction-0');
      expect(locals.auctions).to.have.property('auction-50');
    });
  });

  describe('follow-up events', () => {
    beforeEach(() => {
      enable();
      runAuction();
      clock.tick(BATCH_DELAY);
      sendStub.resetHistory();
    });

    it('sends a bidWon event for a selected slot', () => {
      events.emit(EVENTS.BID_WON, bidWon);
      clock.tick(BATCH_DELAY);

      const [event] = sentEvents();
      expect(event.type).to.equal('bidWon');
      expect(event.bidId).to.equal(ADG_BID_ID);
      expect(event.locationId).to.equal(ADG_LOCATION_ID);
      expect(event.bidWon.bidder).to.equal('adgeneration');
      expect(event.bidWon.cpm).to.equal(120.5);
      expect(event.bidWon.adId).to.equal(AD_ID);
      expect(event).to.not.have.property('data');
    });

    it('sends a viewable event for a selected slot', () => {
      events.emit(EVENTS.BID_VIEWABLE, {
        auctionId: AUCTION_ID,
        adUnitCode: AD_UNIT_CODE,
        adId: AD_ID,
        bidderCode: 'adgeneration',
        mediaType: 'banner',
      });
      clock.tick(BATCH_DELAY);

      const [event] = sentEvents();
      expect(event.type).to.equal('viewable');
      expect(event.bidId).to.equal(ADG_BID_ID);
      expect(event.locationId).to.equal(ADG_LOCATION_ID);
      expect(event.viewable.adId).to.equal(AD_ID);
    });

    it('sends an adRenderFailed event, resolving the slot by adId when no bid is attached', () => {
      events.emit(EVENTS.AD_RENDER_FAILED, {
        reason: 'cannotFindAd',
        message: `Cannot find ad '${AD_ID}'`,
        adId: AD_ID,
      });
      clock.tick(BATCH_DELAY);

      const [event] = sentEvents();
      expect(event.type).to.equal('adRenderFailed');
      expect(event.bidId).to.equal(ADG_BID_ID);
      expect(event.auctionId).to.equal(AUCTION_ID);
      expect(event.adUnitCode).to.equal(AD_UNIT_CODE);
      expect(event.locationId).to.equal(ADG_LOCATION_ID);
      expect(event.adRenderFailed.reason).to.equal('cannotFindAd');
    });

    it('ignores follow-up events for slots that were not selected', () => {
      events.emit(EVENTS.BID_WON, { ...bidWon, adUnitCode: AD_UNIT_CODE_2 });
      events.emit(EVENTS.BID_WON, { ...bidWon, auctionId: 'other-auction' });
      events.emit(EVENTS.AD_RENDER_FAILED, { reason: 'cannotFindAd', adId: 'unknown-ad' });
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('does not send AD_RENDER_SUCCEEDED', () => {
      events.emit(EVENTS.AD_RENDER_SUCCEEDED, {
        adId: AD_ID,
        bid: { auctionId: AUCTION_ID, adUnitCode: AD_UNIT_CODE, adId: AD_ID },
      });
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
    });

    it('keeps at most 50 auctions for follow-up events', () => {
      for (let i = 0; i < 50; i++) {
        const auctionId = `auction-${i}`;
        events.emit(EVENTS.AUCTION_INIT, { auctionId, timestamp: 1 });
        events.emit(EVENTS.BID_REQUESTED, {
          auctionId,
          bids: [{ adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration', bidId: `bid-${i}` }],
        });
        events.emit(EVENTS.AUCTION_END, { auctionId });
      }
      clock.tick(BATCH_DELAY);
      sendStub.resetHistory();

      // the first auction (AUCTION_ID) has been dropped
      events.emit(EVENTS.BID_WON, bidWon);
      events.emit(EVENTS.BID_WON, { ...bidWon, auctionId: 'auction-49' });
      clock.tick(BATCH_DELAY);
      const sent = sentEvents();
      expect(sent).to.have.lengthOf(1);
      expect(sent[0].auctionId).to.equal('auction-49');
    });
  });

  describe('batching', () => {
    it('sends events in one request after batchDelay from the first event', () => {
      enable();
      runAuction();
      events.emit(EVENTS.BID_WON, bidWon);
      expect(sendStub.called).to.be.false;

      clock.tick(BATCH_DELAY);
      expect(sendStub.calledOnce).to.be.true;
      expect(sentEvents().map((e) => e.type)).to.deep.equal(['auctionEnd', 'bidWon']);
    });

    it('does not extend the wait for later events, and starts a new wait after sending', () => {
      enable();
      runAuction();
      clock.tick(800);
      events.emit(EVENTS.BID_WON, bidWon);
      expect(sendStub.called).to.be.false;
      // the later bidWon does not extend the delay started by the first event
      clock.tick(BATCH_DELAY - 800);
      expect(sendStub.calledOnce).to.be.true;
      expect(sentEvents()).to.have.lengthOf(2);

      events.emit(EVENTS.BID_VIEWABLE, { ...bidWon });
      clock.tick(BATCH_DELAY - 1);
      expect(sendStub.calledOnce).to.be.true;
      clock.tick(1);
      expect(sendStub.calledTwice).to.be.true;
      expect(sentBodies()[1].events[0].type).to.equal('viewable');
    });

    it('honors the batchDelay from the config file', () => {
      enable({ batchDelay: 3000 });
      runAuction();
      clock.tick(2999);
      expect(sendStub.called).to.be.false;
      clock.tick(1);
      expect(sendStub.calledOnce).to.be.true;
    });

    it('sends without waiting when batchDelay is 0, combining the events queued in the same task', () => {
      enable({ batchDelay: 0 });
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, {
        auctionId: AUCTION_ID,
        bids: [
          { adUnitCode: AD_UNIT_CODE, bidder: 'adgeneration', bidId: ADG_BID_ID, params: { id: ADG_LOCATION_ID } },
          { adUnitCode: AD_UNIT_CODE_2, bidder: 'adgeneration', bidId: ADG_BID_ID_2, params: { id: ADG_LOCATION_ID } },
        ],
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      expect(sendStub.called).to.be.false;
      clock.tick(0);
      expect(sendStub.calledOnce).to.be.true;
      expect(sentEvents().map((e) => e.bidId)).to.deep.equal([ADG_BID_ID, ADG_BID_ID_2]);

      events.emit(EVENTS.BID_WON, bidWon);
      clock.tick(0);
      expect(sendStub.calledTwice).to.be.true;
    });

    it('splits the request before the body exceeds 60KB', () => {
      enable();
      const big = 'x'.repeat(25 * 1024);
      const codes = ['slot-1', 'slot-2', 'slot-3'];
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, {
        auctionId: AUCTION_ID,
        bids: codes.map((code, i) => ({ adUnitCode: code, bidder: 'adgeneration', bidId: `bid-${i}` })),
      });
      codes.forEach((code) => {
        events.emit(EVENTS.BID_RESPONSE, { ...bidResponse, adUnitCode: code, creativeId: big });
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      // the third event would take the body over 60KB
      expect(sendStub.calledOnce).to.be.true;
      expect(sentBodies()[0].events).to.have.lengthOf(2);

      clock.tick(BATCH_DELAY);
      expect(sendStub.calledTwice).to.be.true;
      expect(sentBodies()[1].events).to.have.lengthOf(1);
      sendStub.getCalls().forEach((call) => {
        expect(new TextEncoder().encode(call.args[1].body).length).to.be.below(60 * 1024);
      });
    });

    it('sends pending events immediately on pagehide', () => {
      enable();
      runAuction();
      expect(sendStub.called).to.be.false;
      window.dispatchEvent(new Event('pagehide'));
      expect(sendStub.calledOnce).to.be.true;
      // no timer left
      clock.tick(BATCH_DELAY);
      expect(sendStub.calledOnce).to.be.true;
    });

    it('on pagehide, also sends the events the analytics base is still holding', () => {
      // the production debounce
      setDebounceDelay(100);
      try {
        enable();
        runAuction();
        expect(locals.queue).to.have.lengthOf(0);
        window.dispatchEvent(new Event('pagehide'));
        expect(sendStub.calledOnce).to.be.true;
        expect(sentEvents()[0].type).to.equal('auctionEnd');
      } finally {
        setDebounceDelay(0);
      }
    });

    it('sends pending events immediately when the page becomes hidden', () => {
      enable();
      runAuction();
      sandbox.stub(document, 'visibilityState').get(() => 'hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(sendStub.calledOnce).to.be.true;
    });

    it('does nothing on visibilitychange while the page is visible', () => {
      enable();
      runAuction();
      sandbox.stub(document, 'visibilityState').get(() => 'visible');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(sendStub.called).to.be.false;
    });

    it('flush() with an empty queue sends nothing', () => {
      enable();
      flush();
      expect(sendStub.called).to.be.false;
    });

    it('drops an event larger than the body limit', () => {
      const logWarnStub = sandbox.stub(utils, 'logWarn');
      enable();
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_RESPONSE, { ...bidResponse, creativeId: 'x'.repeat(61 * 1024) });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      expect(locals.queue).to.have.lengthOf(0);
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
      sinon.assert.calledWithMatch(logWarnStub, sinon.match('auctionEnd event is larger than'));
    });
  });

  describe('background sending', () => {
    let tasks;

    beforeEach(() => {
      tasks = [];
      runBackgroundTaskStub.callsFake((task) => tasks.push(task));
    });

    it('sends on the background task queue, not in the timer task', () => {
      enable();
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;
      expect(tasks).to.have.lengthOf(1);
      tasks[0]();
      expect(sendStub.calledOnce).to.be.true;
    });

    it('sends the earlier events in the background when the body limit is reached', () => {
      enable();
      const big = 'x'.repeat(25 * 1024);
      const codes = ['div-1', 'div-2', 'div-3'];
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, {
        auctionId: AUCTION_ID,
        bids: codes.map((code, i) => ({ adUnitCode: code, bidder: 'adgeneration', bidId: `adg-${i}` })),
      });
      codes.forEach((code) => {
        events.emit(EVENTS.BID_RESPONSE, { ...bidResponse, adUnitCode: code, creativeId: big });
      });
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      expect(sendStub.called).to.be.false;
      expect(tasks).to.have.lengthOf(1);
      tasks[0]();
      expect(sendStub.calledOnce).to.be.true;
      expect(sentBodies()[0].events).to.have.lengthOf(2);
    });

    it('on pagehide, sends what is waiting for the background task, which then sends nothing', () => {
      enable();
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(tasks).to.have.lengthOf(1);
      window.dispatchEvent(new Event('pagehide'));
      expect(sendStub.calledOnce).to.be.true;
      tasks[0]();
      expect(sendStub.calledOnce).to.be.true;
    });

    it('keeps what is waiting for the background task while disabled, and sends it after enable', () => {
      enable();
      runAuction();
      clock.tick(BATCH_DELAY);
      adgAnalyticsAdapter.disableAnalytics();
      tasks[0]();
      expect(sendStub.called).to.be.false;
      enable();
      expect(tasks).to.have.lengthOf(2);
      tasks[1]();
      expect(sendStub.calledOnce).to.be.true;
    });
  });

  describe('transport', () => {
    it('sends with a no-cors fetch, not with sendBeacon, which always sends cookies', () => {
      const sendBeaconStub = sandbox.stub(navigator, 'sendBeacon').returns(true);
      sendStub.callThrough();
      enable();
      runAuction();
      clock.tick(BATCH_DELAY);

      expect(sendBeaconStub.called).to.be.false;

      expect(endpointRequests()).to.have.lengthOf(1);
      expect(endpointRequests()[0].method).to.equal('POST');
      const payload = JSON.parse(endpointRequests()[0].requestBody);
      expect(payload.events[0].type).to.equal('auctionEnd');
    });
  });

  describe('consent data', () => {
    it('puts consent data once at the top level of the body', () => {
      gdprDataHandler.getConsentData.returns({
        gdprApplies: true,
        consentString: 'consent-string',
      });
      uspDataHandler.getConsentData.returns('1YNN');
      enable();
      runAuction();
      clock.tick(BATCH_DELAY);

      const [payload] = sentBodies();
      expect(payload.gdpr).to.equal(1);
      expect(payload.gdprConsent).to.equal('consent-string');
      expect(payload.usPrivacy).to.equal('1YNN');
      expect(payload.events[0]).to.not.have.property('gdpr');
    });

    it('registers the Google Additional Consent provider ID of AdGeneration', () => {
      expect(GDPR_ACPIDS.get(PROVIDER_CODE).modules[MODULE_TYPE_ANALYTICS]).to.equal(2567);
    });

    it('omits consent fields when no consent data is present', () => {
      const envelope = buildEnvelope();
      expect(envelope).to.not.have.property('gdpr');
      expect(envelope).to.not.have.property('usPrivacy');
      expect(envelope).to.not.have.property('gpp');
      expect(envelope).to.not.have.property('coppa');
    });
  });

  describe('disable / enable cycle', () => {
    it('keeps in-flight auction data and pending events across a disable / enable cycle', () => {
      enable();
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      events.emit(EVENTS.BID_RESPONSE, bidResponse);

      // what adapterManager.refreshAnalytics does on a consent change
      adgAnalyticsAdapter.disableAnalytics();
      expect(locals.auctions[AUCTION_ID]).to.exist;

      enable();
      events.emit(EVENTS.AUCTION_END, { auctionId: AUCTION_ID });
      clock.tick(BATCH_DELAY);

      const [event] = sentEvents();
      expect(event.bidId).to.equal(ADG_BID_ID);
      // the BID_RESPONSE tracked before the disable is kept
      expect(event.auctionEnd.bidders.adgeneration.status).to.equal('bid');
      expect(event.auctionEnd.bidders.rubicon.status).to.equal('requested');
    });

    it('does not send pending events while disabled (consent withdrawn)', () => {
      enable();
      runAuction();
      expect(locals.queue).to.have.lengthOf(1);

      adgAnalyticsAdapter.disableAnalytics();
      clock.tick(BATCH_DELAY * 2);
      window.dispatchEvent(new Event('pagehide'));
      flush();
      expect(sendStub.called).to.be.false;
      expect(endpointRequests()).to.have.lengthOf(0);
      // kept for the next enable
      expect(locals.queue).to.have.lengthOf(1);
    });

    it('does not queue events that reach track after a disable', () => {
      enable();
      events.emit(EVENTS.AUCTION_INIT, auctionInit);
      events.emit(EVENTS.BID_REQUESTED, bidRequested);
      adgAnalyticsAdapter.disableAnalytics();
      adgAnalyticsAdapter.track({ eventType: EVENTS.AUCTION_END, args: { auctionId: AUCTION_ID } });
      clock.tick(BATCH_DELAY);
      expect(locals.queue).to.have.lengthOf(0);
      expect(sendStub.called).to.be.false;
    });

    it('sends events kept during a disable after re-enabling', () => {
      enable();
      runAuction();
      adgAnalyticsAdapter.disableAnalytics();
      clock.tick(BATCH_DELAY * 2);
      expect(sendStub.called).to.be.false;

      enable();
      clock.tick(BATCH_DELAY - 1);
      expect(sendStub.called).to.be.false;
      clock.tick(1);
      expect(sendStub.calledOnce).to.be.true;
      expect(sentEvents()[0].bidId).to.equal(ADG_BID_ID);
    });

    it('keeps the custom enable wrapper and the loaded config after a disable', () => {
      enable({ endpoint: CUSTOM_ENDPOINT });
      adgAnalyticsAdapter.disableAnalytics();
      expect(locals.active).to.be.false;
      expect(locals.endpoint).to.equal(CUSTOM_ENDPOINT);

      // the config file is not loaded again
      enable();
      expect(locals.active).to.be.true;
      expect(locals.endpoint).to.equal(CUSTOM_ENDPOINT);
      expect(server.requests.filter((r) => r.url === CONFIG_URL)).to.have.lengthOf(1);
    });

    it('keeps events held for the config file when it arrives during a disable, and sends them after re-enabling', () => {
      adgAnalyticsAdapter.enableAnalytics({ provider: PROVIDER_CODE, options: { configUrl: CONFIG_URL } });
      const startedAt = Date.now();
      runAuction();
      adgAnalyticsAdapter.disableAnalytics();

      respondConfig();
      expect(locals.configState).to.equal('ready');
      expect(locals.pendingEvents).to.have.lengthOf(5);
      clock.tick(BATCH_DELAY);
      expect(sendStub.called).to.be.false;

      enable();
      clock.tick(BATCH_DELAY);
      const [event] = sentEvents();
      expect(event.type).to.equal('auctionEnd');
      expect(event.bidId).to.equal(ADG_BID_ID);
      expect(event.ts).to.equal(startedAt);
      expect(locals.pendingEvents).to.have.lengthOf(0);
    });

    it('keeps the custom enable wrapper when disabled before it was ever enabled', () => {
      // as if never enabled: the base saves _oldEnable on enable
      delete adgAnalyticsAdapter._oldEnable;
      adgAnalyticsAdapter.disableAnalytics();

      enable();
      expect(locals.active).to.be.true;
      expect(locals.configState).to.equal('ready');
      runAuction();
      clock.tick(BATCH_DELAY);
      expect(sentEvents()[0].bidId).to.equal(ADG_BID_ID);
    });
  });
});
