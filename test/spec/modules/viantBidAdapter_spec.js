import { spec } from 'modules/viantBidAdapter.js';
import { assert, expect } from 'chai';
import { deepClone } from '../../../src/utils.js';
import { buildWindowTree } from '../../helpers/refererDetectionHelper.js';
import { detectReferer } from '../../../src/refererDetection.js';
import { expectWinPixelsFollowBidderRules } from '../../helpers/winPixels.js';

describe('viantOrtbBidAdapter', function () {
  function testBuildRequests(bidRequests, bidderRequestBase) {
    const clonedBidderRequest = deepClone(bidderRequestBase);
    clonedBidderRequest.bids = bidRequests;
    const requests = spec.buildRequests(bidRequests, clonedBidderRequest);
    return requests;
  }

  describe('isBidRequestValid', function () {
    function makeBid() {
      return {
        'bidder': 'viant',
        'params': {
          'publisherId': '464',
          'placementId': 'some-PlacementId_1'
        },
        'mediaTypes': {
          'banner': {
            'sizes': [
              [728, 90]
            ]
          }
        },
        'adUnitCode': 'adunit-code',
        'bidId': '30b31c1838de1e',
        'bidderRequestId': '22edbae2733bf6',
        'auctionId': '1d1a030790a475',
      };
    }

    describe('core', function () {
      it('should return true when required params found', function () {
        expect(spec.isBidRequestValid(makeBid())).to.equal(true);
      });

      it('should return false when publisherId not passed', function () {
        const bid = makeBid();
        delete bid.params.publisherId;
        expect(spec.isBidRequestValid(bid)).to.equal(false);
      });

      it('should return true if placementId is not passed ', function () {
        const bid = makeBid();
        delete bid.params.placementId;
        bid.ortb2Imp = {};
        expect(spec.isBidRequestValid(bid)).to.equal(true);
      });

      it('should return false if mediaTypes.banner is Not passed', function () {
        const bid = makeBid();
        delete bid.mediaTypes;
        expect(spec.isBidRequestValid(bid)).to.equal(false);
      });
    });

    describe('banner', function () {
      it('should return true if banner.pos is passed correctly', function () {
        const bid = makeBid();
        bid.mediaTypes.banner.pos = 1;
        expect(spec.isBidRequestValid(bid)).to.equal(true);
      });
    });

    describe('video', function () {
      describe('and request config uses mediaTypes', () => {
        function makeBid() {
          return {
            'bidder': 'viant',
            'params': {
              'unit': '12345678',
              'delDomain': 'test-del-domain',
              'publisherId': '464',
              'placementId': 'some-PlacementId_2'
            },
            'mediaTypes': {
              'video': {
                'context': 'instream',
                'playerSize': [[640, 480]],
                'mimes': ['video/mp4'],
                'protocols': [1, 2, 3, 4, 5, 6, 7, 8],
                'api': [1, 3],
                'skip': 1,
                'skipafter': 5,
                'minduration': 10,
                'maxduration': 30
              }
            },
            'adUnitCode': 'adunit-code',
            'bidId': '30b31c1838de1e',
            'bidderRequestId': '22edbae2733bf6',
            'auctionId': '1d1a030790a475',
            'transactionId': '4008d88a-8137-410b-aa35-fbfdabcb478e'
          };
        }

        it('should return true when required params found', function () {
          expect(spec.isBidRequestValid(makeBid())).to.equal(true);
        });

        it('should return false when required params are not passed', function () {
          const videoBidWithMediaTypes = Object.assign({}, makeBid());
          videoBidWithMediaTypes.params = {};
          expect(spec.isBidRequestValid(videoBidWithMediaTypes)).to.equal(false);
        });
      });
    });

    describe('native', function () {
      describe('and request config uses mediaTypes', () => {
        function makeBid() {
          return {
            'bidder': 'viant',
            'params': {
              'unit': '12345678',
              'delDomain': 'test-del-domain',
              'publisherId': '464',
              'placementId': 'some-PlacementId_2'
            },
            'mediaTypes': {
              'video': {
                'context': 'instream',
                'playerSize': [[640, 480]],
                'mimes': ['video/mp4'],
                'protocols': [1, 2, 3, 4, 5, 6, 7, 8],
                'api': [1, 3],
                'skip': 1,
                'skipafter': 5,
                'minduration': 10,
                'maxduration': 30
              }
            },
            'adUnitCode': 'adunit-code',
            'bidId': '30b31c1838de1e',
            'bidderRequestId': '22edbae2733bf6',
            'auctionId': '1d1a030790a475',
            'transactionId': '4008d88a-8137-410b-aa35-fbfdabcb478e'
          };
        }

        it('should return true when required params found', function () {
          expect(spec.isBidRequestValid(makeBid())).to.equal(true);
        });

        it('should return false when required params are not passed', function () {
          const nativeBidWithMediaTypes = Object.assign({}, makeBid());
          nativeBidWithMediaTypes.params = {};
          expect(spec.isBidRequestValid(nativeBidWithMediaTypes)).to.equal(false);
        });
      });
    });
  });

  describe('buildRequests-banner', function () {
    const baseBannerBidRequests = [{
      'bidder': 'viant',
      'params': {
        'publisherId': '464',
        'placementId': '1'
      },
      'mediaTypes': {
        'banner': {
          'sizes': [[728, 90]]
        }
      },
      'gdprConsent': {
        'consentString': 'consentString',
        'gdprApplies': true,
      },
      'uspConsent': '1YYY',
      'sizes': [[728, 90]],
      'transactionId': '1111474f-58b1-4368-b812-84f8c937a099',
      'adUnitCode': 'div-gpt-ad-1460505748561-0',
      'bidId': '243310435309b5',
      'bidderRequestId': '18084284054531',
      'auctionId': 'e7b34fa3-8654-424e-8c49-03e509e53d8c',
      'src': 'client',
      'bidRequestsCount': 1
    }];
    const basePMPDealsBidRequests = [{
      'bidder': 'viant',
      'params': {
        'publisherId': '464',
        'placementId': '1'
      },
      'ortb2Imp': {
        'pmp': {
          'private_auction': 0,
          'deals': [
            {
              'id': '1234567',
              'at': 3,
              'bidfloor': 25,
              'bidfloorcur': 'USD',
              'ext': {
                'must_bid': 1,
                'private_auction': 1
              }
            },
            {
              'id': '1234568',
              'at': 3,
              'bidfloor': 25,
              'bidfloorcur': 'USD',
              'ext': {
                'must_bid': 0
              }
            }
          ]
        },
      },
      'mediaTypes': {
        'banner': {
          'sizes': [[728, 90]]
        }
      },
      'gdprConsent': {
        'consentString': 'consentString',
        'gdprApplies': true,
      },
      'uspConsent': '1YYY',
      'sizes': [[728, 90]],
      'transactionId': '1111474f-58b1-4368-b812-84f8c937a099',
      'adUnitCode': 'div-gpt-ad-1460505748561-0',
      'bidId': '243310435309b5',
      'bidderRequestId': '18084284054531',
      'auctionId': 'e7b34fa3-8654-424e-8c49-03e509e53d8c',
      'src': 'client',
      'bidRequestsCount': 1
    }];

    const testWindow = buildWindowTree(['https://www.example.com/test', 'https://www.example.com/other/page', 'https://www.example.com/third/page'], 'https://othersite.com/', 'https://example.com/canonical/page');
    const baseBidderRequestReferer = detectReferer(testWindow)();
    const baseBidderRequest = {
      'bidderCode': 'viant',
      'auctionId': 'e7b34fa3-8654-424e-8c49-03e509e53d8c',
      'bidderRequestId': '18084284054531',
      'auctionStart': 1540945362095,
      'timeout': 3000,
      'refererInfo': baseBidderRequestReferer,
      'start': 1540945362099,
      'doneCbCallCount': 0
    };

    it('test regs', function () {
      const gdprBaseBidderRequest = Object.assign({}, baseBidderRequest, {
        gdprConsent: {
          consentString: 'consentString',
          gdprApplies: true,
        },
        uspConsent: '1YYN'
      });
      const request = testBuildRequests(baseBannerBidRequests, gdprBaseBidderRequest)[0];
      expect(request.data.regs.ext).to.have.property('gdpr', 1);
      expect(request.data.regs.ext).to.have.property('us_privacy', '1YYN');
    });

    it('sends bid request to our endpoint that makes sense', function () {
      const request = testBuildRequests(baseBannerBidRequests, baseBidderRequest)[0];
      expect(request.method).to.equal('POST');
      expect(request.url).to.be.not.empty;
      expect(request.data).to.be.not.null;
    });
    it('sends bid requests to the correct endpoint', function () {
      const url = testBuildRequests(baseBannerBidRequests, baseBidderRequest)[0].url;
      expect(url).to.equal('https://bidders-us.adelphic.net/d/rtb/v25/prebid/bidder');
    });

    it('sends site', function () {
      const requestBody = testBuildRequests(baseBannerBidRequests, baseBidderRequest)[0].data;
      expect(requestBody.site).to.be.not.null;
    });

    it('includes the ad size in the bid request', function () {
      const requestBody = testBuildRequests(baseBannerBidRequests, baseBidderRequest)[0].data;
      expect(requestBody.imp[0].banner.format[0].w).to.equal(728);
      expect(requestBody.imp[0].banner.format[0].h).to.equal(90);
    });

    it('sets the banner pos correctly if sent', function () {
      const clonedBannerRequests = deepClone(baseBannerBidRequests);
      clonedBannerRequests[0].mediaTypes.banner.pos = 1;

      const requestBody = testBuildRequests(clonedBannerRequests, baseBidderRequest)[0].data;
      expect(requestBody.imp[0].banner.pos).to.equal(1);
    });
    it('includes the deals in the bid request', function () {
      const requestBody = testBuildRequests(basePMPDealsBidRequests, baseBidderRequest)[0].data;
      expect(requestBody.imp[0].pmp).to.be.not.null;
      expect(requestBody.imp[0].pmp).to.deep.equal({
        'private_auction': 0,
        'deals': [
          {
            'id': '1234567',
            'at': 3,
            'bidfloor': 25,
            'bidfloorcur': 'USD',
            'ext': {
              'must_bid': 1,
              'private_auction': 1
            }
          },
          {
            'id': '1234568',
            'at': 3,
            'bidfloor': 25,
            'bidfloorcur': 'USD',
            'ext': {
              'must_bid': 0
            }
          }
        ]
      });
    });
  });

  if (FEATURES.VIDEO) {
    describe('buildRequests-video', function () {
      function makeBid() {
        return {
          'bidder': 'viant',
          'params': {
            'unit': '12345678',
            'delDomain': 'test-del-domain',
            'publisherId': '464',
            'placementId': 'some-PlacementId_2'
          },
          'mediaTypes': {
            'video': {
              'context': 'instream',
              'playerSize': [[640, 480]],
              'mimes': ['video/mp4'],
              'protocols': [1, 2, 3, 4, 5, 6, 7, 8],
              'api': [1, 3],
              'skip': 1,
              'skipafter': 5,
              'minduration': 10,
              'placement': 1,
              'maxduration': 31
            }
          },
          'adUnitCode': 'adunit-code',
          'bidId': '30b31c1838de1e',
          'bidderRequestId': '22edbae2733bf6',
          'auctionId': '1d1a030790a475',
          'transactionId': '4008d88a-8137-410b-aa35-fbfdabcb478e'
        };
      }

      it('assert video and its fields is present in imp ', function () {
        const requests = spec.buildRequests([makeBid()], { referrerInfo: {} });
        const clonedRequests = deepClone(requests);
        assert.equal(clonedRequests[0].data.imp[0].video.mimes[0], 'video/mp4');
        assert.equal(clonedRequests[0].data.imp[0].video.maxduration, 31);
        assert.equal(clonedRequests[0].data.imp[0].video.placement, 1);
        assert.equal(clonedRequests[0].method, 'POST');
      });
    });
  }

  describe('interpretResponse', function () {
    const baseBannerBidRequests = [{
      'bidder': 'viant',
      'params': {
        'publisherId': '464',
        'placementId': '1'
      },
      'mediaTypes': {
        'banner': {
          'sizes': [[728, 90]]
        }
      },
      'sizes': [[728, 90]],
      'transactionId': '1111474f-58b1-4368-b812-84f8c937a099',
      'adUnitCode': 'div-gpt-ad-1460505748561-0',
      'bidId': '243310435309b5',
      'bidderRequestId': '18084284054531',
      'auctionId': 'e7b34fa3-8654-424e-8c49-03e509e53d8c',
      'src': 'client',
      'bidRequestsCount': 1
    }];

    const testWindow = buildWindowTree(['https://www.example.com/test', 'https://www.example.com/other/page', 'https://www.example.com/third/page'], 'https://othersite.com/', 'https://example.com/canonical/page');
    const baseBidderRequestReferer = detectReferer(testWindow)();
    const baseBidderRequest = {
      'bidderCode': 'viant',
      'auctionId': 'e7b34fa3-8654-424e-8c49-03e509e53d8c',
      'bidderRequestId': '18084284054531',
      'auctionStart': 1540945362095,
      'timeout': 3000,
      'refererInfo': baseBidderRequestReferer,
      'start': 1540945362099,
      'doneCbCallCount': 0
    };

    it('empty bid response test', function () {
      const request = testBuildRequests(baseBannerBidRequests, baseBidderRequest)[0];
      const bidResponse = { nbr: 0 }; // Unknown error
      const bids = spec.interpretResponse({ body: bidResponse }, request);
      expect(bids.length).to.equal(0);
    });

    it('bid response is a banner', function () {
      const request = testBuildRequests(baseBannerBidRequests, baseBidderRequest)[0];
      const bidResponse = {
        seatbid: [{
          bid: [{
            impid: '243310435309b5',
            price: 2,
            w: 728,
            h: 90,
            crid: 'test-creative-id',
            dealid: 'test-deal-id',
            adm: 'test-ad-markup',
          }]
        }],
        cur: 'USD'
      };
      const bids = spec.interpretResponse({ body: bidResponse }, request);
      expect(bids.length).to.equal(1);
      const bid = bids[0];
      expect(bid.mediaType).to.equal('banner');
      expect(bid.cpm).to.equal(bidResponse.seatbid[0].bid[0].price);
      expect(bid.requestId).to.equal(bidResponse.seatbid[0].bid[0].impid);
      expect(bid.width).to.equal(bidResponse.seatbid[0].bid[0].w);
      expect(bid.height).to.equal(bidResponse.seatbid[0].bid[0].h);
      expect(bid.creativeId).to.equal(bidResponse.seatbid[0].bid[0].crid);
      expect(bid.ad).to.equal(bidResponse.seatbid[0].bid[0].adm);
      expect(bid.dealId).to.equal(bidResponse.seatbid[0].bid[0].dealid);
      expect(bid.ttl).to.equal(300);
      expect(bid.netRevenue).to.equal(true);
      expect(bid.currency).to.equal(bidResponse.cur);
    });
  });
  describe('interpretResponse-Video', function () {
    const baseVideoBidRequests = [{
      'bidder': 'viant',
      'params': {
        'publisherId': '464',
        'placementId': '1'
      },
      'mediaTypes': {
        'video': {
          'context': 'instream',
          'playerSize': [[640, 480]],
          'mimes': ['video/mp4'],
          'protocols': [1, 2, 3, 4, 5, 6, 7, 8],
          'api': [1, 3],
          'skip': 1,
          'skipafter': 5,
          'minduration': 10,
          'maxduration': 31
        }
      },
      'sizes': [[640, 480]],
      'transactionId': '1111474f-58b1-4368-b812-84f8c937a099',
      'adUnitCode': 'div-gpt-ad-1460505748561-0',
      'bidId': '243310435309b5',
      'bidderRequestId': '18084284054531',
      'auctionId': 'e7b34fa3-8654-424e-8c49-03e509e53d8c',
      'src': 'client',
      'bidRequestsCount': 1
    }];

    const testWindow = buildWindowTree(['https://www.example.com/test', 'https://www.example.com/other/page', 'https://www.example.com/third/page'], 'https://othersite.com/', 'https://example.com/canonical/page');
    const baseBidderRequestReferer = detectReferer(testWindow)();
    const baseBidderRequest = {
      'bidderCode': 'viant',
      'auctionId': 'e7b34fa3-8654-424e-8c49-03e509e53d8c',
      'bidderRequestId': '18084284054531',
      'auctionStart': 1540945362095,
      'timeout': 3000,
      'refererInfo': baseBidderRequestReferer,
      'start': 1540945362099,
      'doneCbCallCount': 0
    };

    it('bid response is a video', function () {
      const request = testBuildRequests(baseVideoBidRequests, baseBidderRequest)[0];
      const VIDEO_BID_RESPONSE = {
        'id': 'bidderRequestId',
        'bidid': 'e7b34fa3-8654-424e-8c49-03e509e53d8c',
        'seatbid': [
          {
            'bid': [
              {
                'id': '1',
                'impid': '243310435309b5',
                'price': 1.09,
                'adid': '144762342',
                'nurl': 'http://0.0.0.0:8181/nurl',
                'adm': '<VAST version="4.2"></VAST>',
                'adomain': [
                  'https://dummydomain.com'
                ],
                'cid': 'cid',
                'crid': 'crid',
                'iurl': 'iurl',
                'cat': [],
                'h': 480,
                'w': 640
              }
            ]
          }
        ],
        'cur': 'USD'
      };
      const bids = spec.interpretResponse({ body: VIDEO_BID_RESPONSE }, request);
      expect(bids.length).to.equal(1);
      const bid = bids[0];
      expect(bid.mediaType).to.equal('video');
      if (FEATURES.VIDEO) {
        // filled in by the ORTB converter's video response processor, which isn't built without VIDEO
        expect(bid.vastXml).to.equal('<VAST version="4.2"></VAST>');
        expect(bid.vastUrl).to.equal('http://0.0.0.0:8181/nurl');
      }
      expect(bid.cpm).to.equal(1.09);
    });
  });
});

describe('viantBidAdapter consent IDs', function () {
  it('declares its GVL ID', function () {
    expect(spec.gvlid).to.equal(1542);
  });

  it('declares the same GVL ID on its aliases', function () {
    expect(spec.aliases.find(alias => alias.code === 'viantortb')).to.have.property('gvlid', 1542);
  });
});

describe('viantBidAdapter onBidWon', function () {
  ['burl', 'nurl'].forEach(notice => {
    it(`applies the transmitPageDetail rules of the running bidder code to ${notice} pixels`, () => {
      expectWinPixelsFollowBidderRules(['viant', 'viantortb'], { [notice]: 'https://example.com/win' });
    });
  });
});
