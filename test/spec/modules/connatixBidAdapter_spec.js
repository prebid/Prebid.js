import { expect } from 'chai';
import sinon from 'sinon';
import { config } from 'src/config.js';
import {
  _getBidRequests,
  detectViewability as connatixDetectViewability,
  getBidFloor as connatixGetBidFloor,
  _getMinSize as connatixGetMinSize,
  hasQueryParams as connatixHasQueryParams,
  readFromLocalStorage as connatixReadFromLocalStorage,
  saveInLocalStorage as connatixSaveInLocalStorage,
  spec,
  storage, dep
} from '../../../modules/connatixBidAdapter.js';
import adapterManager from '../../../src/adapterManager.js';
import * as utils from '../../../src/utils.js';
import { BANNER, VIDEO } from '../../../src/mediaTypes.js';
import * as winDimensions from '../../../src/utils/winDimensions.js';
import * as adUnits from 'src/utils/adUnits';

const BIDDER_CODE = 'connatix';

describe('connatixBidAdapter', function () {
  let bid;

  function mockBidRequest() {
    const mediaTypes = {
      banner: {
        sizes: [16, 9],
      }
    };
    return {
      bidId: 'testing',
      bidder: 'connatix',
      params: {
        placementId: '30e91414-545c-4f45-a950-0bec9308ff22'
      },
      mediaTypes
    };
  };

  function addVideoToBidMock(bid) {
    const mediaTypes = {
      video: {
        context: 'instream',
        w: 1280,
        h: 720,
        playerSize: [1280, 720],
        placement: 1,
        plcmt: 1,
        api: [1, 2],
        mimes: ['video/mp4', 'application/javascript'],
        minduration: 30,
        maxduration: 60,
        startdelay: 0,
      }
    };

    bid.mediaTypes = mediaTypes;
  }

  describe('connatixGetMinSize', () => {
    it('should return the smallest size based on area', () => {
      const sizes = [
        { w: 300, h: 250 },
        { w: 728, h: 90 },
        { w: 160, h: 600 }
      ];
      const result = connatixGetMinSize(sizes);
      expect(result).to.deep.equal({ w: 728, h: 90 });
    });

    it('should handle an array with one size', () => {
      const sizes = [{ w: 300, h: 250 }];
      const result = connatixGetMinSize(sizes);
      expect(result).to.deep.equal({ w: 300, h: 250 });
    });

    it('should handle empty array', () => {
      const sizes = [];
      const result = connatixGetMinSize(sizes);
      expect(result).to.be.undefined;
    });
  });

  describe('detectViewability', () => {
    let element;
    let topDocument;
    let getBoundingClientRectStub;
    let topWinMock;
    let querySelectorStub;
    let getElementStub;
    let sandbox;

    beforeEach(() => {
      sandbox = sinon.createSandbox();
      // An element of the top document, which the tests treat as the page (inIframe() is false): one of the test
      // frame's document would be offset and clipped by that frame, which on a phone isn't at the top left.
      topDocument = utils.getWindowTop().document;
      element = topDocument.createElement('div');
      // Attached, as percentInView treats detached elements as out of view. Fixed, so that none of the top page's
      // ancestors clip it: its root is overflow: hidden and as large as the real viewport, which on a phone is
      // smaller than the stubbed one.
      element.style.position = 'fixed';
      topDocument.body.appendChild(element);
      getBoundingClientRectStub = sandbox.stub(element, 'getBoundingClientRect');

      topWinMock = {
        document: {
          visibilityState: 'visible'
        },
        innerWidth: 800,
        innerHeight: 600
      };

      querySelectorStub = sandbox.stub(document, 'querySelector');
      getElementStub = sandbox.stub(adUnits, 'getAdUnitElement');
      sandbox.stub(winDimensions, 'getWinDimensions').callsFake(() => (
        {
          document: {
            documentElement: {
              clientWidth: topWinMock.innerWidth,
              clientHeight: topWinMock.innerHeight
            }
          }
        }
      ));
    });

    afterEach(() => {
      sandbox.restore();
      element.remove();
    });

    it('should return 100% viewability when the element is fully within view and has a valid viewabilityContainerIdentifier', () => {
      sandbox.stub(utils, 'inIframe').returns(false);
      sandbox.stub(utils, 'getWindowTop').returns(topWinMock);

      const bid = {
        params: { viewabilityContainerIdentifier: '#validElement' },
        adUnitCode: 'adUnitCode123',
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        sizes: [[300, 250]]
      };

      getBoundingClientRectStub.returns({
        left: 100,
        top: 100,
        right: 400,
        bottom: 350,
        width: 300,
        height: 250
      });

      querySelectorStub.withArgs('#validElement').returns(element);
      getElementStub.returns(null);

      const result = connatixDetectViewability(bid);

      // Expected calculation: the element is fully in view, so 100% viewability
      expect(result).to.equal(100);
    });

    it('should find the viewabilityContainerIdentifier element in the top document when the current one lacks it', () => {
      const topQuerySelector = sinon.stub();
      topQuerySelector.withArgs('#validElement').returns(element);
      topWinMock.document.querySelector = topQuerySelector;
      sandbox.stub(utils, 'inIframe').returns(false);
      sandbox.stub(utils, 'getWindowTop').returns(topWinMock);

      const bid = {
        params: { viewabilityContainerIdentifier: '#validElement' },
        adUnitCode: 'adUnitCode123',
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        sizes: [[300, 250]]
      };

      getBoundingClientRectStub.returns({
        left: 100,
        top: 100,
        right: 400,
        bottom: 350,
        width: 300,
        height: 250
      });
      getElementStub.returns(null);

      expect(connatixDetectViewability(bid)).to.equal(100);
      sinon.assert.calledWith(topQuerySelector, '#validElement');
    });

    it('should use getElementById and return 100% viewability when viewabilityContainerIdentifier is an ID without # prefix', () => {
      sandbox.stub(utils, 'inIframe').returns(false);
      sandbox.stub(utils, 'getWindowTop').returns(topWinMock);

      const bid = {
        params: { viewabilityContainerIdentifier: 'validElement' },
        adUnitCode: 'adUnitCode123',
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        sizes: [[300, 250]]
      };

      getBoundingClientRectStub.returns({
        left: 100,
        top: 100,
        right: 400,
        bottom: 350,
        width: 300,
        height: 250
      });

      const getElementByIdStub = sandbox.stub(document, 'getElementById');
      getElementByIdStub.withArgs('validElement').returns(element);

      const result = connatixDetectViewability(bid);

      expect(result).to.equal(100);
      expect(getElementByIdStub.calledWith('validElement')).to.be.true;
    });

    it('should fall back to using bid sizes and adUnitCode when the viewabilityContainerIdentifier is invalid or was not provided', () => {
      sandbox.stub(utils, 'inIframe').returns(false);
      sandbox.stub(utils, 'getWindowTop').returns(topWinMock);

      const bid = {
        params: { viewabilityContainerIdentifier: '#invalidElement' },
        adUnitCode: 'adUnitCode123',
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        sizes: [[300, 250]]
      };

      getBoundingClientRectStub.returns({
        left: 200,
        top: 100,
        right: 500,
        bottom: 350,
        width: 300,
        height: 250
      });

      querySelectorStub.withArgs('#invalidElement').returns(null);
      getElementStub.returns(element);

      const result = connatixDetectViewability(bid);

      expect(result).to.equal(100); // Full viewability
    });

    it('should use the adUnitCode as a fallback when querying an element fails due to a browser error, and return 100% viewability because adUnitCode container is fully in view', () => {
      sandbox.stub(utils, 'inIframe').returns(false);
      sandbox.stub(utils, 'getWindowTop').returns(topWinMock);

      const bid = {
        params: { viewabilityContainerIdentifier: '#invalidElement' },
        adUnitCode: 'adUnitCode123',
        sizes: [[300, 250]]
      };

      // Simulate an error when querying the element
      querySelectorStub.withArgs('#invalidElement').throws(new Error('Query failed'));

      getBoundingClientRectStub.returns({
        left: 100,
        top: 100,
        right: 400,
        bottom: 350,
        width: 300,
        height: 250
      });

      // The fallback should use the adUnitCode to find the element
      getElementStub.returns(element);

      const result = connatixDetectViewability(bid);

      expect(result).to.equal(100); // Expect the fallback to work and return 100% viewability
    });

    it('should return null when querying the element by the provided identifier fails and the adUnitCode viewability container is unavailable', () => {
      const bid = {
        params: { viewabilityContainerIdentifier: '#invalidElement' },
        adUnitCode: 'adUnitCode123',
        sizes: [[300, 250]]
      };

      // Simulate an error when querying the element
      querySelectorStub.withArgs('#invalidElement').throws(new Error('Query failed'));
      getElementStub.returns(null);

      getBoundingClientRectStub.returns({
        left: 100,
        top: 100,
        right: 400,
        bottom: 350,
        width: 300,
        height: 250
      });

      const result = connatixDetectViewability(bid);

      expect(result).to.equal(null);
    });
  });

  describe('_getBidRequests', function () {
    let bid;

    // Mock a bid request similar to the one already used in connatixBidAdapter tests
    function mockBidRequest() {
      const mediaTypes = {
        banner: {
          sizes: [16, 9],
        }
      };
      return {
        bidId: 'testing',
        bidder: 'connatix',
        params: {
          placementId: '30e91414-545c-4f45-a950-0bec9308ff22',
          viewabilityContainerIdentifier: 'viewabilityId',
        },
        mediaTypes,
        sizes: [300, 250]
      };
    }

    it('should map valid bid requests and include the expected fields', function () {
      bid = mockBidRequest();

      const result = _getBidRequests([bid]);

      expect(result).to.have.lengthOf(1);
      expect(result[0]).to.have.property('bidId', bid.bidId);
      expect(result[0]).to.have.property('mediaTypes', bid.mediaTypes);
      expect(result[0]).to.have.property('sizes', bid.sizes);
      expect(result[0]).to.have.property('placementId', bid.params.placementId);
      expect(result[0]).to.have.property('hasViewabilityContainerId', true);
    });

    it('should set hasViewabilityContainerId to false when viewabilityContainerIdentifier is absent', function () {
      bid = mockBidRequest();
      delete bid.params.viewabilityContainerIdentifier;

      const result = _getBidRequests([bid]);

      expect(result[0]).to.have.property('hasViewabilityContainerId', false);
    });

    it('should call getBidFloor for each bid and return the correct floor value', function () {
      bid = mockBidRequest();
      const floorValue = 5;

      // Mock getFloor method on bid
      bid.getFloor = function() {
        return { floor: floorValue };
      };

      const result = _getBidRequests([bid]);

      expect(result[0]).to.have.property('floor', floorValue);
    });

    it('should return floor as 0 if getBidFloor throws an error', function () {
      bid = mockBidRequest();

      // Mock getFloor method to throw an error
      bid.getFloor = function() {
        throw new Error('error');
      };

      const result = _getBidRequests([bid]);

      expect(result[0]).to.have.property('floor', 0);
    });

    it('should include gpid when present in ortb2Imp.ext.gpid', function () {
      bid = mockBidRequest();
      bid.ortb2Imp = { ext: { gpid: '/1234/homepage/top' } };

      const result = _getBidRequests([bid]);

      expect(result[0]).to.have.property('gpid', '/1234/homepage/top');
    });

    it('should not include gpid when ortb2Imp is absent', function () {
      bid = mockBidRequest();

      const result = _getBidRequests([bid]);

      expect(result[0]).to.not.have.property('gpid');
    });

    it('should not include gpid when ortb2Imp.ext.gpid is empty or not a string', function () {
      bid = mockBidRequest();
      bid.ortb2Imp = { ext: { gpid: '' } };
      expect(_getBidRequests([bid])[0]).to.not.have.property('gpid');

      bid.ortb2Imp = { ext: { gpid: 123 } };
      expect(_getBidRequests([bid])[0]).to.not.have.property('gpid');

      bid.ortb2Imp = { ext: {} };
      expect(_getBidRequests([bid])[0]).to.not.have.property('gpid');
    });

    it('should not include gpid when ortb2Imp.ext.gpid is null', function () {
      bid = mockBidRequest();
      bid.ortb2Imp = { ext: { gpid: null } };

      const result = _getBidRequests([bid]);

      expect(result[0]).to.not.have.property('gpid');
    });

    it('should not include gpid when ortb2Imp has no ext', function () {
      bid = mockBidRequest();
      bid.ortb2Imp = {};

      const result = _getBidRequests([bid]);

      expect(result[0]).to.not.have.property('gpid');
    });
  });

  describe('onTimeout', function () {
    let ajaxStub;

    beforeEach(() => {
      ajaxStub = sinon.stub(spec, 'triggerEvent');
    });

    afterEach(() => {
      ajaxStub.restore();
    });

    it('call event if bidder is connatix', () => {
      spec.onTimeout([{ bidder: 'connatix', timeout: 500 }]);
      expect(ajaxStub.calledOnce).to.equal(true);

      const data = ajaxStub.firstCall.args[0];
      expect(data.type).to.equal('Timeout');
      expect(data.timeout).to.equal(500);
    });

    it('timeout event is not triggered if bidder is not connatix', () => {
      spec.onTimeout([{ bidder: 'other', timeout: 500 }]);
      expect(ajaxStub.notCalled).to.equal(true);
    });
  });

  describe('onBidWon', function () {
    let ajaxStub;

    beforeEach(() => {
      ajaxStub = sinon.stub(spec, 'triggerEvent');
    });

    afterEach(() => {
      ajaxStub.restore();
    });

    it('calls triggerEvent with correct data when bidWinData is provided', () => {
      const bidWinData = {
        bidder: 'connatix',
        cpm: 2.5,
        requestId: 'abc123',
        bidId: 'dasdas-dsawda-dwaddw-dwdwd',
        adUnitCode: 'adunit_1',
        timeToRespond: 300,
        auctionId: 'auction_456',
      };

      spec.onBidWon(bidWinData);
      expect(ajaxStub.calledOnce).to.equal(true);

      const eventData = ajaxStub.firstCall.args[0];
      expect(eventData.type).to.equal('BidWon');
      expect(eventData.bestBidBidder).to.equal('connatix');
      expect(eventData.bestBidPrice).to.equal(2.5);
      expect(eventData.requestId).to.equal('abc123');
      expect(eventData.bidId).to.equal('dasdas-dsawda-dwaddw-dwdwd');
      expect(eventData.adUnitCode).to.equal('adunit_1');
      expect(eventData.timeToRespond).to.equal(300);
      expect(eventData.auctionId).to.equal('auction_456');
    });

    it('does not call triggerEvent if bidWinData is null', () => {
      spec.onBidWon(null);
      expect(ajaxStub.notCalled).to.equal(true);
    });

    it('does not call triggerEvent if bidWinData is undefined', () => {
      spec.onBidWon(undefined);
      expect(ajaxStub.notCalled).to.equal(true);
    });
  });

  describe('triggerEvent', function () {
    let ajaxStub;

    beforeEach(() => {
      ajaxStub = sinon.stub(dep, 'ajax');
    });

    afterEach(() => {
      ajaxStub.restore();
    });

    it('should call ajax with the correct parameters', () => {
      const data = { type: 'BidWon', bestBidBidder: 'bidder1', bestBidPrice: 1.5, requestId: 'req123', adUnitCode: 'ad123', timeToRespond: 250, auctionId: 'auc123', context: {} };
      spec.triggerEvent(data);

      expect(ajaxStub.calledOnce).to.equal(true);
      const [url, , payload, options] = ajaxStub.firstCall.args;
      expect(url).to.equal('https://capi.connatix.com/tr/am');
      expect(payload).to.equal(JSON.stringify(data));
      expect(options.method).to.equal('POST');
      expect(options.withCredentials).to.equal(false);
    });
  });

  describe('isBidRequestValid', function () {
    this.beforeEach(function () {
      bid = mockBidRequest();
    });

    it('Should return true if all required fileds are present', function () {
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });
    it('Should return false if bidId is missing', function () {
      delete bid.bidId;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
    it('Should return false if params object is missing', function () {
      delete bid.params;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
    it('Should return false if placementId is missing from params', function () {
      delete bid.params.placementId;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
    it('Should return false if mediaTypes is missing', function () {
      delete bid.mediaTypes;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
    it('Should return false if both banner and video are missing from mediaTypes', function () {
      delete bid.mediaTypes.banner;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
    it('Should return false if sizes is missing from banner object', function () {
      delete bid.mediaTypes.banner.sizes;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
    it('Should return false if sizes is not an array', function () {
      bid.mediaTypes.banner.sizes = 'test';
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
    it('Should return false if sizes is an empty array', function () {
      bid.mediaTypes.banner.sizes = [];
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
    it('Should return true if video is set correctly', function () {
      addVideoToBidMock(bid);
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });
    it('Should return true if add an extra field was added to the bidRequest', function () {
      bid.params.test = 1;
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });
  });

  describe('buildRequests', function () {
    let serverRequest;
    let setDataInLocalStorageStub;
    const bidderRequest = {
      refererInfo: {
        canonicalUrl: '',
        numIframes: 0,
        reachedTop: true,
        referer: 'http://example.com',
        stack: ['http://example.com']
      },
      gdprConsent: {
        consentString: 'BOJ/P2HOJ/P2HABABMAAAAAZ+A==',
        vendorData: {},
        gdprApplies: true
      },
      uspConsent: '1YYY',
      gppConsent: {
        gppString: 'BOJ/P2HOJ/P2HABABMAAAAAZ+A==',
        applicableSections: [7]
      },
      ortb2: {
        site: {
          data: {
            pageType: 'article'
          }
        }
      }
    };

    this.beforeEach(function () {
      const mockIdentityProviderData = { mockKey: 'mockValue' };
      setDataInLocalStorageStub = sinon.stub(storage, 'setDataInLocalStorage');
      connatixSaveInLocalStorage('test_ids_cnx', mockIdentityProviderData);

      bid = mockBidRequest();
      serverRequest = spec.buildRequests([bid], bidderRequest);
    });

    this.afterEach(function() {
      setDataInLocalStorageStub.restore();
    });

    it('Creates a ServerRequest object with method, URL and data', function () {
      expect(serverRequest).to.exist;
      expect(serverRequest.method).to.exist;
      expect(serverRequest.url).to.exist;
      expect(serverRequest.data).to.exist;
    });
    it('Returns POST method', function () {
      expect(serverRequest.method).to.equal('POST');
    });
    it('Returns valid URL', function () {
      expect(serverRequest.url).to.equal('https://capi.connatix.com/rtb/hba');
    });
    it('Returns request payload', function () {
      expect(serverRequest.data).to.not.empty;
    });
    it('Validate request payload', function () {
      expect(serverRequest.data.bidRequests[0].bidId).to.equal(bid.bidId);
      expect(serverRequest.data.bidRequests[0].placementId).to.equal(bid.params.placementId);
      expect(serverRequest.data.bidRequests[0].floor).to.equal(0);
      expect(serverRequest.data.bidRequests[0].mediaTypes).to.equal(bid.mediaTypes);
      expect(serverRequest.data.bidRequests[0].sizes).to.equal(bid.mediaTypes.sizes);
      expect(serverRequest.data.refererInfo).to.equal(bidderRequest.refererInfo);
      expect(serverRequest.data.gdprConsent).to.equal(bidderRequest.gdprConsent);
      expect(serverRequest.data.uspConsent).to.equal(bidderRequest.uspConsent);
      expect(serverRequest.data.gppConsent).to.equal(bidderRequest.gppConsent);
      expect(serverRequest.data.ortb2).to.equal(bidderRequest.ortb2);
      expect(serverRequest.data.identityProviderData).to.deep.equal({ mockKey: 'mockValue' });
    });
  });

  describe('interpretResponse', function () {
    const CustomerId = '99f20d18-c4b4-4a28-3d8e-d43e2c8cb4ac';
    const PlayerId = 'e4984e88-9ff4-45a3-8b9d-33aabcad634f';
    const Bid = { Cpm: 0.1, RequestId: '2f897340c4eaa3', Ttl: 86400, CustomerId, PlayerId, Lurl: 'test-lurl' };

    let serverResponse;
    this.beforeEach(function () {
      serverResponse = {
        body: {
          Bids: [Bid]
        },
        headers: function() { }
      };
    });

    it('Should return an empty array if Bids is null', function () {
      serverResponse.body.Bids = null;

      const response = spec.interpretResponse(serverResponse);
      expect(response).to.be.an('array').that.is.empty;
    });

    it('Should return an empty array if Bids is empty array', function () {
      serverResponse.body.Bids = [];
      const response = spec.interpretResponse(serverResponse);
      expect(response).to.be.an('array').that.is.empty;
    });

    it('Should return one bid response for one bid', function() {
      const bidResponses = spec.interpretResponse(serverResponse);
      expect(bidResponses.length).to.equal(1);
    });

    it('Should contains the same values as in the serverResponse', function() {
      const bidResponses = spec.interpretResponse(serverResponse);

      const [bidResponse] = bidResponses;
      expect(bidResponse.requestId).to.equal(serverResponse.body.Bids[0].RequestId);
      expect(bidResponse.cpm).to.equal(serverResponse.body.Bids[0].Cpm);
      expect(bidResponse.ttl).to.equal(serverResponse.body.Bids[0].Ttl);
      expect(bidResponse.currency).to.equal('USD');
      expect(bidResponse.mediaType).to.equal(BANNER);
      expect(bidResponse.netRevenue).to.be.true;
      expect(bidResponse.lurl).to.equal('test-lurl');
    });

    it('Should return n bid responses for n bids', function() {
      serverResponse.body.Bids = [{ ...Bid }, { ...Bid }];

      const firstBidCpm = 4;
      serverResponse.body.Bids[0].Cpm = firstBidCpm;

      const secondBidCpm = 13;
      serverResponse.body.Bids[1].Cpm = secondBidCpm;

      const bidResponses = spec.interpretResponse(serverResponse);
      expect(bidResponses.length).to.equal(2);

      expect(bidResponses[0].cpm).to.equal(firstBidCpm);
      expect(bidResponses[1].cpm).to.equal(secondBidCpm);
    });

    it('Should contain specific values for banner bids', function () {
      const adHtml = 'ad html';
      serverResponse.body.Bids = [{ ...Bid, Ad: adHtml }];

      const bidResponses = spec.interpretResponse(serverResponse);
      const [bidResponse] = bidResponses;

      expect(bidResponse.vastXml).to.be.undefined;
      expect(bidResponse.ad).to.equal(adHtml);
      expect(bidResponse.mediaType).to.equal(BANNER);
    });

    it('Should contain specific values for video bids', function () {
      const adVastXml = 'ad vast xml';
      serverResponse.body.Bids = [{ ...Bid, VastXml: adVastXml }];

      const bidResponses = spec.interpretResponse(serverResponse);
      const [bidResponse] = bidResponses;

      expect(bidResponse.ad).to.be.undefined;
      expect(bidResponse.vastXml).to.equal(adVastXml);
      expect(bidResponse.mediaType).to.equal(VIDEO);
    });
  });

  describe('getUserSyncs', function() {
    const CustomerId = '99f20d18-c4b4-4a28-3d8e-d43e2c8cb4ac';
    const PlayerId = 'e4984e88-9ff4-45a3-8b9d-33aabcad634f';
    const UserSyncEndpoint = 'https://connatix.com/sync';
    const UserSyncEndpointWithParams = 'https://connatix.com/sync?param1=value1';
    const PixelSyncEndpoint = 'https://connatix.com/pixel';
    const PixelSyncEndpointWithParams = 'https://connatix.com/pixel?param1=value1';
    const Bid = { Cpm: 0.1, RequestId: '2f897340c4eaa3', Ttl: 86400, CustomerId, PlayerId };

    const serverResponse = {
      body: {
        UserSyncEndpoint,
        PixelSyncEndpoint,
        Bids: [Bid]
      },
      headers: function() { }
    };
    const serverResponse2 = {
      body: {
        UserSyncEndpoint: UserSyncEndpointWithParams,
        PixelSyncEndpoint: PixelSyncEndpointWithParams,
        Bids: [Bid]
      },
      headers: function() { }
    };
    const serverResponseNullPixel = {
      body: {
        UserSyncEndpoint,
        PixelSyncEndpoint: null,
        Bids: [Bid]
      },
      headers: function() { }
    };
    const serverResponseNoPixel = {
      body: {
        UserSyncEndpoint,
        Bids: [Bid]
      },
      headers: function() { }
    };

    afterEach(() => {
      config.resetConfig();
    });

    it('Should return an empty array when both iframeEnabled and pixelEnabled are false', function () {
      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: false }, [serverResponse], {}, {}, {})).to.be.an('array').that.is.empty;
    });
    it('Should return an empty array when serverResponses is an empty array', function () {
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [], {}, {}, {})).to.be.an('array').that.is.empty;
    });
    it('Should return an empty array when serverResponses is not defined or null', function () {
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, undefined, {}, {}, {})).to.be.an('array').that.is.empty;
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, null, {}, {}, {})).to.be.an('array').that.is.empty;
    });
    it('Should return an empty array when the response body is missing', function () {
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [{ headers: function() { } }], {}, {}, {})).to.be.an('array').that.is.empty;
    });
    it('Should return one user sync object when iframeEnabled is true and serverResponses is not an empty array', function () {
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [serverResponse], {}, {}, {})).to.be.an('array').that.has.lengthOf(1);
    });
    it('Should prefer the iframe sync when both iframeEnabled and pixelEnabled are true', function () {
      const userSyncList = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [serverResponse], undefined, undefined, undefined);
      expect(userSyncList).to.have.lengthOf(1);
      expect(userSyncList[0]).to.deep.equal({ type: 'iframe', url: UserSyncEndpoint });
    });
    it('Should return an image sync with PixelSyncEndpoint when only pixelEnabled is true', function () {
      const userSyncList = spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [serverResponse], undefined, undefined, undefined);
      expect(userSyncList).to.have.lengthOf(1);
      expect(userSyncList[0]).to.deep.equal({ type: 'image', url: PixelSyncEndpoint });
    });
    it('Should append consent params to the image sync url', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: false, pixelEnabled: true },
        [serverResponse],
        { gdprApplies: true, consentString: 'test&2' },
        '1YYYN',
        { gppString: 'GPP', applicableSections: [2, 4] },
        true
      );
      expect(userSyncList[0].type).to.equal('image');
      expect(userSyncList[0].url).to.equal(`${PixelSyncEndpoint}?gdpr=1&gdpr_consent=test%262&us_privacy=1YYYN&gpp=GPP&gpp_sid=2,4&coppa=1`);
    });
    it('Should append consent params to the image sync url with & when it already has query params', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: false, pixelEnabled: true },
        [serverResponse2],
        { gdprApplies: false },
        undefined,
        undefined
      );
      expect(userSyncList[0].url).to.equal(`${PixelSyncEndpointWithParams}&gdpr=0`);
    });
    it('Should return an empty array when only pixelEnabled is true and PixelSyncEndpoint is null', function () {
      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [serverResponseNullPixel], {}, {}, {})).to.be.an('array').that.is.empty;
    });
    it('Should return an empty array when only pixelEnabled is true and PixelSyncEndpoint is missing', function () {
      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [serverResponseNoPixel], {}, {}, {})).to.be.an('array').that.is.empty;
    });
    it('Should fall back to the image sync when iframeEnabled is true but UserSyncEndpoint is missing', function () {
      const response = { body: { PixelSyncEndpoint, Bids: [Bid] }, headers: function() { } };
      const userSyncList = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [response], undefined, undefined, undefined);
      expect(userSyncList).to.deep.equal([{ type: 'image', url: PixelSyncEndpoint }]);
    });
    it('Should return an empty array when iframeEnabled is true, pixelEnabled is false and UserSyncEndpoint is missing', function () {
      const response = { body: { PixelSyncEndpoint, Bids: [Bid] }, headers: function() { } };
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: false }, [response], {}, {}, {})).to.be.an('array').that.is.empty;
    });
    it('Should register the message listener only for the iframe sync', function () {
      const addListener = sinon.stub(window, 'addEventListener');
      try {
        spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [serverResponse], undefined, undefined, undefined);
        expect(addListener.calledWith('message')).to.be.false;

        spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [serverResponse], undefined, undefined, undefined);
        expect(addListener.calledWith('message')).to.be.true;
      } finally {
        addListener.restore();
      }
    });
    it('Should store identity data and remove the listener when the iframe posts the resolved message', function () {
      const sandbox = sinon.createSandbox();
      const addListener = sandbox.stub(window, 'addEventListener');
      sandbox.stub(storage, 'setDataInLocalStorage');
      try {
        spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [serverResponse], undefined, undefined, undefined);
        const handler = addListener.firstCall.args[1];
        const target = { removeEventListener: sinon.spy() };
        const payload = { supplementalEids: [{ provider: 2, group: 1, eidsList: ['123'] }] };

        // ignored: wrong origin
        handler.call(target, { data: { cnx: { message: 'cnx_all_identity_providers_resolved', data: payload } }, origin: 'https://evil.com', stopImmediatePropagation: sinon.spy() });
        expect(storage.setDataInLocalStorage.notCalled).to.be.true;

        // collection updated: stored, listener kept
        handler.call(target, { data: { cnx: { message: 'cnx_identity_provider_collection_updated', data: payload } }, origin: 'https://cds.connatix.com', stopImmediatePropagation: sinon.spy() });
        expect(storage.setDataInLocalStorage.calledOnceWith('cnx_user_ids', JSON.stringify(payload))).to.be.true;
        expect(target.removeEventListener.notCalled).to.be.true;

        // all providers resolved: stored, listener removed, propagation stopped
        const resolved = { data: { cnx: { message: 'cnx_all_identity_providers_resolved', data: payload } }, origin: 'https://cds.connatix.com', stopImmediatePropagation: sinon.spy() };
        handler.call(target, resolved);
        expect(storage.setDataInLocalStorage.calledTwice).to.be.true;
        expect(target.removeEventListener.calledOnceWith('message', handler)).to.be.true;
        expect(resolved.stopImmediatePropagation.calledOnce).to.be.true;

        // resolved without data: nothing stored
        handler.call(target, { data: { cnx: { message: 'cnx_all_identity_providers_resolved' } }, origin: 'https://cds.connatix.com', stopImmediatePropagation: sinon.spy() });
        expect(storage.setDataInLocalStorage.calledTwice).to.be.true;
      } finally {
        sandbox.restore();
      }
    });
    it('Should return a list containing a single object having type: iframe and url: syncUrl', function () {
      const userSyncList = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [serverResponse], undefined, undefined, undefined);
      const { type, url } = userSyncList[0];
      expect(type).to.equal('iframe');
      expect(url).to.equal(UserSyncEndpoint);
    });
    it('Should append gdpr: 0 if gdprConsent object is provided but gdprApplies field is not provided', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: true, pixelEnabled: true },
        [serverResponse],
        {},
        undefined,
        undefined
      );
      const { url } = userSyncList[0];
      expect(url).to.equal(`${UserSyncEndpoint}?gdpr=0`);
    });
    it('Should append gdpr having the value of gdprApplied if gdprConsent object is present and have gdprApplies field', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: true, pixelEnabled: true },
        [serverResponse],
        { gdprApplies: true },
        undefined,
        undefined
      );
      const { url } = userSyncList[0];
      expect(url).to.equal(`${UserSyncEndpoint}?gdpr=1`);
    });
    it('Should append gdpr_consent if gdprConsent object is present and have gdprApplies field', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: true, pixelEnabled: true },
        [serverResponse],
        { gdprApplies: true, consentString: 'alabala' },
        undefined,
        undefined
      );
      const { url } = userSyncList[0];
      expect(url).to.equal(`${UserSyncEndpoint}?gdpr=1&gdpr_consent=alabala`);
    });
    it('Should encodeURI gdpr_consent corectly', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: true, pixelEnabled: true },
        [serverResponse],
        { gdprApplies: true, consentString: 'test&2' },
        undefined,
        undefined
      );
      const { url } = userSyncList[0];
      expect(url).to.equal(`${UserSyncEndpoint}?gdpr=1&gdpr_consent=test%262`);
    });
    it('Should append usp_consent to the url if uspConsent is provided', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: true, pixelEnabled: true },
        [serverResponse],
        { gdprApplies: true, consentString: 'test&2' },
        '1YYYN',
        undefined
      );
      const { url } = userSyncList[0];
      expect(url).to.equal(`${UserSyncEndpoint}?gdpr=1&gdpr_consent=test%262&us_privacy=1YYYN`);
    });
    it('Should append gpp and gpp_sid to the url if gppConsent param is provided', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: true, pixelEnabled: true },
        [serverResponse],
        { gdprApplies: true, consentString: 'test&2' },
        '1YYYN',
        { gppString: 'GPP', applicableSections: [2, 4] }
      );
      const { url } = userSyncList[0];
      expect(url).to.equal(`${UserSyncEndpoint}?gdpr=1&gdpr_consent=test%262&us_privacy=1YYYN&gpp=GPP&gpp_sid=2,4`);
    });
    it('Should correctly append all consents to the sync url if the url contains query params', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: true, pixelEnabled: true },
        [serverResponse2],
        { gdprApplies: true, consentString: 'test&2' },
        '1YYYN',
        { gppString: 'GPP', applicableSections: [2, 4] }
      );
      const { url } = userSyncList[0];
      expect(url).to.equal(`${UserSyncEndpointWithParams}&gdpr=1&gdpr_consent=test%262&us_privacy=1YYYN&gpp=GPP&gpp_sid=2,4`);
    });
    it('Should append coppa to the url if coppa is true', function () {
      const userSyncList = spec.getUserSyncs(
        { iframeEnabled: true, pixelEnabled: true },
        [serverResponse],
        { gdprApplies: true, consentString: 'test&2' },
        '1YYYN',
        { gppString: 'GPP', applicableSections: [2, 4] },
        true
      );
      const { url } = userSyncList[0];
      expect(url).to.equal(`${UserSyncEndpoint}?gdpr=1&gdpr_consent=test%262&us_privacy=1YYYN&gpp=GPP&gpp_sid=2,4&coppa=1`);
    });
  });

  describe('userIdAsEids', function() {
    let validBidRequests;

    this.beforeEach(function () {
      bid = mockBidRequest();
      validBidRequests = [bid];
    });

    it('Connatix adapter reads EIDs from Prebid user models and adds it to Request', function() {
      validBidRequests[0].userIdAsEids = [{
        'source': 'adserver.org',
        'uids': [{
          'id': 'TTD_ID_FROM_USER_ID_MODULE',
          'atype': 1,
          'ext': {
            'stype': 'ppuid',
            'rtiPartner': 'TDID'
          }
        }]
      },
      {
        'source': 'pubserver.org',
        'uids': [{
          'id': 'TDID_FROM_USER_ID_MODULE',
          'atype': 1
        }]
      }];
      const serverRequest = spec.buildRequests(validBidRequests, {});
      expect(serverRequest.data.userIdList).to.deep.equal(validBidRequests[0].userIdAsEids);
    });
  });

  describe('isConnatix', function () {
    let aliasRegistryStub;

    beforeEach(() => {
      aliasRegistryStub = sinon.stub(adapterManager, 'aliasRegistry').value({});
    });

    afterEach(() => {
      aliasRegistryStub.restore();
    });

    it('should return false if aliasName is undefined or null', () => {
      expect(spec.isConnatix(undefined)).to.be.false;
      expect(spec.isConnatix(null)).to.be.false;
    });

    it('should return true if aliasName matches BIDDER_CODE', () => {
      const aliasName = BIDDER_CODE;
      expect(spec.isConnatix(aliasName)).to.be.true;
    });

    it('should return true if aliasName is mapped to BIDDER_CODE in aliasRegistry', () => {
      const aliasName = 'connatixAlias';
      aliasRegistryStub.value({ 'connatixAlias': BIDDER_CODE });
      expect(spec.isConnatix(aliasName)).to.be.true;
    });

    it('should return false if aliasName does not match BIDDER_CODE', () => {
      const aliasName = 'otherBidder';
      expect(spec.isConnatix(aliasName)).to.be.false;
    });

    it('should return false if aliasName is mapped to a different bidder in aliasRegistry', () => {
      const aliasName = 'someOtherAlias';
      aliasRegistryStub.value({ 'someOtherAlias': 'otherBidder' });
      expect(spec.isConnatix(aliasName)).to.be.false;
    });
  });

  describe('getBidFloor', function () {
    this.beforeEach(function () {
      bid = mockBidRequest();
    });

    it('Should return 0 if both getFloor method and bidfloor param from bid are absent.', function () {
      const floor = connatixGetBidFloor(bid);
      expect(floor).to.equal(0);
    });

    it('Should return the value of the bidfloor parameter if the getFloor method is not defined but the bidfloor parameter is defined', function () {
      const floorValue = 3;
      bid.params.bidfloor = floorValue;

      const floor = connatixGetBidFloor(bid);
      expect(floor).to.equal(floorValue);
    });

    it('Should return the value of the getFloor method if the getFloor method is defined but the bidfloor parameter is not defined', function () {
      const floorValue = 7;
      bid.getFloor = function() {
        return { floor: floorValue };
      };

      const floor = connatixGetBidFloor(bid);
      expect(floor).to.equal(floorValue);
    });

    it('Should return the value of the getFloor method if both getFloor method and bidfloor parameter are defined', function () {
      const floorParamValue = 3;
      bid.params.bidfloor = floorParamValue;

      const floorMethodValue = 7;
      bid.getFloor = function() {
        return { floor: floorMethodValue };
      };

      const floor = connatixGetBidFloor(bid);
      expect(floor).to.equal(floorMethodValue);
    });

    it('Should return 0 if the getFloor method is defined and it crash when call it', function () {
      bid.getFloor = function() {
        throw new Error('error');
      };
      const floor = connatixGetBidFloor(bid);
      expect(floor).to.equal(0);
    });
  });

  describe('getUserSyncs with message event listener', function() {
    const CNX_IDS_LOCAL_STORAGE_KEY = 'cnx_user_ids';
    const ALL_PROVIDERS_RESOLVED_EVENT = 'cnx_all_identity_providers_resolved';

    const mockData = {
      data: {
        supplementalEids: [{ provider: 2, group: 1, eidsList: ['123', '456'] }]
      }
    };

    function messageHandler(event) {
      if (!event.data || event.origin !== 'https://cds.connatix.com' || !event.data.cnx) {
        return;
      }

      const { message, data } = event.data.cnx;

      if (message === ALL_PROVIDERS_RESOLVED_EVENT) {
        window.removeEventListener('message', messageHandler);
        event.stopImmediatePropagation();
      }

      if (message === ALL_PROVIDERS_RESOLVED_EVENT || message === IDENTITY_PROVIDER_COLLECTION_UPDATED_EVENT) {
        if (data) {
          connatixSaveInLocalStorage(CNX_IDS_LOCAL_STORAGE_KEY, data);
        }
      }
    }

    let sandbox;

    beforeEach(() => {
      sandbox = sinon.createSandbox();
      sandbox.stub(storage, 'setDataInLocalStorage');
      sandbox.stub(window, 'removeEventListener');
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'getDataFromLocalStorage');
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('Should save to local storage when a valid message is received', () => {
      const fakeEvent = {
        data: { cnx: { message: 'cnx_all_identity_providers_resolved', data: mockData } },
        origin: 'https://cds.connatix.com',
        stopImmediatePropagation: sinon.spy()
      };

      messageHandler(fakeEvent);

      expect(fakeEvent.stopImmediatePropagation.calledOnce).to.be.true;
      expect(window.removeEventListener.calledWith('message', messageHandler)).to.be.true;
      expect(storage.setDataInLocalStorage.calledWith(CNX_IDS_LOCAL_STORAGE_KEY, JSON.stringify(mockData))).to.be.true;

      storage.getDataFromLocalStorage.returns(JSON.stringify(mockData));

      const retrievedData = connatixReadFromLocalStorage(CNX_IDS_LOCAL_STORAGE_KEY);
      expect(retrievedData).to.deep.equal(mockData);
    });

    it('Should not do anything when there is no data in the payload', () => {
      const fakeEvent = {
        data: null,
        origin: 'https://cds.connatix.com',
        stopImmediatePropagation: sinon.spy()
      };

      messageHandler(fakeEvent);

      expect(fakeEvent.stopImmediatePropagation.notCalled).to.be.true;
      expect(window.removeEventListener.notCalled).to.be.true;
      expect(storage.setDataInLocalStorage.notCalled).to.be.true;
    });

    it('Should not do anything when the origin is invalid', () => {
      const fakeEvent = {
        data: { cnx: { message: 'cnx_all_identity_providers_resolved', data: mockData } },
        origin: 'https://notConnatix.com',
        stopImmediatePropagation: sinon.spy()
      };

      messageHandler(fakeEvent);

      expect(fakeEvent.stopImmediatePropagation.notCalled).to.be.true;
      expect(window.removeEventListener.notCalled).to.be.true;
      expect(storage.setDataInLocalStorage.notCalled).to.be.true;
    });
  });
  describe('connatixHasQueryParams', () => {
    it('Should return false if there is no query param in the url', () => {
      const url = 'http://example.com';
      const result = connatixHasQueryParams(url);
      expect(result).to.equal(false);
    });

    it('Should return true if there is one query param in the url', () => {
      const url = 'http://example.com?query1=value1';
      const result = connatixHasQueryParams(url);
      expect(result).to.equal(true);
    });

    it('Should return true if there is multiple query params in the url', () => {
      const url = 'http://example.com?query1=value1&query2=value2';
      const result = connatixHasQueryParams(url);
      expect(result).to.equal(true);
    });

    it('Should return false if the url is invalid', () => {
      const url = 'example';
      const result = connatixHasQueryParams(url);
      expect(result).to.equal(false);
    });
  });
});
