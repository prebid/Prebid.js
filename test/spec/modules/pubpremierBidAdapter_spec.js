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
    it('fires the win URL and reports the win token', function () {
      const pixel = sandbox.stub(utils, 'triggerPixel');
      spec.onBidWon({ nurl: 'https://n.example/win', ppWinToken: 'tok.abc' });
      expect(pixel.calledWith('https://n.example/win')).to.equal(true);
      const req = server.requests.find(r => r.url === ENDPOINT_URL + '?win=1');
      expect(req).to.exist;
      expect(JSON.parse(req.requestBody)).to.deep.equal({ t: ['tok.abc'] });
    });
  });
});
