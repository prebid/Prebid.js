import { expect } from 'chai';
import { isBidRequestValid, buildRequests, interpretResponse, getUserSyncs, getSubdomainFromTimezone } from '../../../../libraries/teqblazeUtils/bidderUtils.js';
import { BANNER, VIDEO, NATIVE } from '../../../../src/mediaTypes.js';
import { getUniqueIdentifierStr } from '../../../../src/utils.js';

const bidder = 'bidder';
const DOMAIN = 'test.org';
const AD_URL = `https://${DOMAIN}/pbjs`;
const SYNC_URL = `https://${DOMAIN}`;

describe('TeqBlazeBidderUtils', function () {
  const userIdAsEids = [{
    source: 'test.org',
    uids: [{
      id: '01**********',
      atype: 1,
      ext: {
        third: '01***********'
      }
    }]
  }];
  const bids = [
    {
      bidId: getUniqueIdentifierStr(),
      bidder: bidder,
      mediaTypes: {
        [BANNER]: {
          sizes: [[300, 250]],
          battr: [1, 3]
        }
      },
      params: {
        placementId: 'testBanner'
      },
      ortb2Imp: {
        ext: {
          gpid: "/1111/homepage-leftnav"
        }
      },
      userIdAsEids
    },
    {
      bidId: getUniqueIdentifierStr(),
      bidder: bidder,
      mediaTypes: {
        [VIDEO]: {
          playerSize: [[300, 300]],
          minduration: 5,
          maxduration: 60,
          battr: [1, 3]
        }
      },
      params: {
        placementId: 'testVideo'
      },
      userIdAsEids
    },
    {
      bidId: getUniqueIdentifierStr(),
      bidder: bidder,
      mediaTypes: {
        [NATIVE]: {
          native: {
            title: {
              required: true
            },
            body: {
              required: true
            },
            icon: {
              required: true,
              size: [64, 64]
            }
          }
        }
      },
      params: {
        placementId: 'testNative'
      },
      userIdAsEids
    }
  ];

  const invalidBid = {
    bidId: getUniqueIdentifierStr(),
    bidder: bidder,
    mediaTypes: {
      [BANNER]: {
        sizes: [[300, 250]]
      }
    },
    params: {

    }
  };

  const bidderRequest = {
    uspConsent: '1---',
    gdprConsent: {
      consentString: 'COvFyGBOvFyGBAbAAAENAPCAAOAAAAAAAAAAAEEUACCKAAA.IFoEUQQgAIQwgIwQABAEAAAAOIAACAIAAAAQAIAgEAACEAAAAAgAQBAAAAAAAGBAAgAAAAAAAFAAECAAAgAAQARAEQAAAAAJAAIAAgAAAYQEAAAQmAgBC3ZAYzUw',
      vendorData: {}
    },
    refererInfo: {
      referer: 'https://test.com',
      page: 'https://test.com'
    },
    ortb2: {
      device: {
        w: 1512,
        h: 982,
        language: 'en-UK'
      }
    },
    timeout: 500
  };

  const spec = {
    isBidRequestValid: isBidRequestValid(),
    buildRequests: buildRequests(AD_URL),
    interpretResponse,
    getUserSyncs: getUserSyncs(SYNC_URL)
  };

  describe('isBidRequestValid', function () {
    it('Should return true if there are bidId, params and key parameters present', function () {
      expect(spec.isBidRequestValid(bids[0])).to.be.true;
    });
    it('Should return false if at least one of parameters is not present', function () {
      expect(spec.isBidRequestValid(invalidBid)).to.be.false;
    });
  });

  describe('buildRequests', function () {
    let serverRequest = spec.buildRequests(bids, bidderRequest);

    it('Creates a ServerRequest object with method, URL and data', function () {
      expect(serverRequest).to.exist;
      expect(serverRequest.method).to.exist;
      expect(serverRequest.url).to.exist;
      expect(serverRequest.data).to.exist;
    });

    it('Returns POST method', function () {
      expect(serverRequest.method).to.equal('POST');
    });

    it('Returns general data valid', function () {
      const data = serverRequest.data;
      expect(data).to.be.an('object');
      expect(data).to.have.all.keys('deviceWidth',
        'deviceHeight',
        'device',
        'language',
        'secure',
        'host',
        'page',
        'placements',
        'coppa',
        'ccpa',
        'gdpr',
        'tmax',
        'bcat',
        'badv',
        'bapp'
      );
      expect(data.deviceWidth).to.be.a('number');
      expect(data.deviceHeight).to.be.a('number');
      expect(data.language).to.be.a('string');
      expect(data.secure).to.be.within(0, 1);
      expect(data.host).to.be.a('string');
      expect(data.page).to.be.a('string');
      expect(data.coppa).to.be.a('number');
      expect(data.gdpr).to.be.a('object');
      expect(data.ccpa).to.be.a('string');
      expect(data.tmax).to.be.a('number');
      expect(data.placements).to.have.lengthOf(3);
    });

    it('Returns valid placements', function () {
      const { placements } = serverRequest.data;
      for (let i = 0, len = placements.length; i < len; i++) {
        const placement = placements[i];
        expect(placement.placementId).to.be.oneOf(['testBanner', 'testVideo', 'testNative']);
        expect(placement.adFormat).to.be.oneOf([BANNER, VIDEO, NATIVE]);
        expect(placement.bidId).to.be.a('string');
        expect(placement.schain).to.be.an('object');
        expect(placement.bidfloor).to.exist.and.to.equal(0);
        expect(placement.type).to.exist.and.to.equal('publisher');
        expect(placement.eids).to.exist.and.to.be.deep.equal(userIdAsEids);

        switch (placement.adFormat) {
          case BANNER:
            expect(placement.sizes).to.be.an('array');
            expect(placement.gpid).to.be.an('string');
            expect(placement.battr).to.exist.and.to.be.deep.equal([1, 3]);
            break;
          case VIDEO:
            expect(placement.playerSize).to.be.an('array');
            expect(placement.minduration).to.be.an('number');
            expect(placement.maxduration).to.be.an('number');
            expect(placement.battr).to.exist.and.to.be.deep.equal([1, 3]);
            break;
          case NATIVE:
            expect(placement.native).to.be.an('object');
            break;
        }
      }
    });

    it('Returns valid endpoints', function () {
      const bids = [
        {
          bidId: getUniqueIdentifierStr(),
          bidder: bidder,
          mediaTypes: {
            [BANNER]: {
              sizes: [[300, 250]]
            }
          },
          params: {
            endpointId: 'testBanner',
          },
          userIdAsEids
        }
      ];

      const serverRequest = spec.buildRequests(bids, bidderRequest);

      const { placements } = serverRequest.data;
      for (let i = 0, len = placements.length; i < len; i++) {
        const placement = placements[i];
        expect(placement.endpointId).to.be.oneOf(['testBanner', 'testVideo', 'testNative']);
        expect(placement.adFormat).to.be.oneOf([BANNER, VIDEO, NATIVE]);
        expect(placement.bidId).to.be.a('string');
        expect(placement.schain).to.be.an('object');
        expect(placement.bidfloor).to.exist.and.to.equal(0);
        expect(placement.type).to.exist.and.to.equal('network');
        expect(placement.eids).to.exist.and.to.be.deep.equal(userIdAsEids);

        if (placement.adFormat === BANNER) {
          expect(placement.sizes).to.be.an('array');
        }
        switch (placement.adFormat) {
          case BANNER:
            expect(placement.sizes).to.be.an('array');
            break;
          case VIDEO:
            expect(placement.playerSize).to.be.an('array');
            expect(placement.minduration).to.be.an('number');
            expect(placement.maxduration).to.be.an('number');
            break;
          case NATIVE:
            expect(placement.native).to.be.an('object');
            break;
        }
      }
    });

    it('Returns data with gdprConsent and without uspConsent', function () {
      delete bidderRequest.uspConsent;
      serverRequest = spec.buildRequests(bids, bidderRequest);
      const data = serverRequest.data;
      expect(data.gdpr).to.exist;
      expect(data.gdpr).to.be.a('object');
      expect(data.gdpr).to.have.property('consentString');
      expect(data.gdpr).to.not.have.property('vendorData');
      expect(data.gdpr.consentString).to.equal(bidderRequest.gdprConsent.consentString);
      expect(data.ccpa).to.not.exist;
      delete bidderRequest.gdprConsent;
    });

    it('Returns data with uspConsent and without gdprConsent', function () {
      bidderRequest.uspConsent = '1---';
      delete bidderRequest.gdprConsent;
      serverRequest = spec.buildRequests(bids, bidderRequest);
      const data = serverRequest.data;
      expect(data.ccpa).to.exist;
      expect(data.ccpa).to.be.a('string');
      expect(data.ccpa).to.equal(bidderRequest.uspConsent);
      expect(data.gdpr).to.not.exist;
    });

    it('Handles ORTB2 device data', function () {
      const ortb2Device = {
        w: 980,
        h: 1720,
        dnt: 0,
        ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.6422.80 Mobile/15E148 Safari/604.1',
        language: 'en',
        devicetype: 1,
        make: 'Apple',
        model: 'iPhone 12 Pro Max',
        os: 'iOS',
        osv: '17.4',
        ext: { fiftyonedegrees_deviceId: '17595-133085-133468-18092' },
      };
      const _bidderRequest = JSON.parse(JSON.stringify(bidderRequest));
      _bidderRequest.ortb2.device = ortb2Device;
      const _request = spec.buildRequests(bids, _bidderRequest);

      expect(_request.data.device).to.deep.equal(ortb2Device);
    });
  });

  describe('floor logic', function () {
    const buildBidWithFloor = (mediaType, mediaTypeData, getFloor) => ({
      bidId: getUniqueIdentifierStr(),
      bidder,
      mediaTypes: { [mediaType]: mediaTypeData },
      params: { placementId: 'test' },
      getFloor
    });

    it('returns bidfloor 0 and no floors map when getFloor is not defined', function () {
      const bid = {
        bidId: getUniqueIdentifierStr(),
        bidder,
        mediaTypes: { [BANNER]: { sizes: [[300, 250]] } },
        params: { placementId: 'test' }
      };
      const req = spec.buildRequests([bid], bidderRequest);
      const placement = req.data.placements[0];
      expect(placement.bidfloor).to.equal(0);
      expect(placement.floors).to.be.undefined;
    });

    it('returns correct bidfloor and floors map for banner with single size', function () {
      const bid = buildBidWithFloor(BANNER, { sizes: [[300, 250]] }, () => ({ currency: 'USD', floor: 1.5 }));
      const req = spec.buildRequests([bid], bidderRequest);
      const placement = req.data.placements[0];
      expect(placement.bidfloor).to.equal(1.5);
      expect(placement.floors).to.deep.equal({ '300x250': 1.5 });
    });

    it('returns floors map for all sizes and bidfloor from first size for banner with multiple sizes', function () {
      const floorMap = { '300x250': 1.5, '728x90': 2.0 };
      const bid = buildBidWithFloor(
        BANNER,
        { sizes: [[300, 250], [728, 90]] },
        ({ size }) => ({ currency: 'USD', floor: floorMap[`${size[0]}x${size[1]}`] })
      );
      const req = spec.buildRequests([bid], bidderRequest);
      const placement = req.data.placements[0];
      expect(placement.floors).to.deep.equal({ '300x250': 1.5, '728x90': 2.0 });
      expect(placement.bidfloor).to.equal(1.5);
    });

    it('picks first size with a valid floor when earlier sizes return no floor', function () {
      const bid = buildBidWithFloor(
        BANNER,
        { sizes: [[300, 250], [728, 90]] },
        ({ size }) => size[0] === 300 ? { currency: 'USD', floor: 0 } : { currency: 'USD', floor: 2.0 }
      );
      const req = spec.buildRequests([bid], bidderRequest);
      const placement = req.data.placements[0];
      expect(placement.floors).to.deep.equal({ '728x90': 2.0 });
      expect(placement.bidfloor).to.equal(2.0);
    });

    it('returns bidfloor 0 and no floors map when all sizes return no floor', function () {
      const bid = buildBidWithFloor(BANNER, { sizes: [[300, 250], [728, 90]] }, () => ({ currency: 'USD', floor: 0 }));
      const req = spec.buildRequests([bid], bidderRequest);
      const placement = req.data.placements[0];
      expect(placement.bidfloor).to.equal(0);
      expect(placement.floors).to.be.undefined;
    });

    it('returns correct bidfloor and floors map for video', function () {
      const bid = buildBidWithFloor(VIDEO, { playerSize: [[640, 480]] }, () => ({ currency: 'USD', floor: 3.0 }));
      const req = spec.buildRequests([bid], bidderRequest);
      const placement = req.data.placements[0];
      expect(placement.bidfloor).to.equal(3.0);
      expect(placement.floors).to.deep.equal({ '640x480': 3.0 });
    });

    it('returns correct bidfloor and no floors map for native', function () {
      const bid = buildBidWithFloor(
        NATIVE,
        { native: { title: { required: true } } },
        () => ({ currency: 'USD', floor: 0.5 })
      );
      const req = spec.buildRequests([bid], bidderRequest);
      const placement = req.data.placements[0];
      expect(placement.bidfloor).to.equal(0.5);
      expect(placement.floors).to.be.undefined;
    });

    it('returns bidfloor 0 and no floors map when getFloor throws', function () {
      const bid = buildBidWithFloor(BANNER, { sizes: [[300, 250]] }, () => { throw new Error('floor error'); });
      const req = spec.buildRequests([bid], bidderRequest);
      const placement = req.data.placements[0];
      expect(placement.bidfloor).to.equal(0);
      expect(placement.floors).to.be.undefined;
    });
  });

  describe('gpp consent', function () {
    it('bidderRequest.gppConsent', () => {
      bidderRequest.gppConsent = {
        gppString: 'abc123',
        applicableSections: [8]
      };

      const serverRequest = spec.buildRequests(bids, bidderRequest);
      const data = serverRequest.data;
      expect(data).to.be.an('object');
      expect(data).to.have.property('gpp');
      expect(data).to.have.property('gpp_sid');

      delete bidderRequest.gppConsent;
    });

    it('bidderRequest.ortb2.regs.gpp', () => {
      bidderRequest.ortb2 = bidderRequest.ortb2 || {};
      bidderRequest.ortb2.regs = bidderRequest.ortb2.regs || {};
      bidderRequest.ortb2.regs.gpp = 'abc123';
      bidderRequest.ortb2.regs.gpp_sid = [8];

      const serverRequest = spec.buildRequests(bids, bidderRequest);
      const data = serverRequest.data;
      expect(data).to.be.an('object');
      expect(data).to.have.property('gpp');
      expect(data).to.have.property('gpp_sid');

      expect(bidderRequest).to.have.property('ortb2');
    });
  });

  describe('interpretResponse', function () {
    it('Should interpret banner response', function () {
      const banner = {
        body: [{
          mediaType: 'banner',
          width: 300,
          height: 250,
          cpm: 0.4,
          ad: 'Test',
          requestId: '23fhj33i987f',
          ttl: 120,
          creativeId: '2',
          netRevenue: true,
          currency: 'USD',
          dealId: '1',
          meta: {
            advertiserDomains: ['google.com'],
            advertiserId: 1234
          }
        }]
      };
      const bannerResponses = spec.interpretResponse(banner);
      expect(bannerResponses).to.be.an('array').that.is.not.empty;
      const dataItem = bannerResponses[0];
      expect(dataItem).to.have.all.keys('requestId', 'cpm', 'width', 'height', 'ad', 'ttl', 'creativeId',
        'netRevenue', 'currency', 'dealId', 'mediaType', 'meta');
      expect(dataItem.requestId).to.equal(banner.body[0].requestId);
      expect(dataItem.cpm).to.equal(banner.body[0].cpm);
      expect(dataItem.width).to.equal(banner.body[0].width);
      expect(dataItem.height).to.equal(banner.body[0].height);
      expect(dataItem.ad).to.equal(banner.body[0].ad);
      expect(dataItem.ttl).to.equal(banner.body[0].ttl);
      expect(dataItem.creativeId).to.equal(banner.body[0].creativeId);
      expect(dataItem.netRevenue).to.be.true;
      expect(dataItem.currency).to.equal(banner.body[0].currency);
      expect(dataItem.meta).to.be.an('object').that.has.any.key('advertiserDomains');
    });
    it('Should interpret video response', function () {
      const video = {
        body: [{
          vastUrl: 'test.com',
          mediaType: 'video',
          cpm: 0.5,
          requestId: '23fhj33i987f',
          ttl: 120,
          creativeId: '2',
          netRevenue: true,
          currency: 'USD',
          dealId: '1',
          meta: {
            advertiserDomains: ['google.com'],
            advertiserId: 1234
          }
        }]
      };
      const videoResponses = spec.interpretResponse(video);
      expect(videoResponses).to.be.an('array').that.is.not.empty;

      const dataItem = videoResponses[0];
      expect(dataItem).to.have.all.keys('requestId', 'cpm', 'vastUrl', 'ttl', 'creativeId',
        'netRevenue', 'currency', 'dealId', 'mediaType', 'meta');
      expect(dataItem.requestId).to.equal('23fhj33i987f');
      expect(dataItem.cpm).to.equal(0.5);
      expect(dataItem.vastUrl).to.equal('test.com');
      expect(dataItem.ttl).to.equal(120);
      expect(dataItem.creativeId).to.equal('2');
      expect(dataItem.netRevenue).to.be.true;
      expect(dataItem.currency).to.equal('USD');
      expect(dataItem.meta).to.be.an('object').that.has.any.key('advertiserDomains');
    });
    it('Should interpret native response', function () {
      const native = {
        body: [{
          mediaType: 'native',
          native: {
            clickUrl: 'test.com',
            title: 'Test',
            image: 'test.com',
            impressionTrackers: ['test.com'],
          },
          ttl: 120,
          cpm: 0.4,
          requestId: '23fhj33i987f',
          creativeId: '2',
          netRevenue: true,
          currency: 'USD',
          meta: {
            advertiserDomains: ['google.com'],
            advertiserId: 1234
          }
        }]
      };
      const nativeResponses = spec.interpretResponse(native);
      expect(nativeResponses).to.be.an('array').that.is.not.empty;

      const dataItem = nativeResponses[0];
      expect(dataItem).to.have.keys('requestId', 'cpm', 'ttl', 'creativeId', 'netRevenue', 'currency', 'mediaType', 'native', 'meta');
      expect(dataItem.native).to.have.keys('clickUrl', 'impressionTrackers', 'title', 'image');
      expect(dataItem.requestId).to.equal('23fhj33i987f');
      expect(dataItem.cpm).to.equal(0.4);
      expect(dataItem.native.clickUrl).to.equal('test.com');
      expect(dataItem.native.title).to.equal('Test');
      expect(dataItem.native.image).to.equal('test.com');
      expect(dataItem.native.impressionTrackers).to.be.an('array').that.is.not.empty;
      expect(dataItem.native.impressionTrackers[0]).to.equal('test.com');
      expect(dataItem.ttl).to.equal(120);
      expect(dataItem.creativeId).to.equal('2');
      expect(dataItem.netRevenue).to.be.true;
      expect(dataItem.currency).to.equal('USD');
      expect(dataItem.meta).to.be.an('object').that.has.any.key('advertiserDomains');
    });
    it('Should return an empty array if invalid banner response is passed', function () {
      const invBanner = {
        body: [{
          width: 300,
          cpm: 0.4,
          ad: 'Test',
          requestId: '23fhj33i987f',
          ttl: 120,
          creativeId: '2',
          netRevenue: true,
          currency: 'USD',
          dealId: '1'
        }]
      };

      const serverResponses = spec.interpretResponse(invBanner);
      expect(serverResponses).to.be.an('array').that.is.empty;
    });
    it('Should return an empty array if invalid video response is passed', function () {
      const invVideo = {
        body: [{
          mediaType: 'video',
          cpm: 0.5,
          requestId: '23fhj33i987f',
          ttl: 120,
          creativeId: '2',
          netRevenue: true,
          currency: 'USD',
          dealId: '1'
        }]
      };
      const serverResponses = spec.interpretResponse(invVideo);
      expect(serverResponses).to.be.an('array').that.is.empty;
    });
    it('Should return an empty array if invalid native response is passed', function () {
      const invNative = {
        body: [{
          mediaType: 'native',
          clickUrl: 'test.com',
          title: 'Test',
          impressionTrackers: ['test.com'],
          ttl: 120,
          requestId: '23fhj33i987f',
          creativeId: '2',
          netRevenue: true,
          currency: 'USD',
        }]
      };
      const serverResponses = spec.interpretResponse(invNative);
      expect(serverResponses).to.be.an('array').that.is.empty;
    });
    it('Should return an empty array if invalid response is passed', function () {
      const invalid = {
        body: [{
          ttl: 120,
          creativeId: '2',
          netRevenue: true,
          currency: 'USD',
          dealId: '1'
        }]
      };
      const serverResponses = spec.interpretResponse(invalid);
      expect(serverResponses).to.be.an('array').that.is.empty;
    });
  });

  describe('getUserSyncs', function () {
    it('Should return an empty array if no sync enabled', function () {
      const syncData = spec.getUserSyncs({}, {}, {
        consentString: 'ALL',
        gdprApplies: true,
      }, undefined);
      expect(syncData).to.be.an('array');
      expect(syncData).to.be.an.deep.equal([]);
    });
    it('Should return array of objects with proper sync config , include GDPR', function () {
      const syncData = spec.getUserSyncs({ pixelEnabled: true }, {}, {
        consentString: 'ALL',
        gdprApplies: true,
      }, undefined);
      expect(syncData).to.be.an('array').which.is.not.empty;
      expect(syncData[0]).to.be.an('object');
      expect(syncData[0].type).to.be.a('string');
      expect(syncData[0].type).to.equal('image');
      expect(syncData[0].url).to.be.a('string');
      expect(syncData[0].url).to.equal(`https://${DOMAIN}/image?pbjs=1&gdpr=1&gdpr_consent=ALL&coppa=0`);
    });
    it('Should return array of objects with proper sync config , include CCPA', function () {
      const syncData = spec.getUserSyncs({ pixelEnabled: true }, {}, {}, '1---');
      expect(syncData).to.be.an('array').which.is.not.empty;
      expect(syncData[0]).to.be.an('object');
      expect(syncData[0].type).to.be.a('string');
      expect(syncData[0].type).to.equal('image');
      expect(syncData[0].url).to.be.a('string');
      expect(syncData[0].url).to.equal(`https://${DOMAIN}/image?pbjs=1&ccpa_consent=1---&coppa=0`);
    });
    it('Should return array of objects with proper sync config , include GPP', function () {
      const syncData = spec.getUserSyncs({ pixelEnabled: true }, {}, {}, undefined, {
        gppString: 'abc123',
        applicableSections: [8]
      });
      expect(syncData).to.be.an('array').which.is.not.empty;
      expect(syncData[0]).to.be.an('object');
      expect(syncData[0].type).to.be.a('string');
      expect(syncData[0].type).to.equal('image');
      expect(syncData[0].url).to.be.a('string');
      expect(syncData[0].url).to.equal(`https://${DOMAIN}/image?pbjs=1&gpp=abc123&gpp_sid=8&coppa=0`);
    });
    it('Should include configured COPPA in the sync URL', function () {
      const syncData = spec.getUserSyncs({ pixelEnabled: true }, {}, {}, undefined, undefined, true);
      expect(syncData[0].url).to.equal(`https://${DOMAIN}/image?pbjs=1&coppa=1`);
    });
  });

  describe('getSubdomainFromTimezone', function () {
    const subdomainMap = { Europe: 'eu' };

    let dtfStub;

    afterEach(function () {
      if (dtfStub) {
        dtfStub.restore();
        dtfStub = null;
      }
    });

    function stubTimezone(impl) {
      dtfStub = sinon.stub(Intl, 'DateTimeFormat').callsFake(impl);
    }

    it('returns the mapped subdomain for a known timezone', function () {
      stubTimezone(() => ({ resolvedOptions: () => ({ timeZone: 'Europe/London' }), format: () => '' }));
      expect(getSubdomainFromTimezone(subdomainMap, 'default')).to.equal('eu');
    });

    it('returns the default for an unknown timezone', function () {
      stubTimezone(() => ({ resolvedOptions: () => ({ timeZone: 'Unknown/Region' }), format: () => '' }));
      expect(getSubdomainFromTimezone(subdomainMap, 'default')).to.equal('default');
    });

    it('returns the default when timezone resolution throws', function () {
      stubTimezone(() => { throw new Error('no timezone'); });
      expect(getSubdomainFromTimezone(subdomainMap, 'default')).to.equal('default');
    });
  });
});
