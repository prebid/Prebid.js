import { assert } from 'chai';
import { spec } from 'modules/etargetBidAdapter.js';
import { BANNER, VIDEO } from 'src/mediaTypes.js';
import { deepClone } from 'src/utils.js';
import { config } from 'src/config.js';

describe('etarget adapter', function () {
  let serverResponse, bidRequest;
  let bids = [];
  describe('isBidRequestValid', function () {
    const bid = {
      'bidder': 'etarget',
      'params': {
        'refid': '55410',
        'country': '1'
      }
    };

    it('should return true when required params found', function () {
      assert(spec.isBidRequestValid(bid));
    });
  });

  describe('buildRequests', function () {
    it('should pass multiple bids via single request', function () {
      const request = spec.buildRequests(bids);
      const parsedUrl = parseUrl(request.url);
      assert.lengthOf(parsedUrl.items, 7);
    });

    Object.entries({
      'the frame URL from bidderRequest.refererInfo': [{
        page: 'https://video-publisher.example/watch/123?ep=4',
        frameLocation: 'https://frame.example/player/1?ep=4'
      }, 'https://frame.example/player/1?ep=4']
    }).forEach(([t, [refererInfo, expected]]) => {
      it(`should send ${t} in metaData`, function () {
        const request = spec.buildRequests([bids[0]], { refererInfo });
        assert.deepEqual(request.data.metaData.referer, [expected]);
      });
    });

    describe('page meta tags', function () {
      let els, originalTitle;
      beforeEach(function () {
        originalTitle = document.title;
        document.title = 'A page';
        els = [['property', 'og:url', 'https://video-publisher.example/watch/123?ep=4'], ['name', 'description', 'A description'], ['name', 'description', 'Another description']].map(([attr, name, content]) => {
          const meta = document.createElement('meta');
          meta.setAttribute(attr, name);
          meta.content = content;
          document.head.appendChild(meta);
          return meta;
        });
        const dual = document.createElement('meta');
        dual.setAttribute('name', 'twitter:url');
        dual.setAttribute('property', 'og:url');
        dual.content = 'https://publisher.example/private';
        document.head.appendChild(dual);
        els.push(dual);
        const base = document.createElement('base');
        base.href = 'https://video-publisher.example/watch/123?ep=4';
        document.head.appendChild(base);
        els.push(base);
      });
      afterEach(function () {
        els.forEach(el => el.remove());
        document.title = originalTitle;
        config.resetConfig();
      });

      it('should send them by default', function () {
        const { metaData } = spec.buildRequests([bids[0]], { refererInfo: { page: 'https://video-publisher.example/watch/123?ep=4' } }).data;
        assert.deepEqual(metaData['og:url'], ['https://video-publisher.example/watch/123?ep=4']);
        assert.deepEqual(metaData.description, ['A description', 'Another description']);
        assert.deepEqual(metaData.title, ['A page']);
        assert.deepEqual(metaData.base, ['https://video-publisher.example/watch/123?ep=4']);
      });

      it('should not send them when transmitPageDetail is denied', function () {
        config.setConfig({ pageDetail: { reduce: true } });
        const { metaData } = spec.buildRequests([bids[0]], { refererInfo: { page: 'https://video-publisher.example/watch/123?ep=4' } }).data;
        ['og:url', 'description', 'title', 'base'].forEach(key => assert.notProperty(metaData, key));
        assert.deepEqual(metaData.referer, ['']);
      });
    });

    it('should be an object', function () {
      const request = spec.buildRequests(bids);
      assert.isNotNull(request.metaData);
    });

    it('should handle global request parameters', function () {
      const parsedUrl = parseUrl(spec.buildRequests([bids[0]]).url);
      assert.equal(parsedUrl.path, 'https://sk.search.etargetnet.com/hb');
    });

    it('should set correct request method', function () {
      const request = spec.buildRequests([bids[0]]);
      assert.equal(request.method, 'POST');
    });

    it('should attach floor param when either bid param or getFloor function exists', function () {
      // let getFloorResponse = { currency: 'EUR', floor: 5 };
      const bidRequest = deepClone(bids[0]);

      // floor param has to be NULL
      const request = spec.buildRequests([bidRequest]);
      assert.equal(typeof request.floors, 'undefined');
    });

    it('should correctly form bid items', function () {
      const bidList = bids;
      const request = spec.buildRequests(bidList);
      const parsedUrl = parseUrl(request.url);
      assert.deepEqual(parsedUrl.items, [
        {
          refid: '1',
          country: '1',
          transactionId: '5f33781f-9552-4ca1',
          url: 'some// there'
        },
        {
          refid: '2',
          country: '1',
          someVar: 'someValue',
          pt: 'gross',
          transactionId: '5f33781f-9552-4iuy'
        },
        {
          refid: '3',
          country: '1',
          pdom: 'home',
          transactionId: '5f33781f-9552-7ev3'
        },
        {
          refid: '3',
          country: '1',
          pdom: 'home',
          transactionId: '5f33781f-9552-7ev3'
        },
        {
          refid: '3',
          country: '1',
          pdom: 'home',
          transactionId: '5f33781f-9552-7ev3'
        },
        {
          refid: '5',
          country: '1',
          pt: 'net',
          transactionId: '5f33781f-9552-7ev3',
        },
        {
          refid: '6',
          country: '1',
          pt: 'gross',
          transactionId: '5f33781f-9552-7ev3'
        }
      ]);
    });

    it('should not change original validBidRequests object', function () {
      var resultBids = JSON.parse(JSON.stringify(bids[0]));
      spec.buildRequests([bids[0]]);

      assert.deepEqual(resultBids, bids[0]);
    });

    describe('gdpr', function () {
      it('should send GDPR Consent data to etarget if gdprApplies', function () {
        const request = spec.buildRequests([bids[0]], { gdprConsent: { gdprApplies: true, consentString: 'concentDataString' } });
        const parsedUrl = parseUrl(request.url).query;

        assert.equal(parsedUrl.gdpr, 'true');
        assert.equal(parsedUrl.gdpr_consent, 'concentDataString');
      });

      [false, undefined].forEach(value => {
        it(`should not send GDPR Consent data to etarget if gdprApplies is ${value}`, function () {
          const request = spec.buildRequests([bids[0]], { gdprConsent: { gdprApplies: value, consentString: 'concentDataString' } });
          const parsedUrl = parseUrl(request.url).query;

          assert.ok(!parsedUrl.gdpr);
          assert.ok(!parsedUrl.gdpr_consent);
        });
      });

      it('should return GDPR Consent data with request data', function () {
        let request = spec.buildRequests([bids[0]], { gdprConsent: { gdprApplies: true, consentString: 'concentDataString' } });

        assert.deepEqual(request.gdpr, {
          gdpr: true,
          gdpr_consent: 'concentDataString'
        });

        request = spec.buildRequests([bids[0]]);
        assert.ok(!request.gdpr);
      });
    });
  });

  describe('interpretResponse', function () {
    it('should respond with empty response when there is empty serverResponse', function () {
      const result = spec.interpretResponse({ body: {} }, {});
      assert.deepEqual(result, []);
    });
    it('should respond with empty response when response from server is not banner', function () {
      serverResponse.body[0].response = 'not banner';
      serverResponse.body = [serverResponse.body[0]];
      bidRequest.bids = [bidRequest.bids[0]];
      const result = spec.interpretResponse(serverResponse, bidRequest);

      assert.deepEqual(result, []);
    });
    it('should interpret server response correctly with one bid', function () {
      serverResponse.body = [serverResponse.body[0]];
      bidRequest.bids = [bidRequest.bids[0]];
      const result = spec.interpretResponse(serverResponse, bidRequest)[0];

      assert.equal(result.requestId, '2a0cf4e');
      assert.equal(result.cpm, 13.9);
      assert.equal(result.width, 300);
      assert.equal(result.height, 250);
      assert.equal(result.currency, 'EUR');
      assert.equal(result.netRevenue, true);
      assert.isNotNull(result.reason);
      assert.equal(result.ttl, 360);
      assert.equal(result.ad, '<tag1>');
    });

    it('should set correct netRevenue', function () {
      serverResponse.body = [serverResponse.body[0]];
      bidRequest.bids = [bidRequest.bids[1]];
      bidRequest.netRevenue = 'net';
      const result = spec.interpretResponse(serverResponse, bidRequest)[0];

      assert.equal(result.netRevenue, true);
    });

    it('should create bid response item for every requested item', function () {
      const result = spec.interpretResponse(serverResponse, bidRequest);
      assert.lengthOf(result, 5);
    });

    it('should create bid response with vast xml', function () {
      const result = spec.interpretResponse(serverResponse, bidRequest)[3];
      assert.equal(result.vastXml, '<vast_xml>');
    });

    it('should create bid response with vast url', function () {
      const result = spec.interpretResponse(serverResponse, bidRequest)[4];
      assert.equal(result.vastUrl, 'vast://url');
    });

    it('should set mediaType on bid response', function () {
      const expected = [BANNER, BANNER, BANNER, VIDEO, VIDEO];
      const result = spec.interpretResponse(serverResponse, bidRequest);
      for (let i = 0; i < result.length; i++) {
        assert.equal(result[i].mediaType, expected[i]);
      }
    });

    it('should set default netRevenue as gross', function () {
      bidRequest.netRevenue = 'gross';
      const result = spec.interpretResponse(serverResponse, bidRequest);
      for (let i = 0; i < result.length; i++) {
        assert.equal(result[i].netRevenue, true);
      }
    });

    it('should set gdpr if it exist in bidRequest', function () {
      bidRequest.gdpr = {
        gdpr: true,
        gdpr_consent: 'ERW342EIOWT34234KMGds'
      };
      let result = spec.interpretResponse(serverResponse, bidRequest);
      for (let i = 0; i < result.length; i++) {
        assert.equal(result[i].gdpr, true);
        assert.equal(result[i].gdpr_consent, 'ERW342EIOWT34234KMGds');
      };

      bidRequest.gdpr = undefined;
      result = spec.interpretResponse(serverResponse, bidRequest);
      for (let i = 0; i < result.length; i++) {
        assert.ok(!result[i].gdpr);
        assert.ok(!result[i].gdpr_consent);
      };
    });

    describe('verifySizes', function () {
      it('should respond with empty response when sizes doesn\'t match', function () {
        serverResponse.body[0].response = 'banner';
        serverResponse.body[0].width = 100;
        serverResponse.body[0].height = 150;

        serverResponse.body = [serverResponse.body[0]];
        bidRequest.bids = [bidRequest.bids[0]];
        const result = spec.interpretResponse(serverResponse, bidRequest);

        assert.equal(serverResponse.body.length, 1);
        assert.equal(serverResponse.body[0].response, 'banner');
        assert.deepEqual(result, []);
      });
      it('should respond with empty response when sizes as a strings doesn\'t match', function () {
        serverResponse.body[0].response = 'banner';
        serverResponse.body[0].width = 100;
        serverResponse.body[0].height = 150;

        serverResponse.body = [serverResponse.body[0]];
        bidRequest.bids = [bidRequest.bids[0]];

        bidRequest.bids[0].sizes = [['101', '150']];
        const result = spec.interpretResponse(serverResponse, bidRequest);

        assert.equal(serverResponse.body.length, 1);
        assert.equal(serverResponse.body[0].response, 'banner');
        assert.deepEqual(result, []);
      });
      it('should support size dimensions as a strings', function () {
        serverResponse.body[0].response = 'banner';
        serverResponse.body[0].width = 300;
        serverResponse.body[0].height = 600;

        serverResponse.body = [serverResponse.body[0]];
        bidRequest.bids = [bidRequest.bids[0]];

        bidRequest.bids[0].sizes = [['300', '250'], ['250', '300'], ['300', '600'], ['600', '300']];
        const result = spec.interpretResponse(serverResponse, bidRequest);

        assert.equal(result[0].width, 300);
        assert.equal(result[0].height, 600);
      });
    });
  });

  beforeEach(function () {
    const placementCode = ['div-01', 'div-02', 'div-03', 'div-04', 'div-05'];
    const params = [{ refid: 1, country: 1, url: 'some// there' }, { refid: 2, country: 1, someVar: 'someValue', pt: 'gross' }, { refid: 3, country: 1, pdom: 'home' }, { refid: 5, country: 1, pt: 'net' }, { refid: 6, country: 1, pt: 'gross' }];
    bids = [
      {
        adUnitCode: placementCode[0],
        auctionId: '7aefb970-2045',
        bidId: '2a0cf4e',
        bidder: 'etarget',
        bidderRequestId: '1ab8d9',
        params: params[0],
        tid: 45,
        placementCode: placementCode[0],
        sizes: [[300, 250], [250, 300], [300, 600], [600, 300]],
        ortb2Imp: {
          ext: {
            tid: '5f33781f-9552-4ca1'
          }
        }
      },
      {
        adUnitCode: placementCode[1],
        auctionId: '7aefb970-2045',
        bidId: '2a0cf5b',
        bidder: 'etarget',
        bidderRequestId: '1ab8d9',
        params: params[1],
        placementCode: placementCode[1],
        sizes: [[300, 250], [250, 300], [300, 600], [600, 300]],
        ortb2Imp: {
          ext: {
            tid: '5f33781f-9552-4iuy'
          }
        }
      },
      {
        adUnitCode: placementCode[2],
        auctionId: '7aefb970-2045',
        bidId: '2a0cf6n',
        bidder: 'etarget',
        bidderRequestId: '1ab8d9',
        params: params[2],
        placementCode: placementCode[2],
        sizes: [[300, 250], [250, 300], [300, 600], [600, 300]],
        ortb2Imp: {
          ext: {
            tid: '5f33781f-9552-7ev3'
          }
        }
      },
      {
        adUnitCode: placementCode[3],
        auctionId: '7aefb970-2045',
        bidId: '2a0cf6n',
        bidder: 'etarget',
        bidderRequestId: '1ab8d9',
        params: params[2],
        placementCode: placementCode[2],
        sizes: [],
        ortb2Imp: {
          ext: {
            tid: '5f33781f-9552-7ev3'
          }
        }
      },
      {
        adUnitCode: placementCode[4],
        auctionId: '7aefb970-2045',
        bidId: '2a0cf6n',
        bidder: 'etarget',
        bidderRequestId: '1ab8d9',
        params: params[2],
        placementCode: placementCode[2],
        sizes: [],
        ortb2Imp: {
          ext: {
            tid: '5f33781f-9552-7ev3'
          }
        }
      },
      {
        adUnitCode: placementCode[4],
        auctionId: '7aefb970-2045',
        bidId: '2a0cf6n',
        bidder: 'etarget',
        bidderRequestId: '1ab8d9',
        params: params[3],
        placementCode: placementCode[2],
        sizes: [],
        ortb2Imp: {
          ext: {
            tid: '5f33781f-9552-7ev3'
          }
        }
      },
      {
        adUnitCode: placementCode[4],
        auctionId: '7aefb970-2045',
        bidId: '2a0cf6n',
        bidder: 'etarget',
        bidderRequestId: '1ab8d9',
        params: params[4],
        placementCode: placementCode[2],
        sizes: [],
        ortb2Imp: {
          ext: {
            tid: '5f33781f-9552-7ev3'
          }
        }
      }
    ];
    serverResponse = {
      body: [
        {
          banner: '<tag1>',
          deal_id: '123abc',
          height: 250,
          response: 'banner',
          width: 300,
          win_bid: 13.9,
          win_cur: 'EUR'
        },
        {
          banner: '<tag2>',
          deal_id: '123abc',
          height: 300,
          response: 'banner',
          width: 250,
          win_bid: 13.9,
          win_cur: 'EUR'
        },
        {
          banner: '<tag3>',
          deal_id: '123abc',
          height: 300,
          response: 'banner',
          width: 600,
          win_bid: 10,
          win_cur: 'EUR'
        },
        {
          deal_id: '123abc',
          height: 300,
          response: 'video',
          width: 600,
          win_bid: 10,
          win_cur: 'EUR',
          vast_content: '<vast_xml>'
        },
        {
          deal_id: '123abc',
          height: 300,
          response: 'video',
          width: 600,
          win_bid: 10,
          win_cur: 'EUR',
          vast_link: 'vast://url'
        }
      ],
      headers: {}
    };
    bidRequest = {
      bidder: 'etarget',
      bids: bids,
      method: 'POST',
      url: 'url',
      netRevenue: 'net'
    };
  });
});

function parseUrl(url) {
  const parts = url.split('/');
  const query = parts.pop().split('&');
  return {
    path: parts.join('/'),
    items: query
      .filter((i) => !~i.indexOf('='))
      .map((i) => atob(decodeURIComponent(i))
        .split('&')
        .reduce(toObject, {})),
    query: query
      .filter((i) => ~i.indexOf('='))
      .map((i) => i.replace('?', ''))
      .reduce(toObject, {})
  };
}

function toObject(cache, string) {
  const keyValue = string.split('=');
  cache[keyValue[0]] = keyValue[1];
  return cache;
}
