import { expect } from 'chai';
import { spec } from 'modules/lassoBidAdapter.js';
import { server } from '../../mocks/xhr.js';

const ENDPOINT_URL = 'https://trc.lhmos.com/prebid';
const GET_IUD_URL = 'https://secure.adnxs.com/getuid?';

const bid = {
  bidder: 'lasso',
  params: {
    adUnitId: 123456
  },
  auctionStart: Date.now(),
  adUnitCode: 'adunit-code',
  auctionId: 'cfa6f46d-4584-46e1-9c00-54769abb51e3',
  bidderRequestId: 'a123b456c789d',
  bidId: '123a456b789',
  mediaTypes: {
    banner: {
      sizes: [[300, 250]]
    }
  },
  sizes: [[300, 250]],
  src: 'client',
  transactionId: '26740296-0111-4b7a-80df-7196823026f4'
};

const bidderRequest = {
  auctionId: 'cfa6f46d-4584-46e1-9c00-54769abb51e3',
  auctionStart: Date.now(),
  start: Date.now(),
  biddeCode: 'lasso',
  bidderRequestId: 'a123b456c789d',
  bids: [bid],
  timeout: 10000
};

describe('lassoBidAdapter', function () {
  describe('All needed functions are available', function() {
    it(`isBidRequestValid is present and type function`, function () {
      expect(spec.isBidRequestValid).to.exist.and.to.be.a('function');
    });

    it(`buildRequests is present and type function`, function () {
      expect(spec.buildRequests).to.exist.and.to.be.a('function');
    });

    it(`interpretResponse is present and type function`, function () {
      expect(spec.interpretResponse).to.exist.and.to.be.a('function');
    });

    it(`onTimeout is present and type function`, function () {
      expect(spec.onTimeout).to.exist.and.to.be.a('function');
    });

    it(`onBidWon is present and type function`, function () {
      expect(spec.onBidWon).to.exist.and.to.be.a('function');
    });
  });

  describe('isBidRequestValid', function () {
    it('should return true when required params found', function () {
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });
    it('should return true when there are extra params', function () {
      const invalidBid = Object.assign({}, bid, {
        params: {
          adUnitId: 123456,
          zone: 1,
          publisher: 'test'
        }
      });
      expect(spec.isBidRequestValid(invalidBid)).to.equal(true);
    });
    it('should return false when there are no params', function () {
      const invalidBid = { ...bid };
      delete invalidBid.params;
      expect(spec.isBidRequestValid(invalidBid)).to.equal(false);
    });
  });

  describe('buildRequests with standard flow', function () {
    it('uses only request page detail', function () {
      const info = { page: 'https://publisher.example/article', topmostLocation: 'https://publisher.example/' };
      expect(spec.buildRequests([bid], { ...bidderRequest, refererInfo: info })[0].data.url).to.equal(encodeURIComponent(info.page));
      expect(spec.buildRequests([bid], { ...bidderRequest, refererInfo: { topmostLocation: info.topmostLocation } })[0].data.url).to.equal(encodeURIComponent(info.topmostLocation));
      expect(spec.buildRequests([bid], bidderRequest)[0].data.url).to.equal('');
    });

    let validBidRequests, bidRequest;
    before(() => {
      validBidRequests = spec.buildRequests([bid], bidderRequest);
      expect(validBidRequests).to.be.an('array').that.is.not.empty;
      bidRequest = validBidRequests[0];
    });

    it('Returns valid bidRequest', function () {
      expect(bidRequest).to.exist;
      expect(bidRequest.method).to.exist;
      expect(bidRequest.url).to.exist;
      expect(bidRequest.data).to.exist;
    });

    it('Returns GET method', function() {
      expect(bidRequest.method).to.exist;
      expect(bidRequest.method).to.equal('GET');
    });

    it('should send request to get uid and trc via get request', () => {
      expect(bidRequest.data.test).to.equal(false);
      expect(bidRequest.method).to.equal('GET');
      expect(bidRequest.url).to.equal(GET_IUD_URL + ENDPOINT_URL + '/request');
    });

    it('uses coppa from bidderRequest ortb2 regs', () => {
      const [request] = spec.buildRequests([bid], {
        ...bidderRequest,
        ortb2: { regs: { coppa: 1 } }
      });

      expect(request.data.coppa).to.equal(1);
    });
  });

  describe('buildRequests with dgid', function () {
    let validBidRequests, bidRequest;
    before(() => {
      const updateBidParams = Object.assign({}, bid, {
        params: {
          adUnitId: 123456,
          dgid: '123'
        }
      });
      validBidRequests = spec.buildRequests([updateBidParams], bidderRequest);
      expect(validBidRequests).to.be.an('array').that.is.not.empty;
      bidRequest = validBidRequests[0];
    });

    it('Returns valid bidRequest', function () {
      expect(bidRequest).to.exist;
      expect(bidRequest.method).to.exist;
      expect(bidRequest.url).to.exist;
      expect(bidRequest.data).to.exist;
    });

    it('Returns GET method', function() {
      expect(bidRequest.method).to.exist;
      expect(bidRequest.method).to.equal('GET');
    });

    it('should send request to trc via get request with dgid', () => {
      expect(bidRequest.data.test).to.equal(false);
      expect(bidRequest.method).to.equal('GET');
      expect(bidRequest.url).to.equal(ENDPOINT_URL + '/request');
    });
  });

  describe('buildRequests with aimOnly', function () {
    let validBidRequests, bidRequest;
    before(() => {
      const updateBidParams = Object.assign({}, bid, {
        params: {
          adUnitId: 123456,
          aimOnly: true
        }
      });
      validBidRequests = spec.buildRequests([updateBidParams], bidderRequest);
      expect(validBidRequests).to.be.an('array').that.is.not.empty;
      bidRequest = validBidRequests[0];
    });

    it('Returns valid bidRequest', function () {
      expect(bidRequest).to.exist;
      expect(bidRequest.method).to.exist;
      expect(bidRequest.url).to.exist;
      expect(bidRequest.data).to.exist;
    });

    it('Returns GET method', function() {
      expect(bidRequest.method).to.exist;
      expect(bidRequest.method).to.equal('GET');
    });

    it('should send request to trc via get request with aimOnly true', () => {
      expect(bidRequest.data.test).to.equal(false);
      expect(bidRequest.method).to.equal('GET');
      expect(bidRequest.url).to.equal(ENDPOINT_URL + '/request');
    });
  });

  describe('buildRequests with test dk', function () {
    let validBidRequests, bidRequest;
    before(() => {
      const updateBidParams = Object.assign({}, bid, {
        params: {
          adUnitId: 123456,
          testDk: '123'
        }
      });
      validBidRequests = spec.buildRequests([updateBidParams], bidderRequest);
      expect(validBidRequests).to.be.an('array').that.is.not.empty;
      bidRequest = validBidRequests[0];
    });

    it('Returns valid bidRequest', function () {
      expect(bidRequest).to.exist;
      expect(bidRequest.method).to.exist;
      expect(bidRequest.url).to.exist;
      expect(bidRequest.data).to.exist;
    });

    it('Returns GET method', function() {
      expect(bidRequest.method).to.exist;
      expect(bidRequest.method).to.equal('GET');
    });

    it('should send request to trc via get request with testDk and test param', () => {
      expect(bidRequest.data.test).to.equal(true);
      expect(bidRequest.data.testDk).to.equal('123');
      expect(bidRequest.method).to.equal('GET');
      expect(bidRequest.url).to.equal(ENDPOINT_URL + '/request');
    });
  });

  describe('buildRequests with npi', function () {
    let validBidRequests, bidRequest;
    before(() => {
      const updateBidParams = Object.assign({}, bid, {
        params: {
          adUnitId: 123456,
          npi: '123'
        }
      });
      validBidRequests = spec.buildRequests([updateBidParams], bidderRequest);
      expect(validBidRequests).to.be.an('array').that.is.not.empty;
      bidRequest = validBidRequests[0];
    });

    it('Returns valid bidRequest', function () {
      expect(bidRequest).to.exist;
      expect(bidRequest.method).to.exist;
      expect(bidRequest.url).to.exist;
      expect(bidRequest.data).to.exist;
    });

    it('Returns GET method', function() {
      expect(bidRequest.method).to.exist;
      expect(bidRequest.method).to.equal('GET');
    });

    it('should send request to trc via get request with npi', () => {
      expect(bidRequest.data.test).to.equal(false);
      expect(bidRequest.method).to.equal('GET');
      expect(bidRequest.url).to.equal(ENDPOINT_URL + '/request');
    });
  });

  describe('buildRequests with test npi', function () {
    let validBidRequests, bidRequest;
    before(() => {
      const updateBidParams = Object.assign({}, bid, {
        params: {
          adUnitId: 123456,
          testNPI: '123'
        }
      });
      validBidRequests = spec.buildRequests([updateBidParams], bidderRequest);
      expect(validBidRequests).to.be.an('array').that.is.not.empty;
      bidRequest = validBidRequests[0];
    });

    it('Returns valid bidRequest', function () {
      expect(bidRequest).to.exist;
      expect(bidRequest.method).to.exist;
      expect(bidRequest.url).to.exist;
      expect(bidRequest.data).to.exist;
    });

    it('Returns GET method', function() {
      expect(bidRequest.method).to.exist;
      expect(bidRequest.method).to.equal('GET');
    });

    it('should send request to trc via get request with npi and test param', () => {
      expect(bidRequest.data.test).to.equal(true);
      expect(bidRequest.method).to.equal('GET');
      expect(bidRequest.url).to.equal(ENDPOINT_URL + '/request');
    });
  });

  describe('buildRequests with test dgid', function () {
    let validBidRequests, bidRequest;
    before(() => {
      const updateBidParams = Object.assign({}, bid, {
        params: {
          adUnitId: 123456,
          testDGID: '123'
        }
      });
      validBidRequests = spec.buildRequests([updateBidParams], bidderRequest);
      expect(validBidRequests).to.be.an('array').that.is.not.empty;
      bidRequest = validBidRequests[0];
    });

    it('Returns valid bidRequest', function () {
      expect(bidRequest).to.exist;
      expect(bidRequest.method).to.exist;
      expect(bidRequest.url).to.exist;
      expect(bidRequest.data).to.exist;
    });

    it('Returns GET method', function() {
      expect(bidRequest.method).to.exist;
      expect(bidRequest.method).to.equal('GET');
    });

    it('should send request to trc via get request with dgid and test param', () => {
      expect(bidRequest.data.test).to.equal(true);
      expect(bidRequest.method).to.equal('GET');
      expect(bidRequest.url).to.equal(ENDPOINT_URL + '/request');
    });
  });

  describe('buildRequests with npi hash', function () {
    let validBidRequests, bidRequest;
    before(() => {
      const updateBidParams = Object.assign({}, bid, {
        params: {
          adUnitId: 123456,
          npiHash: '123'
        }
      });
      validBidRequests = spec.buildRequests([updateBidParams], bidderRequest);
      expect(validBidRequests).to.be.an('array').that.is.not.empty;
      bidRequest = validBidRequests[0];
    });

    it('Returns valid bidRequest', function () {
      expect(bidRequest).to.exist;
      expect(bidRequest.method).to.exist;
      expect(bidRequest.url).to.exist;
      expect(bidRequest.data).to.exist;
    });

    it('Returns GET method', function() {
      expect(bidRequest.method).to.exist;
      expect(bidRequest.method).to.equal('GET');
    });

    it('should send request to trc via get request with npi', () => {
      expect(bidRequest.data.test).to.equal(false);
      expect(bidRequest.method).to.equal('GET');
      expect(bidRequest.url).to.equal(ENDPOINT_URL + '/request');
    });
  });

  describe('interpretResponse', function () {
    const serverResponse = {
      body: {
        bidid: '123456789',
        id: '33302780340222111',
        bid: {
          price: 1,
          w: 728,
          h: 90,
          crid: 123456,
          ad: '<script>console.log("ad");</script>',
          mediaType: 'banner'
        },
        meta: {
          cat: ['1', '2', '3', '4'],
          advertiserDomains: ['lassomarketing.io'],
          advertiserName: 'Lasso'
        },
        cur: 'USD',
        netRevenue: false,
        ttl: 300,
      }
    };

    it('should get the correct bid response', function () {
      const expectedResponse = {
        requestId: '123456789',
        bidId: '123456789',
        cpm: 1,
        currency: 'USD',
        width: 728,
        height: 90,
        creativeId: 123456,
        netRevenue: false,
        ttl: 300,
        ad: '<script>console.log("ad");</script>',
        mediaType: 'banner',
        meta: {
          secondaryCatIds: ['1', '2', '3', '4'],
          advertiserDomains: ['lassomarketing.io'],
          advertiserName: 'Lasso',
          mediaType: 'banner'
        }
      };
      const result = spec.interpretResponse(serverResponse);
      expect(Object.keys(result[0])).to.deep.equal(Object.keys(expectedResponse));
      // secondaryCatIds/advertiserDomains are carried on serverResponse.body.meta
      // (a sibling of serverResponse.body.bid, not a property of it) -- assert the
      // actual values, not just the response shape, so a wrong source path is caught.
      expect(result[0]).to.deep.equal(expectedResponse);
    });

    it('should fall back to response.bid.cat/advertiserDomains when response.meta does not carry them', function () {
      // The server may (still, or again in the future) place cat/advertiserDomains
      // directly on the bid object instead of on the sibling meta object. The
      // mapping should be agnostic to which location the server uses.
      const legacyServerResponse = {
        body: {
          bidid: '123456789',
          id: '33302780340222111',
          bid: {
            price: 1,
            w: 728,
            h: 90,
            crid: 123456,
            ad: '<script>console.log("ad");</script>',
            mediaType: 'banner',
            cat: ['5', '6'],
            advertiserDomains: ['legacy-lassomarketing.io']
          },
          meta: {
            advertiserName: 'Lasso'
          },
          cur: 'USD',
          netRevenue: false,
          ttl: 300,
        }
      };
      const result = spec.interpretResponse(legacyServerResponse);
      expect(result[0].meta.secondaryCatIds).to.deep.equal(['5', '6']);
      expect(result[0].meta.advertiserDomains).to.deep.equal(['legacy-lassomarketing.io']);
    });
  });

  describe('onTimeout', () => {
    it('should send timeout', () => {
      const timeoutData = {
        bidder: 'lasso',
        auctionId: 'cfa6f46d-4584-46e1-9c00-54769abb51e3',
        dUnitCode: 'adunit-code',
        bidId: '123a456b789',
        params: {
          adUnitId: 123456,
        },
        timeout: 3000
      };
      spec.onTimeout(timeoutData);

      expect(server.requests[0].method).to.equal('POST');
      expect(server.requests[0].url).to.equal(ENDPOINT_URL + '/timeout');
      expect(JSON.parse(server.requests[0].requestBody)).to.deep.equal(timeoutData);
    });
  });

  describe('onBidWon', () => {
    it('should send bid won request', () => {
      spec.onBidWon(bid);

      expect(server.requests[0].method).to.equal('POST');
      expect(server.requests[0].url).to.equal(ENDPOINT_URL + '/won');
      expect(JSON.parse(server.requests[0].requestBody)).to.deep.equal(bid);
    });
  });
});
