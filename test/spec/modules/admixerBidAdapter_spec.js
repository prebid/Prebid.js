import { expect } from 'chai';
import { spec } from 'modules/admixerBidAdapter.js';
import { newBidder } from 'src/adapters/bidderFactory.js';
import { config } from '../../../src/config.js';

const BIDDER_CODE = 'admixer';
const RTB_BIDDER_CODE = 'rtbstack';
const ENDPOINT_URL = 'https://inv-nets.admixer.net/prebid.1.2.aspx';
const ENDPOINT_URL_CUSTOM = 'https://custom.admixer.net/prebid.aspx';
const ZONE_ID = '2eb6bd58-865c-47ce-af7f-a918108c3fd2';

const ENDPOINT_ID = 81264;

describe('AdmixerAdapter', function () {
  const adapter = newBidder(spec);

  describe('inherited functions', function () {
    it('exists and is a function', function () {
      expect(adapter.callBids).to.be.exist.and.to.be.a('function');
    });
  });
  // inv-nets.admixer.net/adxprebid.1.2.aspx

  describe('isBidRequestValid', function () {
    const bid = {
      bidder: BIDDER_CODE,
      params: {
        zone: ZONE_ID,
      },
      adUnitCode: 'adunit-code',
      sizes: [
        [300, 250],
        [300, 600],
      ],
      bidId: '30b31c1838de1e',
      bidderRequestId: '22edbae2733bf6',
      auctionId: '1d1a030790a475',
    };

    const rtbBid = {
      bidder: RTB_BIDDER_CODE,
      params: {
        tagId: ENDPOINT_ID,
      },
      adUnitCode: 'adunit-code',
      sizes: [
        [300, 250],
        [300, 600],
      ],
      bidId: '30b31c1838de1e',
      bidderRequestId: '22edbae2733bf6',
      auctionId: '1d1a030790a475',
    };

    it('should return true when required params found', function () {
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });
    it('should return true when params required by RTB found', function () {
      expect(spec.isBidRequestValid(rtbBid)).to.equal(true);
    });

    it('should return false when required params are not passed', function () {
      const invalidBid = Object.assign({}, bid);
      delete invalidBid.params;
      invalidBid.params = {
        placementId: 0,
      };
      expect(spec.isBidRequestValid(invalidBid)).to.equal(false);
    });
    it('should return false when params required by RTB are not passed', function () {
      const invalidBid = Object.assign({}, rtbBid);
      delete invalidBid.params;
      invalidBid.params = {
        clientId: 0,
      };
      expect(spec.isBidRequestValid(invalidBid)).to.equal(false);
    });
    it('should validate aditgen bids by RTB params', function () {
      expect(spec.isBidRequestValid(Object.assign({}, rtbBid, { bidder: 'aditgen' }))).to.equal(true);
      expect(spec.isBidRequestValid(Object.assign({}, rtbBid, { bidder: 'aditgen', params: { zone: ZONE_ID } }))).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    const validRequest = [
      {
        bidder: BIDDER_CODE,
        params: {
          zone: ZONE_ID,
        },
        adUnitCode: 'adunit-code',
        sizes: [
          [300, 250],
          [300, 600],
        ],
        bidId: '30b31c1838de1e',
        bidderRequestId: '22edbae2733bf6',
        auctionId: '1d1a030790a475',
      },
    ];
    const bidderRequest = {
      bidderCode: BIDDER_CODE,
      refererInfo: {
        page: 'https://example.com',
      },
    };

    it('should add referrer and imp to be equal bidRequest', function () {
      const request = spec.buildRequests(validRequest, bidderRequest);
      const payload = request.data;
      expect(payload.referrer).to.not.be.undefined;
      expect(payload.imps[0]).to.deep.equal(validRequest[0]);
    });

    it('should read the page and document referrer from bidderRequest.refererInfo', function () {
      const request = spec.buildRequests(validRequest, {
        bidderCode: BIDDER_CODE,
        refererInfo: {
          page: 'https://video-publisher.example/watch/123',
          ref: 'https://video-referrer.example/search?q=clip',
        },
      });
      expect(request.data.referrer).to.equal(encodeURIComponent('https://video-publisher.example/watch/123'));
      expect(request.data.docReferrer).to.equal('https://video-referrer.example/search?q=clip');
    });

    it('should send an empty document referrer when refererInfo has none', function () {
      const request = spec.buildRequests(validRequest, bidderRequest);
      expect(request.data.docReferrer).to.equal('');
    });

    it('sends bid request to ENDPOINT via GET', function () {
      const request = spec.buildRequests(validRequest, bidderRequest);
      expect(request.url).to.equal(ENDPOINT_URL);
      expect(request.method).to.equal('POST');
    });

    it('sends bid request to CUSTOM_ENDPOINT via GET', function () {
      config.setBidderConfig({
        bidders: [BIDDER_CODE], // one or more bidders
        config: { bidderURL: ENDPOINT_URL_CUSTOM },
      });
      const request = config.runWithBidder(BIDDER_CODE, () =>
        spec.buildRequests(validRequest, bidderRequest)
      );
      expect(request.url).to.equal(ENDPOINT_URL_CUSTOM);
      expect(request.method).to.equal('POST');
    });
  });

  describe('buildRequests URL check', function () {
    const requestParamsFor = (bidder) => ({
      validRequest: [
        {
          bidder: bidder,
          params: ['rtbstack', 'aditgen'].includes(bidder) ? {
            tagId: ENDPOINT_ID
          } : {
            zone: ZONE_ID,
          },
          adUnitCode: 'adunit-code',
          sizes: [
            [300, 250],
            [300, 600],
          ],
          bidId: '30b31c1838de1e',
          bidderRequestId: '22edbae2733bf6',
          auctionId: '1d1a030790a475',
        },
      ],
      bidderRequest: {
        bidderCode: bidder,
        refererInfo: {
          page: 'https://example.com',
        },
      }
    });

    it('build request for admixer', function () {
      const requestParams = requestParamsFor('admixer');
      const request = spec.buildRequests(requestParams.validRequest, requestParams.bidderRequest);
      expect(request.url).to.equal('https://inv-nets.admixer.net/prebid.1.2.aspx');
      expect(request.method).to.equal('POST');
    });
    it('build request for go2net', function () {
      const requestParams = requestParamsFor('go2net');
      const request = spec.buildRequests(requestParams.validRequest, requestParams.bidderRequest);
      expect(request.url).to.equal('https://ads.go2net.com.ua/prebid.1.2.aspx');
      expect(request.method).to.equal('POST');
    });
    it('build request for adblender', function () {
      const requestParams = requestParamsFor('adblender');
      const request = spec.buildRequests(requestParams.validRequest, requestParams.bidderRequest);
      expect(request.url).to.equal('https://inv-nets.admixer.net/prebid.1.2.aspx');
      expect(request.method).to.equal('POST');
    });
    it('build request for futureads', function () {
      const requestParams = requestParamsFor('futureads');
      const request = spec.buildRequests(requestParams.validRequest, requestParams.bidderRequest);
      expect(request.url).to.equal('https://ads.futureads.io/prebid.1.2.aspx');
      expect(request.method).to.equal('POST');
    });
    it('build request for smn', function () {
      const requestParams = requestParamsFor('smn');
      const request = spec.buildRequests(requestParams.validRequest, requestParams.bidderRequest);
      expect(request.url).to.equal('https://ads.smn.rs/prebid.1.2.aspx');
      expect(request.method).to.equal('POST');
    });
    it('build request for admixeradx', function () {
      const requestParams = requestParamsFor('admixeradx');
      const request = spec.buildRequests(requestParams.validRequest, requestParams.bidderRequest);
      expect(request.url).to.equal('https://inv-nets.admixer.net/adxprebid.1.2.aspx');
      expect(request.method).to.equal('POST');
    });
    it('build request for rtbstack', function () {
      const requestParams = requestParamsFor('rtbstack');
      config.setBidderConfig({
        bidders: ['rtbstack'],
        config: { bidderURL: ENDPOINT_URL_CUSTOM },
      });
      const request = config.runWithBidder(BIDDER_CODE, () =>
        spec.buildRequests(requestParams.validRequest, requestParams.bidderRequest)
      );
      expect(request.url).to.equal(ENDPOINT_URL_CUSTOM);
      expect(request.method).to.equal('POST');
    });
    it('build request for aditgen', function () {
      const requestParams = requestParamsFor('aditgen');
      config.setBidderConfig({
        bidders: ['aditgen'],
        config: { bidderURL: ENDPOINT_URL_CUSTOM },
      });
      const request = config.runWithBidder('aditgen', () =>
        spec.buildRequests(requestParams.validRequest, requestParams.bidderRequest)
      );
      expect(request.url).to.equal(ENDPOINT_URL_CUSTOM);
      expect(request.method).to.equal('POST');
    });
  });

  describe('checkFloorGetting', function () {
    const validRequest = [
      {
        bidder: BIDDER_CODE,
        params: {
          zone: ZONE_ID,
        },
        adUnitCode: 'adunit-code',
        sizes: [[300, 250]],
        bidId: '30b31c1838de1e',
        bidderRequestId: '22edbae2733bf6',
        auctionId: '1d1a030790a475',
      },
    ];
    const bidderRequest = {
      bidderCode: BIDDER_CODE,
      refererInfo: {
        page: 'https://example.com',
      },
    };
    it('gets floor', function () {
      validRequest[0].getFloor = () => {
        return { floor: 0.6 };
      };
      const request = spec.buildRequests(validRequest, bidderRequest);
      const payload = request.data;
      expect(payload.imps[0].bidFloor).to.deep.equal(0.6);
    });
  });

  describe('interpretResponse', function () {
    const response = {
      body: {
        ads: [
          {
            currency: 'USD',
            cpm: 6.21,
            ad: '<div>ad</div>',
            width: 300,
            height: 600,
            creativeId: 'ccca3e5e-0c54-4761-9667-771322fbdffc',
            ttl: 360,
            netRevenue: false,
            requestId: '5e4e763b6bc60b',
            dealId: 'asd123',
            meta: {
              advertiserId: 123,
              networkId: 123,
              advertiserDomains: ['test.com'],
            },
          },
        ],
      },
    };

    it('should get correct bid response', function () {
      const ads = response.body.ads;
      const expectedResponse = [
        {
          requestId: ads[0].requestId,
          cpm: ads[0].cpm,
          creativeId: ads[0].creativeId,
          width: ads[0].width,
          height: ads[0].height,
          ad: ads[0].ad,
          currency: ads[0].currency,
          netRevenue: ads[0].netRevenue,
          ttl: ads[0].ttl,
          dealId: ads[0].dealId,
          meta: {
            advertiserId: 123,
            networkId: 123,
            advertiserDomains: ['test.com'],
          },
        },
      ];

      const result = spec.interpretResponse(response);
      expect(result[0]).to.deep.equal(expectedResponse[0]);
    });

    it('handles nobid responses', function () {
      const response = [];

      const result = spec.interpretResponse(response);
      expect(result.length).to.equal(0);
    });
  });

  describe('getUserSyncs', function () {
    const imgUrl = 'https://example.com/img1';
    const frmUrl = 'https://example.com/frm2';
    const responses = [
      {
        body: {
          cm: {
            pixels: [imgUrl],
            iframes: [frmUrl],
          },
        },
      },
    ];

    it('Returns valid values', function () {
      const userSyncAll = spec.getUserSyncs({ pixelEnabled: true, iframeEnabled: true }, responses);
      const userSyncImg = spec.getUserSyncs({ pixelEnabled: true, iframeEnabled: false }, responses);
      const userSyncFrm = spec.getUserSyncs({ pixelEnabled: false, iframeEnabled: true }, responses);
      expect(userSyncAll).to.be.an('array').with.lengthOf(2);
      expect(userSyncImg).to.be.an('array').with.lengthOf(1);
      expect(userSyncImg[0].url).to.be.equal(imgUrl);
      expect(userSyncImg[0].type).to.be.equal('image');
      expect(userSyncFrm).to.be.an('array').with.lengthOf(1);
      expect(userSyncFrm[0].url).to.be.equal(frmUrl);
      expect(userSyncFrm[0].type).to.be.equal('iframe');
    });
  });
});
