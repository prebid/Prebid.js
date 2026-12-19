import { expect } from 'chai';
import sinon from 'sinon';
import { spec, storage, readVisitorId, ENDPOINT_URL } from '../../../modules/pubpremierBidAdapter.ts';
import * as utils from '../../../src/utils.js';
import { server } from '../../mocks/xhr.js';

const SITE = '0eef23e4-e42e-45d4-b411-9e3a95ca13e1';

function bid(overrides = {}) {
  return {
    bidder: 'pubpremier',
    bidId: '2f1a3b4c5d',
    adUnitCode: 'div-1',
    params: { siteId: SITE },
    mediaTypes: { banner: { sizes: [[300, 250], [336, 280]] } },
    ...overrides,
  };
}

const bidderRequest = { refererInfo: { page: 'https://example.com/a', ref: 'https://google.com/' } };

describe('pubpremierBidAdapter', function () {
  let sandbox;
  beforeEach(function () { sandbox = sinon.createSandbox(); });
  afterEach(function () { sandbox.restore(); });

  describe('isBidRequestValid', function () {
    it('accepts a website ID with banner sizes', function () {
      expect(spec.isBidRequestValid(bid())).to.equal(true);
    });
    it('rejects a missing or malformed siteId', function () {
      expect(spec.isBidRequestValid(bid({ params: {} }))).to.equal(false);
      expect(spec.isBidRequestValid(bid({ params: { siteId: 'abc' } }))).to.equal(false);
    });
    it('rejects an ad unit without sizes', function () {
      expect(spec.isBidRequestValid(bid({ mediaTypes: { banner: { sizes: [] } } }))).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    it('posts one request per website with page, referrer and boxes', function () {
      sandbox.stub(storage, 'getCookie').returns('');
      sandbox.stub(storage, 'getDataFromLocalStorage').returns('');
      const reqs = spec.buildRequests([bid(), bid({ bidId: 'b2', adUnitCode: 'div-2', mediaTypes: { banner: { sizes: [728, 90] } } })], bidderRequest);
      expect(reqs).to.have.length(1);
      expect(reqs[0].method).to.equal('POST');
      expect(reqs[0].url).to.equal(ENDPOINT_URL);
      const data = JSON.parse(reqs[0].data);
      expect(data.s).to.equal(SITE);
      expect(data.p).to.equal('https://example.com/a');
      expect(data.r).to.equal('https://google.com/');
      expect(data.u).to.equal(undefined);
      expect(data.x).to.deep.equal([
        { i: '2f1a3b4c5d', n: 'div-1', z: [[300, 250], [336, 280]] },
        { i: 'b2', n: 'div-2', z: [[728, 90]] },
      ]);
    });
    it('splits requests by website ID', function () {
      const other = '596ade82-f8e7-4260-b7e2-f43b08b024d2';
      const reqs = spec.buildRequests([bid(), bid({ bidId: 'b3', params: { siteId: other } })], bidderRequest);
      expect(reqs.map(r => JSON.parse(r.data).s)).to.deep.equal([SITE, other]);
    });
    it('sends the anonymous visitor ID when the Pub Premier tag set one', function () {
      sandbox.stub(storage, 'getCookie').returns('0123456789abcdef0123456789abcdef');
      const data = JSON.parse(spec.buildRequests([bid()], bidderRequest)[0].data);
      expect(data.u).to.equal('0123456789abcdef0123456789abcdef');
    });
    it('takes language and screen size from ortb2.device', function () {
      const data = JSON.parse(spec.buildRequests([bid()], { ...bidderRequest, ortb2: { device: { language: 'fr', w: 1280, h: 720 } } })[0].data);
      expect(data.l).to.equal('fr');
      expect(data.sw).to.deep.equal([1280, 720]);
    });
    it('sends empty device values when ortb2.device is missing', function () {
      const data = JSON.parse(spec.buildRequests([bid()], bidderRequest)[0].data);
      expect(data.l).to.equal('');
      expect(data.sw).to.deep.equal([0, 0]);
    });
    it('flags test mode only when params.test is true', function () {
      expect(JSON.parse(spec.buildRequests([bid()], bidderRequest)[0].data).test).to.equal(undefined);
      const data = JSON.parse(spec.buildRequests([bid({ params: { siteId: SITE, test: true } })], bidderRequest)[0].data);
      expect(data.test).to.equal(1);
    });
    it('ignores a malformed visitor ID', function () {
      sandbox.stub(storage, 'getCookie').returns('<script>');
      sandbox.stub(storage, 'getDataFromLocalStorage').returns('');
      expect(readVisitorId()).to.equal('');
    });
  });

  describe('interpretResponse', function () {
    it('maps bids to Prebid bid responses', function () {
      const res = spec.interpretResponse({ body: { bids: [{ i: '2f1a3b4c5d', cpm: 1.25, w: 300, h: 250, adm: '<div>ad</div>', nurl: 'https://n.example/win', t: 'tok.abc' }] } });
      expect(res).to.have.length(1);
      expect(res[0]).to.include({ requestId: '2f1a3b4c5d', cpm: 1.25, width: 300, height: 250, ad: '<div>ad</div>', currency: 'USD', netRevenue: true, ttl: 300, mediaType: 'banner', nurl: 'https://n.example/win', ppWinToken: 'tok.abc' });
      expect(res[0].meta.advertiserDomains).to.deep.equal([]);
    });
    it('drops empty or invalid bids', function () {
      expect(spec.interpretResponse({ body: { bids: [] } })).to.deep.equal([]);
      expect(spec.interpretResponse({ body: { bids: [{ i: 'x', cpm: 0, w: 300, h: 250, adm: 'a' }] } })).to.deep.equal([]);
      expect(spec.interpretResponse({ body: {} })).to.deep.equal([]);
      expect(spec.interpretResponse({})).to.deep.equal([]);
    });
  });

  describe('onBidWon', function () {
    it('sends the win URL with the price filled in and reports the win token in the background', function () {
      const pixel = sandbox.stub(utils, 'politeTriggerPixel');
      const tasks = [];
      sandbox.stub(utils, 'runBackgroundTask').callsFake(task => tasks.push(task));
      spec.onBidWon({ cpm: 1.1, originalCpm: 1.25, nurl: 'https://n.example/win?p=${AUCTION_PRICE}', ppWinToken: 'tok.abc' });
      expect(pixel.calledOnceWith('https://n.example/win?p=1.25', 'omit')).to.equal(true);
      expect(server.requests.find(r => r.url === ENDPOINT_URL + '?win=1')).to.equal(undefined);
      expect(tasks).to.have.length(1);
      tasks[0]();
      const req = server.requests.find(r => r.url === ENDPOINT_URL + '?win=1');
      expect(req).to.exist;
      expect(JSON.parse(req.requestBody)).to.deep.equal({ t: ['tok.abc'] });
    });
    it('falls back to cpm when there is no originalCpm', function () {
      const pixel = sandbox.stub(utils, 'politeTriggerPixel');
      spec.onBidWon({ cpm: 0.8, nurl: 'https://n.example/win?p=${AUCTION_PRICE}' });
      expect(pixel.calledOnceWith('https://n.example/win?p=0.8', 'omit')).to.equal(true);
    });
  });

  describe('onBidBillable', function () {
    it('sends the billing URL with the price filled in', function () {
      const pixel = sandbox.stub(utils, 'politeTriggerPixel');
      spec.onBidBillable({ cpm: 2, burl: 'https://b.example/bill?p=${AUCTION_PRICE}' });
      expect(pixel.calledOnceWith('https://b.example/bill?p=2', 'omit')).to.equal(true);
    });
    it('does nothing without a billing URL', function () {
      const pixel = sandbox.stub(utils, 'politeTriggerPixel');
      spec.onBidBillable({ cpm: 2 });
      expect(pixel.called).to.equal(false);
    });
  });

  it('declares its storage disclosure', function () {
    expect(spec.disclosureURL).to.equal('local://modules/pubpremierBidAdapterDisclosure.json');
  });
});
