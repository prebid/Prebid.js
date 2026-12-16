import { expect } from 'chai';
import { ADPLUS_ENDPOINT, BIDDER_CODE, spec, } from 'modules/adplusBidAdapter.js';
import { newBidder } from 'src/adapters/bidderFactory.js';
import * as utils from 'src/utils.js';
import sinon from 'sinon';

const TEST_UID = 'test-uid-value';

describe('AplusBidAdapter', function () {
  const adapter = newBidder(spec);

  describe('inherited functions', function () {
    it('exists and is a function', function () {
      expect(adapter.callBids).to.be.exist.and.to.be.a('function');
    });
  });

  describe('isBidRequestValid', function () {
    it('should return true when required params found', function () {
      const validRequest = {
        mediaTypes: {
          banner: {
            sizes: [[300, 250]]
          }
        },
        params: {
          inventoryId: '30',
          adUnitId: '1',
        }
      };
      expect(spec.isBidRequestValid(validRequest)).to.equal(true);
    });

    it('should return false when required params are not passed', function () {
      const validRequest = {
        mediaTypes: {
          banner: {
            sizes: [[300, 250]]
          }
        },
        params: {
          inventoryId: '30',
        }
      };
      expect(spec.isBidRequestValid(validRequest)).to.equal(false);
    });

    it('should return false when required param types are wrong', function () {
      const validRequest = {
        mediaTypes: {
          banner: {
            sizes: [[300, 250]]
          }
        },
        params: {
          inventoryId: 30,
          adUnitId: '1',
        }
      };
      expect(spec.isBidRequestValid(validRequest)).to.equal(false);
    });

    it('should return false when size is not exists', function () {
      const validRequest = {
        params: {
          inventoryId: 30,
          adUnitId: '1',
        }
      };
      expect(spec.isBidRequestValid(validRequest)).to.equal(false);
    });

    it('should return false when size is wrong', function () {
      const validRequest = {
        mediaTypes: {
          banner: {
            sizes: [[300]]
          }
        },
        params: {
          inventoryId: 30,
          adUnitId: '1',
        }
      };
      expect(spec.isBidRequestValid(validRequest)).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    const validRequest = [
      {
        bidder: BIDDER_CODE,
        mediaTypes: {
          banner: {
            sizes: [[300, 250]]
          }
        },
        params: {
          inventoryId: '-1',
          adUnitId: '-3',
        },
        adUnitCode: 'adunit-1',
        adUnitId: 'pb-adunit-id-1',
        bidId: '2bdcb0b203c17d',
        transactionId: 'transaction-id-1',
        userIdAsEids: [{
          source: 'ad-plus.com.tr',
          uids: [
            {
              atype: 1,
              id: TEST_UID
            }
          ]
        }]
      },
    ];

    const bidderRequest = {
      auctionId: 'auction-id-1',
      refererInfo: {
        page: 'https://test.domain/page.html',
        domain: 'test.domain',
        ref: 'https://previous-google.com'
      }
    };

    it('bidRequest HTTP method', function () {
      const request = spec.buildRequests(validRequest, bidderRequest);
      expect(request[0].method).to.equal('POST');
    });

    it('bidRequest url', function () {
      const request = spec.buildRequests(validRequest, bidderRequest);
      expect(request[0].url).to.equal(ADPLUS_ENDPOINT);
    });

    it('tests bidRequest data is clean and has the right values', function () {
      const request = spec.buildRequests(validRequest, bidderRequest);

      expect(request[0].data.bidId).to.equal('2bdcb0b203c17d');
      expect(request[0].data.inventoryId).to.equal(-1);
      expect(request[0].data.adUnitId).to.equal(-3);
      expect(request[0].data.adUnitWidth).to.equal(300);
      expect(request[0].data.adUnitHeight).to.equal(250);
      expect(request[0].data.pbAdUnitCode).to.equal('adunit-1');
      expect(request[0].data.pbAdUnitId).to.equal('pb-adunit-id-1');
      expect(request[0].data.pbAdUnitId).to.be.a('string');
      expect(request[0].data.pbAuctionId).to.equal('auction-id-1');
      expect(request[0].data.transactionId).to.equal('transaction-id-1');
      expect(request[0].data.transactionId).to.be.a('string');
      expect(request[0].data.sdkVersion).to.equal('1');
      expect(request[0].data.pageUrl).to.equal('https://test.domain/page.html');
      expect(request[0].data.domain).to.equal('test.domain');
      expect(request[0].data.referrer).to.equal('https://previous-google.com');
      expect(request[0].data).to.not.have.property('adplusUid');
      expect(request[0].data.eids).to.deep.equal([{
        source: 'ad-plus.com.tr',
        uids: [
          {
            atype: 1,
            id: TEST_UID
          }
        ]
      }]);
      expect(request[0].data.interstitial).to.equal(0);
      expect(request[0].data).to.not.have.deep.property('extraData');
      expect(request[0].data).to.not.have.deep.property('yearOfBirth');
      expect(request[0].data).to.not.have.deep.property('gender');
      expect(request[0].data).to.not.have.deep.property('categories');
      expect(request[0].data).to.not.have.deep.property('latitude');
      expect(request[0].data).to.not.have.deep.property('longitude');
    });

    it('does not fall back to the page URL when referrer is unavailable', function () {
      const request = spec.buildRequests(validRequest, {
        refererInfo: {
          page: 'https://test.domain/page.html',
          domain: 'test.domain',
          ref: ''
        }
      });

      expect(request[0].data.referrer).to.not.equal(request[0].data.pageUrl);
    });

    it('falls back to refererInfo.frameLocation, not the browser, when page details are missing', function () {
      const request = spec.buildRequests(validRequest, {
        refererInfo: {
          page: null,
          topmostLocation: 'https://topmost.example/article.html',
          frameLocation: 'https://frame.example:8443/ad.html',
          domain: null,
          ref: null
        }
      });

      expect(request[0].data.pageUrl).to.equal('https://frame.example:8443/ad.html');
      expect(request[0].data.domain).to.equal('frame.example');
      expect(request[0].data.referrer).to.equal('');
    });

    it('sends empty page details when refererInfo has none', function () {
      const request = spec.buildRequests(validRequest, { refererInfo: {} });

      expect(request[0].data.pageUrl).to.equal('');
      expect(request[0].data.domain).to.equal('');
      expect(request[0].data.referrer).to.equal('');
    });
  });

  describe('interpretResponse', function () {
    const requestData = {
      language: window.navigator.language,
      screenWidth: 1440,
      screenHeight: 900,
      sdkVersion: '1',
      inventoryId: '-1',
      adUnitId: '-3',
      adUnitWidth: 300,
      adUnitHeight: 250,
      domain: 'tassandigi.com',
      pageUrl: 'https%3A%2F%2Ftassandigi.com%2Fserafettin%2Fads.html',
      interstitial: 0,
      secure: 1,
      bidId: '2bdcb0b203c17d',
    };
    const bidRequest = {
      'method': 'POST',
      'url': ADPLUS_ENDPOINT,
      'data': requestData,
    };

    const bidResponse = {
      body: [
        {
          'ad': '<div>ad</div>',
          'advertiserDomains': [
            'advertiser.com'
          ],
          'categoryIDs': [
            'IAB-111'
          ],
          'cpm': 3.57,
          'creativeID': '1',
          'currency': 'TRY',
          'dealID': '1',
          'height': 300,
          'mediaType': 'banner',
          'netRevenue': true,
          'requestID': '2bdcb0b203c17d',
          'ttl': 300,
          'width': 250
        }
      ],
      headers: {}
    };

    const emptyBidResponse = {
      body: null,
    };

    it('returns an empty array when the result body is not valid', function () {
      const result = spec.interpretResponse(emptyBidResponse, bidRequest);
      expect(result).to.deep.equal([]);
    });

    it('result is correct', function () {
      const result = spec.interpretResponse(bidResponse, bidRequest);
      expect(result[0].requestId).to.equal('2bdcb0b203c17d');
      expect(result[0].cpm).to.be.closeTo(3.57, 0.001);
      expect(result[0].width).to.equal(250);
      expect(result[0].height).to.equal(300);
      expect(result[0].creativeId).to.equal('1');
      expect(result[0].currency).to.equal('TRY');
      expect(result[0].dealId).to.equal('1');
      expect(result[0].dealId).to.be.a('string');
      expect(result[0].mediaType).to.equal('banner');
      expect(result[0].netRevenue).to.equal(true);
      expect(result[0].ttl).to.equal(300);
      expect(result[0].meta.advertiserDomains).to.deep.equal(['advertiser.com']);
      expect(result[0].meta.secondaryCatIds).to.deep.equal(['IAB-111']);
    });
  });

  describe('isBidRequestValid with valid params', function () {
    const params = { inventoryId: '30', adUnitId: '1' };

    it('rejects a missing bid', function () {
      expect(spec.isBidRequestValid(undefined)).to.equal(false);
    });

    it('rejects a bid without params', function () {
      expect(spec.isBidRequestValid({ mediaTypes: { banner: { sizes: [[300, 250]] } } })).to.equal(false);
    });

    it('rejects a bid without a banner media type', function () {
      expect(spec.isBidRequestValid({ params, mediaTypes: { video: { playerSize: [640, 480] } } })).to.equal(false);
    });

    it('rejects a banner without sizes', function () {
      expect(spec.isBidRequestValid({ params, mediaTypes: { banner: { sizes: [] } } })).to.equal(false);
    });

    it('rejects a banner whose first size is not a pair of numbers', function () {
      expect(spec.isBidRequestValid({ params, mediaTypes: { banner: { sizes: [['300', '250']] } } })).to.equal(false);
    });
  });

  describe('event handlers', function () {
    let sandbox;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
    });

    afterEach(function () {
      sandbox.restore();
    });

    it('logs an error with the timeout data on timeout', function () {
      const logError = sandbox.stub(utils, 'logError');
      const timeoutData = [{ bidId: 'b1', timeout: 1000 }];
      spec.onTimeout(timeoutData);
      expect(logError.calledWith('Adplus adapter timed out for the auction.', timeoutData)).to.equal(true);
    });

    it('logs the bid, ad unit and inventory ids when a bid wins', function () {
      const logInfo = sandbox.stub(utils, 'logInfo');
      spec.onBidWon({ bidId: 'b1', adUnitId: '1', inventoryId: '30' });
      expect(logInfo.firstCall.args[0]).to.equal('Adplus adapter won the auction. Bid id: b1, Ad Unit Id: 1, Inventory Id: 30');
    });
  });
});
