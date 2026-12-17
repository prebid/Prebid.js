import { expect } from 'chai';
import { spec } from 'modules/nativoBidAdapter.js';
import * as utils from 'src/utils.js';
import { newBidder } from 'src/adapters/bidderFactory.js';

describe('nativoBidAdapterTests', function () {
  describe('isBidRequestValid', function () {
    const bid = {
      bidder: 'nativo',
    };

    it('should return true if no params found', function () {
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return true for valid placementId value', function () {
      bid.params = {
        placementId: '10433394',
      };
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return true for valid placementId value', function () {
      bid.params = {
        placementId: 10433394,
      };
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return false for invalid placementId value', function () {
      bid.params = {
        placementId: true,
      };
      expect(spec.isBidRequestValid(bid)).to.equal(false);
    });

    it('should return true for valid url parameter', function () {
      bid.params = {
        url: 'https://test-sites.internal.nativo.net/testing/prebid_adapter.html',
      };
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return false for invalid url parameter', function () {
      bid.params = {
        url: 12345,
      };
      expect(spec.isBidRequestValid(bid)).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    const bidRequest = {
      bidder: 'nativo',
      params: {
        placementId: '10433394',
      },
      adUnitCode: 'adunit-code',
      sizes: [
        [300, 250],
        [300, 600],
      ],
      bidId: '27b02036ccfa6e',
      bidderRequestId: '1372cd8bd8d6a8',
      auctionId: 'cfc467e4-2707-48da-becb-bcaab0b2c114',
      transactionId: '3b36e7e0-0c3e-4006-a279-a741239154ff',
    };
    const bidRequestString = JSON.stringify(bidRequest);
    let bidRequests;

    beforeEach(function () {
      // Clone bidRequest each time
      bidRequests = [JSON.parse(bidRequestString)];
    });

    it('Request should be POST with OpenRTB payload', function () {
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.method).to.equal('POST');

      expect(request.data).to.exist;
      expect(request.data).to.be.an('object');

      expect(request.url).to.exist;
      expect(request.url).to.be.a('string');

      // Check OpenRTB structure
      expect(request.data.imp).to.be.an('array');
      expect(request.data.imp.length).to.equal(1);
      expect(request.data.imp[0].tagid).to.equal('adunit-code');
    });

    it('Request should include Nativo extensions', function () {
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.data.ext).to.exist;
      expect(request.data.ext.nativo).to.exist;
      expect(request.data.ext.nativo.prebid).to.exist;
      expect(request.data.ext.nativo.prebid.version).to.be.a('string');
      expect(request.data.ext.nativo.duplicateRequests).to.exist;
      expect(request.data.ext.nativo.filtering).to.exist;
    });

    it('Request should include placementId in imp extension when provided', function () {
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.data.imp[0].ext.placementId).to.equal('10433394');
    });

    it('Request should preserve a numeric placementId in imp extension', function () {
      bidRequests[0].params = { placementId: 10433394 };
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.data.imp[0].ext.placementId).to.equal(10433394);
    });

    it('Request should not set placementId in imp extension when not provided', function () {
      bidRequests[0].params = {};
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.data.imp[0].ext.placementId).to.be.undefined;
    });

    describe('publisherId', function () {
      const bidderRequest = {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      };

      it('should set imp.ext.publisherId from a string param', function () {
        bidRequests[0].params = { publisherId: 'pub-1' };
        const request = spec.buildRequests(bidRequests, bidderRequest);
        expect(request.data.imp[0].ext.publisherId).to.equal('pub-1');
      });

      it('should preserve a numeric publisherId', function () {
        bidRequests[0].params = { publisherId: 12345 };
        const request = spec.buildRequests(bidRequests, bidderRequest);
        expect(request.data.imp[0].ext.publisherId).to.equal(12345);
      });

      it('should not set imp.ext.publisherId when not provided', function () {
        bidRequests[0].params = { placementId: '10433394' };
        const request = spec.buildRequests(bidRequests, bidderRequest);
        expect(request.data.imp[0].ext).to.not.have.property('publisherId');
      });

      it('should pass differing publisherIds through per impression unchanged', function () {
        bidRequests[0].params = { publisherId: 1 };
        const second = { ...bidRequests[0], bidId: 'second', adUnitCode: 'second-unit', params: { publisherId: 2 } };
        const request = spec.buildRequests([bidRequests[0], second], bidderRequest);
        expect(request.data.imp.map(i => i.ext.publisherId)).to.deep.equal([1, 2]);
      });

      it('should still validate a bid without publisherId', function () {
        expect(spec.isBidRequestValid({ params: { placementId: '1' } })).to.be.true;
      });

      it('should accept string and number publisherId and reject other types', function () {
        expect(spec.isBidRequestValid({ params: { publisherId: 'a' } })).to.be.true;
        expect(spec.isBidRequestValid({ params: { publisherId: 1 } })).to.be.true;
        expect(spec.isBidRequestValid({ params: { publisherId: true } })).to.be.false;
      });
    });

    it('Request should set imp.tagid to the adUnitCode', function () {
      bidRequests[0].adUnitCode = 'div-gpt-ad-12345';
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.data.imp[0].tagid).to.equal('div-gpt-ad-12345');
    });

    it('Request should set imp.tagid for each impression', function () {
      const second = JSON.parse(bidRequestString);
      second.adUnitCode = 'adunit-code-2';
      second.bidId = '38c13147ddgb7f';
      bidRequests.push(second);

      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.data.imp.length).to.equal(2);
      expect(request.data.imp[0].tagid).to.equal('adunit-code');
      expect(request.data.imp[1].tagid).to.equal('adunit-code-2');
    });

    it('Request should not error when placementId is not provided', function () {
      bidRequests[0].params = {};
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.url).to.exist;
      expect(request.data).to.exist;
      expect(request.data.imp[0].tagid).to.equal('adunit-code');
    });

    it('Request should override site data when url parameter is provided', function () {
      bidRequests[0].params = {
        placementId: '10433394',
        url: 'https://www.test-sites.internal.nativo.net/testing/prebid_adapter.html?foo=bar'
      };
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          referer: 'https://www.different-site.com',
          page: 'https://www.different-site.com/page',
          domain: 'different-site.com'
        },
        ortb2: {
          site: {
            page: 'https://www.different-site.com/page',
            domain: 'different-site.com',
            ref: 'https://www.different-site.com'
          }
        }
      });

      expect(request.data.site).to.exist;
      expect(request.data.site.page).to.equal('https://www.test-sites.internal.nativo.net/testing/prebid_adapter.html?foo=bar');
      expect(request.data.site.domain).to.equal('nativo.net');  // Root domain extracted
      expect(request.data.site.publisher).to.exist;
      expect(request.data.site.publisher.domain).to.equal('nativo.net');

      // Verify ref is preserved from refererInfo, not overwritten
      expect(request.data.site.ref).to.equal('https://www.different-site.com');
    });

    it('Request should use default site.page when url parameter is not provided', function () {
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
        ortb2: {
          site: {
            page: 'https://www.test.com',
            domain: 'test.com'
          }
        }
      });

      expect(request.data.site).to.exist;
      expect(request.data.site.page).to.exist;
      // The ORTB converter should populate this from refererInfo
    });

    it('Request should include gpid in imp extension from ortb2Imp.ext.gpid', function () {
      bidRequests[0].ortb2Imp = {
        ext: {
          gpid: '/1111/homepage#div-1'
        }
      };
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.data.imp[0].ext.gpid).to.equal('/1111/homepage#div-1');
    });

    it('Request should not set gpid when none is provided', function () {
      const request = spec.buildRequests(bidRequests, {
        bidderRequestId: 123456,
        refererInfo: {
          page: 'https://www.test.com',
          referer: 'https://www.test.com',
        },
      });

      expect(request.data.imp[0].ext.gpid).to.be.undefined;
    });
  });
});

describe('interpretResponse', function () {
  const response = {
    id: '126456',
    seatbid: [
      {
        seat: 'seat_0',
        bid: [
          {
            id: 'f70362ac-f3cf-4225-82a5-948b690927a6',
            impid: '1',
            price: 3.569,
            adm: '<creative>',
            h: 300,
            w: 250,
            cat: [],
            adomain: ['test.com'],
            crid: '1060_72_6760217',
            mtype: 1, // ORTB 2.6: 1 = banner
          },
        ],
      },
    ],
    cur: 'USD',
  };

  it('should get correct bid response', function () {
    // Create a proper bid request
    const bidRequest = [
      {
        bidId: '1',
        bidder: 'nativo',
        params: {
          placementId: 1,
        },
        adUnitCode: 'test-ad-unit',
        mediaTypes: {
          banner: {
            sizes: [[300, 250]]
          }
        },
        sizes: [[300, 250]]
      },
    ];

    const bidderRequest = {
      bidderRequestId: '126456',
      bids: bidRequest
    };

    // Use buildRequests to get the actual request structure
    const request = spec.buildRequests(bidRequest, bidderRequest);

    const result = spec.interpretResponse({ body: response }, request);
    expect(result).to.be.an('array').with.lengthOf(1);

    const bid = result[0];
    expect(bid).to.exist;
    expect(bid.requestId).to.equal('1');
    expect(bid.cpm).to.equal(3.569);
    expect(bid.currency).to.equal('USD');
    expect(bid.width).to.equal(250);
    expect(bid.height).to.equal(300);
    expect(bid.creativeId).to.equal('1060_72_6760217');
    expect(bid.netRevenue).to.equal(true);
    expect(bid.ttl).to.equal(30);
    expect(bid.ad).to.equal('<creative>');
    expect(bid.mediaType).to.equal('banner');
    expect(bid.meta.advertiserDomains).to.deep.equal(['test.com']);
  });

  it('handles nobid responses', function () {
    const response = {};
    let bidderRequest;

    const result = spec.interpretResponse({ body: response }, { bidderRequest });
    expect(result.length).to.equal(0);
  });
});

describe('getUserSyncs', function () {
  const response = [
    {
      body: {
        cur: 'USD',
        id: 'a136dbd8-4387-48bf-b8e4-ff9c1d6056ee',
        seatbid: [
          {
            bid: [{}],
            seat: 'seat_0',
            syncUrls: [
              {
                type: 'image',
                url: 'pixel-tracker-test-url/?{GDPR_params}',
              },
              {
                type: 'iframe',
                url: 'iframe-tracker-test-url/?{GDPR_params}',
              },
            ],
          },
        ],
      },
    },
  ];

  const gdprConsent = {
    gdprApplies: true,
    consentString: '111111',
  };

  const uspConsent = {
    uspConsent: '1YYY',
  };

  it('Returns empty array if no supported user syncs', function () {
    const userSync = spec.getUserSyncs(
      {
        iframeEnabled: false,
        pixelEnabled: false,
      },
      response,
      gdprConsent,
      uspConsent
    );
    expect(userSync).to.be.an('array').with.lengthOf(0);
  });

  it('Returns valid iframe user sync', function () {
    const userSync = spec.getUserSyncs(
      {
        iframeEnabled: true,
        pixelEnabled: false,
      },
      response,
      gdprConsent,
      uspConsent
    );
    expect(userSync).to.be.an('array').with.lengthOf(1);
    expect(userSync[0].type).to.exist;
    expect(userSync[0].url).to.exist;
    expect(userSync[0].type).to.be.equal('iframe');
    expect(userSync[0].url).to.contain(
      'gdpr=1&gdpr_consent=111111&us_privacy=1YYY'
    );
  });

  it('Returns valid URL and type', function () {
    const userSync = spec.getUserSyncs(
      {
        iframeEnabled: false,
        pixelEnabled: true,
      },
      response,
      gdprConsent,
      uspConsent
    );
    expect(userSync).to.be.an('array').with.lengthOf(1);
    expect(userSync[0].type).to.exist;
    expect(userSync[0].url).to.exist;
    expect(userSync[0].type).to.be.equal('image');
    expect(userSync[0].url).to.contain(
      'gdpr=1&gdpr_consent=111111&us_privacy=1YYY'
    );
  });
});

describe('Response to Request Filter Flow', () => {
  const bidRequests = [
    {
      bidder: 'nativo',
      params: {
        placementId: '10433394',
      },
      adUnitCode: 'adunit-code',
      sizes: [
        [300, 250],
        [300, 600],
      ],
      bidId: '27b02036ccfa6e',
      bidderRequestId: '1372cd8bd8d6a8',
      auctionId: 'cfc467e4-2707-48da-becb-bcaab0b2c114',
      transactionId: '3b36e7e0-0c3e-4006-a279-a741239154ff',
      mediaTypes: {
        banner: {
          sizes: [[300, 250], [300, 600]]
        }
      }
    },
  ];

  let response;

  beforeEach(() => {
    response = {
      id: '126456',
      seatbid: [
        {
          seat: 'seat_0',
          bid: [
            {
              id: 'f70362ac-f3cf-4225-82a5-948b690927a6',
              impid: '27b02036ccfa6e',
              price: 3.569,
              adm: '<creative>',
              h: 300,
              w: 250,
              cat: [],
              adomain: ['test.com'],
              crid: '1060_72_6760217',
              mtype: 1, // ORTB 2.6: 1 = banner
            },
          ],
        },
      ],
      cur: 'USD',
    };
  });

  const bidderRequest = {
    bidderRequestId: '1372cd8bd8d6a8',
    bids: bidRequests,
  };

  it('Appends NO filter based on previous response', () => {
    // Build actual request
    const request = spec.buildRequests(bidRequests, bidderRequest);

    // Getting the mock response
    const result = spec.interpretResponse({ body: response }, request);

    // Winning the bid
    spec.onBidWon(result[0]);

    // Making another request
    const request2 = spec.buildRequests(bidRequests, {
      bidderRequestId: 123456,
      refererInfo: {
        page: 'https://www.test.com',
        referer: 'https://www.test.com',
      },
    });
    expect(request2.data.ext.nativo.filtering.adFilterIds).to.be.an('array').that.is.empty;
    expect(request2.data.ext.nativo.filtering.advertiserFilterIds).to.be.an('array').that.is.empty;
    expect(request2.data.ext.nativo.filtering.campaignFilterIds).to.be.an('array').that.is.empty;
  });

  it('Appends Ads filter based on previous response', () => {
    // Clone response to avoid mutation issues
    const testResponse = JSON.parse(JSON.stringify(response));
    testResponse.seatbid[0].bid[0].ext = { adsToFilter: ['12345'] };

    // Build actual request
    const request = spec.buildRequests(bidRequests, bidderRequest);

    // Getting the mock response
    const result = spec.interpretResponse({ body: testResponse }, request);

    // Verify we got a bid back
    expect(result).to.be.an('array').with.lengthOf(1);
    expect(result[0]).to.exist;
    expect(result[0].requestId).to.equal('27b02036ccfa6e');

    // Winning the bid
    spec.onBidWon(result[0]);

    // Making another request
    const request2 = spec.buildRequests(bidRequests, {
      bidderRequestId: 123456,
      refererInfo: {
        page: 'https://www.test.com',
        referer: 'https://www.test.com',
      },
    });
    expect(request2.data.ext.nativo.filtering.adFilterIds).to.include('12345');
    expect(request2.data.ext.nativo.filtering.advertiserFilterIds).to.be.an('array').that.is.empty;
    expect(request2.data.ext.nativo.filtering.campaignFilterIds).to.be.an('array').that.is.empty;
  });

  it('Appends Advertiser filter based on previous response', () => {
    // Clone response to avoid mutation issues
    const testResponse = JSON.parse(JSON.stringify(response));
    testResponse.seatbid[0].bid[0].ext = { advertisersToFilter: ['1'] };

    // Build actual request
    const request = spec.buildRequests(bidRequests, bidderRequest);

    // Getting the mock response
    const result = spec.interpretResponse({ body: testResponse }, request);

    // Winning the bid
    spec.onBidWon(result[0]);

    // Making another request
    const request2 = spec.buildRequests(bidRequests, {
      bidderRequestId: 123456,
      refererInfo: {
        page: 'https://www.test.com',
        referer: 'https://www.test.com',
      },
    });
    expect(request2.data.ext.nativo.filtering.adFilterIds).to.include('12345');
    expect(request2.data.ext.nativo.filtering.advertiserFilterIds).to.include('1');
    expect(request2.data.ext.nativo.filtering.campaignFilterIds).to.be.an('array').that.is.empty;
  });

  it('Appends Campaign filter based on previous response', () => {
    // Clone response to avoid mutation issues
    const testResponse = JSON.parse(JSON.stringify(response));
    testResponse.seatbid[0].bid[0].ext = { campaignsToFilter: ['234'] };

    // Build actual request
    const request = spec.buildRequests(bidRequests, bidderRequest);

    // Getting the mock response
    const result = spec.interpretResponse({ body: testResponse }, request);

    // Winning the bid
    spec.onBidWon(result[0]);

    // Making another request
    const request2 = spec.buildRequests(bidRequests, {
      bidderRequestId: 123456,
      refererInfo: {
        page: 'https://www.test.com',
        referer: 'https://www.test.com',
      },
    });
    expect(request2.data.ext.nativo.filtering.adFilterIds).to.include('12345');
    expect(request2.data.ext.nativo.filtering.advertiserFilterIds).to.include('1');
    expect(request2.data.ext.nativo.filtering.campaignFilterIds).to.include('234');
  });
});

describe('Prebid Video', function () {
  it('should handle video bid requests', function () {
    const videoBidRequest = {
      bidder: 'nativo',
      params: {
        video: {
          mimes: ['video/mp4'],
          protocols: [2, 3, 5, 6],
          playbackmethod: [1, 2],
          skip: 1,
          skipafter: 5,
        },
      },
    };

    const isValid = spec.isBidRequestValid(videoBidRequest);
    expect(isValid).to.be.true;
  });
});

describe('Prebid Native', function () {
  it('should handle native bid requests', function () {
    const nativeBidRequest = {
      bidder: 'nativo',
      params: {
        native: {
          title: {
            required: true,
            len: 80,
          },
          image: {
            required: true,
            sizes: [150, 50],
          },
          sponsoredBy: {
            required: true,
          },
          clickUrl: {
            required: true,
          },
          privacyLink: {
            required: false,
          },
          body: {
            required: true,
          },
          icon: {
            required: true,
            sizes: [50, 50],
          },
        },
      },
    };

    const isValid = spec.isBidRequestValid(nativeBidRequest);
    expect(isValid).to.be.true;
  });
});

describe('interpretResponse - additional branch coverage', function () {
  const buildBannerRequest = () => {
    const bidRequest = [{
      bidId: '1',
      bidder: 'nativo',
      params: { placementId: 1 },
      adUnitCode: 'test-ad-unit',
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
    }];
    return spec.buildRequests(bidRequest, { bidderRequestId: '126456', bids: bidRequest });
  };

  const makeResponse = (bidOverrides) => ({
    id: '126456',
    cur: 'USD',
    seatbid: [{
      seat: 'seat_0',
      bid: [Object.assign({
        id: 'f70362ac-f3cf-4225-82a5-948b690927a6',
        impid: '1',
        price: 3.569,
        adm: '<creative>',
        h: 300,
        w: 250,
        cat: [],
        adomain: ['test.com'],
        crid: '1060_72_6760217',
      }, bidOverrides)],
    }],
  });

  it('parses a JSON string response body', function () {
    const result = spec.interpretResponse(
      { body: JSON.stringify(makeResponse({ mtype: 1 })) },
      buildBannerRequest()
    );
    expect(result).to.be.an('array').with.lengthOf(1);
  });

  it('returns [] when the response body is invalid JSON', function () {
    const result = spec.interpretResponse({ body: '{not valid json' }, buildBannerRequest());
    expect(result).to.be.an('array').with.lengthOf(0);
  });

  describe('mtype handling', function () {
    // The Nativo server always sends mtype; the adapter must not guess a media type when it is missing
    it('drops a bid with no mtype instead of inferring a media type', function () {
      const bids = spec.interpretResponse({ body: makeResponse({}) }, buildBannerRequest());
      expect(bids).to.have.lengthOf(0);
    });

    it('does not infer native from a JSON adm when mtype is missing', function () {
      const bids = spec.interpretResponse({ body: makeResponse({ adm: '{"native":{}}' }) }, buildBannerRequest());
      expect(bids).to.have.lengthOf(0);
    });

    it('does not mutate the response bid to add an mtype', function () {
      const body = makeResponse({});
      spec.interpretResponse({ body }, buildBannerRequest());
      expect(body.seatbid[0].bid[0]).to.not.have.property('mtype');
    });

    it('keeps a bid that carries mtype and maps it to banner', function () {
      const bids = spec.interpretResponse({ body: makeResponse({ mtype: 1 }) }, buildBannerRequest());
      expect(bids).to.have.lengthOf(1);
      expect(bids[0].mediaType).to.equal('banner');
    });

    it('does not throw when adm is absent and mtype is present', function () {
      const bids = spec.interpretResponse({ body: makeResponse({ mtype: 1, adm: undefined }) }, buildBannerRequest());
      expect(bids).to.be.an('array');
    });
  });
});

describe('getUserSyncs - additional branch coverage', function () {
  const syncResponse = [{
    body: {
      cur: 'USD',
      id: 'x',
      seatbid: [{
        seat: 'seat_0',
        bid: [{}],
        syncUrls: [
          { type: 'image', url: 'pixel-tracker/?{GDPR_params}' },
          { type: 'iframe', url: 'iframe-tracker/?{GDPR_params}' },
        ],
      }],
    },
  }];

  it('handles gdprApplies=false and a missing consentString', function () {
    const syncs = spec.getUserSyncs(
      { iframeEnabled: true, pixelEnabled: false },
      syncResponse,
      { gdprApplies: false },
      undefined
    );
    expect(syncs).to.be.an('array').with.lengthOf(1);
    expect(syncs[0].url).to.contain('gdpr=0&gdpr_consent=');
  });

  it('appends gpp and gpp_sid params when GPP consent is present', function () {
    const syncs = spec.getUserSyncs(
      { iframeEnabled: true, pixelEnabled: false },
      syncResponse,
      undefined,
      undefined,
      { gppString: 'DBABMA~1', applicableSections: [7, 8] }
    );
    expect(syncs[0].url).to.contain('gpp=DBABMA');
    expect(syncs[0].url).to.contain('gpp_sid=7%2C8');
  });

  it('appends gpp without gpp_sid when applicableSections is empty', function () {
    const syncs = spec.getUserSyncs(
      { iframeEnabled: true, pixelEnabled: false },
      syncResponse,
      undefined,
      undefined,
      { gppString: 'DBABMA~1', applicableSections: [] }
    );
    expect(syncs[0].url).to.contain('gpp=DBABMA');
    expect(syncs[0].url).to.not.contain('gpp_sid');
  });

  it('skips empty and malformed server responses', function () {
    const syncs = spec.getUserSyncs(
      { iframeEnabled: true, pixelEnabled: true },
      [null, {}, { body: {} }, { body: '{bad json' }, { body: { seatbid: [] } }],
      undefined,
      undefined,
      undefined
    );
    expect(syncs).to.be.an('array').with.lengthOf(0);
  });

  it('parses a JSON string body and skips seatbids without syncUrls', function () {
    const stringBody = JSON.stringify({
      seatbid: [
        { seat: 'no-syncs' },
        { seat: 'seat_0', syncUrls: [{ type: 'image', url: 'pixel-tracker/?{GDPR_params}' }] },
      ],
    });
    const syncs = spec.getUserSyncs(
      { iframeEnabled: false, pixelEnabled: true },
      [{ body: stringBody }],
      undefined,
      undefined,
      undefined
    );
    expect(syncs).to.be.an('array').with.lengthOf(1);
    expect(syncs[0].type).to.equal('image');
  });
});

describe('onBidWon - additional branch coverage', function () {
  it('does nothing when the bid is not an object', function () {
    expect(() => spec.onBidWon(null)).to.not.throw();
    expect(() => spec.onBidWon('not-an-object')).to.not.throw();
  });

  it('does nothing when bid.requestId is missing', function () {
    expect(() => spec.onBidWon({ cpm: 1 })).to.not.throw();
  });

  it('does nothing when no ext data is cached for the requestId', function () {
    expect(() => spec.onBidWon({ requestId: 'unknown-request-id' })).to.not.throw();
  });
});

describe('buildRequests - url parameter branch coverage', function () {
  const makeBid = (params) => ([{
    bidder: 'nativo',
    params,
    adUnitCode: 'adunit-code',
    sizes: [[300, 250]],
    bidId: '27b02036ccfa6e',
    mediaTypes: { banner: { sizes: [[300, 250]] } },
  }]);

  it('builds site from url when bidderRequest has no ortb2', function () {
    const request = spec.buildRequests(
      makeBid({ url: 'https://www.example.com/path?a=b' }),
      { bidderRequestId: 1, refererInfo: { page: 'https://www.other.com' } }
    );
    expect(request.data.site.page).to.equal('https://www.example.com/path?a=b');
    expect(request.data.site.domain).to.equal('example.com');
  });

  it('builds site from url when ortb2 exists but has no site', function () {
    const request = spec.buildRequests(
      makeBid({ url: 'https://www.example.com/path' }),
      { bidderRequestId: 1, refererInfo: { page: 'https://www.other.com' }, ortb2: {} }
    );
    expect(request.data.site.page).to.equal('https://www.example.com/path');
  });

  it('falls back to the hostname when no root domain can be extracted', function () {
    const request = spec.buildRequests(
      makeBid({ url: 'https://localhost/path' }),
      { bidderRequestId: 1, refererInfo: { page: 'https://www.other.com' }, ortb2: {} }
    );
    expect(request.data.site.domain).to.equal('localhost');
  });

  it('handles a bid request that has no params object', function () {
    const request = spec.buildRequests(
      [{ bidder: 'nativo', adUnitCode: 'adunit-code', sizes: [[300, 250]], bidId: '1', mediaTypes: { banner: { sizes: [[300, 250]] } } }],
      { bidderRequestId: 1, refererInfo: { page: 'https://www.other.com' } }
    );
    expect(request.method).to.equal('POST');
  });

  it('does not throw when the valid bid request list is empty', function () {
    const request = spec.buildRequests([], { bidderRequestId: 1, refererInfo: { page: 'https://www.other.com' } });
    expect(request.method).to.equal('POST');
  });
});

describe('nurl / burl firing', function () {
  const NURL = 'https://exchange.postrelease.com/trk.gif?ntv_at=2038&p=${AUCTION_PRICE}';
  const BURL = 'https://exchange.postrelease.com/trk.gif?ntv_at=2028&p=${AUCTION_PRICE}';
  let pixelStub;

  beforeEach(function () {
    pixelStub = sinon.stub(utils, 'politeTriggerPixel');
  });

  afterEach(function () {
    pixelStub.restore();
  });

  const fired = () => pixelStub.getCalls().map(c => c.args[0]);
  const bid = (extra) => Object.assign({ requestId: 'req-1', cpm: 1.5, originalCpm: 2, nurl: NURL, burl: BURL }, extra);

  describe('interpretResponse', function () {
    const makeResponse = (mtype, adm) => ({
      body: {
        id: 'resp',
        cur: 'USD',
        seatbid: [{ bid: [{ id: 'b1', impid: 'imp1', price: 1, mtype, adm, nurl: NURL, burl: BURL, crid: 'c', w: 300, h: 250 }] }]
      }
    });
    const makeRequest = () => {
      const request = spec.buildRequests(
        [{ bidder: 'nativo', adUnitCode: 'ad', bidId: 'imp1', bidderRequestId: 'br', mediaTypes: { video: { context: 'outstream', playerSize: [[640, 360]], mimes: ['video/mp4'] } }, params: {} }],
        { bidderRequestId: 'br', refererInfo: { page: 'https://www.example.com' }, ortb2: {} }
      );
      return request;
    };

    it('keeps the nurl on the bid', function () {
      const bids = spec.interpretResponse(makeResponse(2, '<VAST version="3.0"></VAST>'), makeRequest());
      expect(bids[0].nurl).to.equal(NURL);
      expect(bids[0].burl).to.equal(BURL);
    });

    it('holds rendering when billing is deferred, as the creatives carry billable pixels', function () {
      const bids = spec.interpretResponse(makeResponse(2, '<VAST version="3.0"></VAST>'), makeRequest());
      expect(bids[0].deferRendering).to.equal(true);
    });

    if (FEATURES.VIDEO) {
      it('does not expose the nurl pixel as vastUrl when the VAST is inline', function () {
        const bids = spec.interpretResponse(makeResponse(2, '<VAST version="3.0"></VAST>'), makeRequest());
        expect(bids[0].vastXml).to.exist;
        expect(bids[0].vastUrl).to.be.undefined;
      });
    }
  });

  describe('deferred billing through the bidder factory', function () {
    const makeBidderRequest = (deferBilling, mediaTypes) => ({
      bidderCode: 'nativo',
      bidderRequestId: 'br1',
      auctionId: 'a1',
      refererInfo: { page: 'https://www.example.com' },
      ortb2: {},
      bids: [{ bidder: 'nativo', bidId: 'imp1', bidderRequestId: 'br1', auctionId: 'a1', adUnitCode: 'ad', deferBilling, mediaTypes, params: {} }]
    });
    const response = (mtype, adm) => JSON.stringify({
      id: 'resp',
      cur: 'USD',
      seatbid: [{ bid: [{ id: 'b1', impid: 'imp1', price: 1, mtype, adm, nurl: NURL, burl: BURL, crid: 'c', w: 300, h: 250 }] }]
    });

    function runAuction(deferBilling, mediaTypes, body) {
      const added = [];
      const ajaxStub = (url, callbacks) => callbacks.success(body, { getResponseHeader: () => null });
      newBidder(spec).callBids(
        makeBidderRequest(deferBilling, mediaTypes),
        (code, bid) => added.push(bid),
        () => {}, ajaxStub, () => () => {}, (fn) => fn
      );
      return added[0];
    }

    const formats = {
      banner: { mediaTypes: { banner: { sizes: [[300, 250]] } }, body: response(1, '<div>ad</div>') },
      video: { mediaTypes: { video: { context: 'outstream', playerSize: [[640, 360]], mimes: ['video/mp4'] } }, body: response(2, '<VAST version="3.0"></VAST>') },
    };

    Object.entries(formats).forEach(([name, { mediaTypes, body }]) => {
      it('holds the ' + name + ' creative until billing when the ad unit defers billing', function () {
        const bid = runAuction(true, mediaTypes, body);
        expect(bid.deferBilling).to.equal(true);
        expect(bid.deferRendering).to.equal(true);
      });

      it('does not defer the ' + name + ' render when billing is not deferred', function () {
        const bid = runAuction(false, mediaTypes, body);
        expect(bid.deferRendering).to.equal(false);
      });
    });

    it('fires burl at billing and not at win, so a deferred bid is not billed early', function () {
      const bid = runAuction(true, formats.video.mediaTypes, formats.video.body);
      spec.onBidWon(bid);
      expect(fired().filter(u => u.includes('ntv_at=2028'))).to.deep.equal([]);
      spec.onBidBillable(bid);
      expect(fired().filter(u => u.includes('ntv_at=2028'))).to.have.lengthOf(1);
    });
  });

  describe('onBidWon', function () {
    it('fires the nurl for a native bid with the price macro resolved', function () {
      spec.onBidWon(bid({ mediaType: 'native' }));
      expect(fired()).to.deep.equal(['https://exchange.postrelease.com/trk.gif?ntv_at=2038&p=2']);
    });

    it('fires the nurl for a video bid', function () {
      spec.onBidWon(bid({ mediaType: 'video', vastXml: '<VAST/>' }));
      expect(fired()).to.have.lengthOf(1);
    });

    it('does not fire the nurl for a banner bid, as the ad markup already carries it', function () {
      spec.onBidWon(bid({ mediaType: 'banner' }));
      expect(fired()).to.deep.equal([]);
    });

    it('does not fire the nurl when it is also an impression eventtracker', function () {
      spec.onBidWon(bid({ mediaType: 'native', eventtrackers: [{ event: 1, method: 1, url: 'https://exchange.postrelease.com/trk.gif?ntv_at=2038&p=2' }] }));
      expect(fired()).to.deep.equal([]);
    });

    it('does not fire the nurl when it is a native ortb imptracker or eventtracker', function () {
      spec.onBidWon(bid({ mediaType: 'native', native: { ortb: { imptrackers: [NURL] } } }));
      spec.onBidWon(bid({ mediaType: 'native', native: { ortb: { eventtrackers: [{ event: 1, method: 1, url: NURL }] } } }));
      expect(fired()).to.deep.equal([]);
    });

    it('does not fire the nurl when it is the vastUrl the player fetches', function () {
      spec.onBidWon(bid({ mediaType: 'video', vastUrl: NURL }));
      spec.onBidWon(bid({ mediaType: 'video', vastUrl: 'https://exchange.postrelease.com/trk.gif?ntv_at=2038&p=2' }));
      expect(fired()).to.deep.equal([]);
    });

    it('does not fire the nurl when the VAST already contains it', function () {
      spec.onBidWon(bid({ mediaType: 'video', vastXml: '<VAST><Impression>' + NURL + '</Impression></VAST>' }));
      expect(fired()).to.deep.equal([]);
    });

    it('still fires the nurl when a same-URL tracker is not an impression image tracker', function () {
      spec.onBidWon(bid({ mediaType: 'native', eventtrackers: [{ event: 2, method: 1, url: NURL }] }));
      expect(fired()).to.have.lengthOf(1);
    });

    it('fires the nurl even when the bid has no requestId or cached ext data', function () {
      spec.onBidWon({ mediaType: 'native', cpm: 1, nurl: 'https://exchange.postrelease.com/trk.gif?ntv_at=1' });
      expect(fired()).to.deep.equal(['https://exchange.postrelease.com/trk.gif?ntv_at=1']);
    });

    it('falls back to cpm when originalCpm is missing', function () {
      spec.onBidWon({ requestId: 'x', mediaType: 'native', cpm: 1.25, nurl: NURL });
      expect(fired()).to.deep.equal(['https://exchange.postrelease.com/trk.gif?ntv_at=2038&p=1.25']);
    });

    it('does nothing when there is no nurl', function () {
      spec.onBidWon({ requestId: 'x', mediaType: 'native', cpm: 1 });
      expect(fired()).to.deep.equal([]);
    });
  });

  describe('onBidBillable', function () {
    ['banner', 'native', 'video'].forEach(function (mediaType) {
      it('fires the burl with the price macro resolved for ' + mediaType, function () {
        spec.onBidBillable(bid({ mediaType }));
        expect(fired()).to.deep.equal(['https://exchange.postrelease.com/trk.gif?ntv_at=2028&p=2']);
      });
    });

    it('does not fire the burl when core already fires it as an impression eventtracker', function () {
      spec.onBidBillable(bid({ mediaType: 'native', eventtrackers: [{ event: 1, method: 1, url: 'https://exchange.postrelease.com/trk.gif?ntv_at=2028&p=2' }] }));
      expect(fired()).to.deep.equal([]);
    });

    it('does not fire a burl identical to the nurl', function () {
      spec.onBidBillable(bid({ mediaType: 'native', burl: NURL }));
      expect(fired()).to.deep.equal([]);
    });

    it('does nothing without a burl, or for an invalid bid', function () {
      spec.onBidBillable(bid({ mediaType: 'native', burl: undefined }));
      spec.onBidBillable(null);
      spec.onBidBillable({ burl: 42 });
      expect(fired()).to.deep.equal([]);
    });
  });
});
