import { addRtdData, getBidRequestData, relevadSubmodule, serverData } from 'modules/relevadRtdProvider.js';
import { server } from 'test/mocks/xhr.js';
import { config } from 'src/config.js';
import { deepClone } from '../../../src/utils.js';
import adapterManager from 'src/adapterManager.js';
import { hook } from 'src/hook.js';
import { spec as msftSpec } from 'modules/msftBidAdapter.js';
import { mergeBidderOrtb2 } from 'src/fpd/merge.js';
import 'src/prebid.js';

const responseHeader = { 'Content-Type': 'application/json' };

const moduleConfigCommon = {
  'dryrun': true,
  params: {
    setgpt: true,
    minscore: 50,
    partnerid: 12345,
    bidders: [{ bidder: 'appnexus' },
      { bidder: 'rubicon', },
      { bidder: 'smart', },
      { bidder: 'ix', },
      { bidder: 'proxistore', },
      { bidder: 'other' }]
  }
};

const reqBidsCommon = {
  'timeout': 10000,
  'adUnitCodes': ['/19968336/header-bid-tag-0'],
  'ortb2Fragments': {
    'global': {
      'site': {
        'page': 'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html?pbjs_debug=true',
        'domain': 'localhost.localdomain:8888',
        'publisher': {
          'domain': 'localhost.localdomain:8888'
        }
      },
      'device': {
        'w': 355,
        'h': 682,
        'dnt': 0,
        'ua': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
        'language': 'en'
      }
    },
    'bidder': {}
  }
};

const adUnitsCommon = [
  {
    'code': '/19968336/header-bid-tag-0',
    'mediaTypes': {
      'banner': { 'sizes': [[728, 90]] }
    },
    'bids': [
      {
        'bidder': 'appnexus',
        'params': { 'placementId': '13144370', 'keywords': {} }
      },
      { bidder: 'other' },
      { bidder: 'rubicon', 'params': { id: 1 } },
      { bidder: 'smart', },
      { bidder: 'ix', },
      { bidder: 'proxistore', }
    ]
  }
];

describe('relevadRtdProvider', function() {
  describe('relevadSubmodule', function() {
    it('successfully instantiates', function () {
      expect(relevadSubmodule.init()).to.equal(true);
    });
  });

  describe('bidder keywords', function() {
    const response = {
      segments: ['segment1', 'segment2'],
      cats: { category3: 100 },
      contsegs: { topic1: 100 }
    };
    const requestFor = (bid) => ({
      ...deepClone(reqBidsCommon),
      adUnits: [{ code: 'slot', bids: [bid] }]
    });
    const enrich = (request, data = response, params = {}) => addRtdData(request, data, { params });

    before(function() {
      hook.ready();
    });

    afterEach(function() {
      config.resetConfig();
    });

    it('preserves publisher keywords and forwards Relevad ORTB data in the Microsoft request', function() {
      const bid = {
        bidder: 'msft',
        bidId: 'bid-1',
        adUnitCode: 'slot',
        params: { placement_id: 12345, keywords: 'genre=rock,food=pizza' },
        mediaTypes: { banner: { sizes: [[300, 250]] } }
      };
      const request = requestFor(bid);
      request.ortb2Fragments.global.site.keywords = 'publisher=example';
      enrich(request, response, { bidders: [{ bidder: 'msft' }] });

      const [bidderRequest] = adapterManager.makeBidRequests(request.adUnits, Date.now(), 'auction-1', 1000, [], request.ortb2Fragments);
      const [outgoing] = msftSpec.buildRequests(bidderRequest.bids, bidderRequest);
      expect(outgoing.data.imp[0].ext.appnexus.keywords).to.equal('genre=rock,food=pizza');
      expect(outgoing.data.site.keywords).to.equal('publisher=example');
      expect(outgoing.data.site.pagecat).to.deep.equal(['category3']);
      expect(outgoing.data.user.ext.data.relevad_rtd).to.deep.equal(['segment1', 'segment2']);
      expect(outgoing.data.site.content.data[0]).to.deep.equal({
        name: 'relevad', ext: { segtax: 6 }, segment: [{ id: 'topic1' }]
      });
    });

    ['msft', 'oftmedia', 'msftstaila', 'projectagora'].forEach(bidder => {
      it(`does not create a keyword parameter for ${bidder}`, function() {
        const bid = {
          bidder,
          bidId: 'bid-1',
          adUnitCode: 'slot',
          params: { placement_id: 12345 },
          mediaTypes: { banner: { sizes: [[300, 250]] } }
        };
        const request = requestFor(bid);
        enrich(request, response, { bidders: [{ bidder }] });
        expect(bid.params).to.not.have.property('keywords');
        const bidderRequest = {
          bids: [bid],
          ortb2: mergeBidderOrtb2(request.ortb2Fragments.global, request.ortb2Fragments.bidder[bidder])
        };
        const [outgoing] = msftSpec.buildRequests([bid], bidderRequest);
        expect(outgoing.data.imp[0].ext.appnexus).to.not.have.property('keywords');
        expect(outgoing.data.user.ext.data.relevad_rtd).to.deep.equal(['segment1', 'segment2']);
      });
    });

    it('leaves string keywords unchanged on repeated calls', function() {
      const bid = { bidder: 'rubicon', params: { keywords: 'genre=rock,relevad_rtd=segment1' } };
      const request = requestFor(bid);
      enrich(request);
      enrich(request);
      expect(bid.params.keywords).to.equal('genre=rock,relevad_rtd=segment1');
    });

    it('keeps object-based keyword settings for other bidders', function() {
      const bid = { bidder: 'other', params: { keywords: { genre: ['rock'], relevad_rtd: ['old'] } } };
      enrich(requestFor(bid));
      expect(bid.params.keywords).to.deep.equal({ genre: ['rock'], relevad_rtd: ['segment1', 'segment2', 'category3'] });
    });

    it('does not create a keyword object for another bidder without one', function() {
      const bid = { bidder: 'other', params: {} };
      enrich(requestFor(bid));
      expect(bid.params).to.not.have.property('keywords');
    });

    it('does not add a null value when only segments are returned', function() {
      const bid = { bidder: 'msft', params: { placement_id: 12345 } };
      const request = requestFor(bid);
      enrich(request, { segments: ['segment1'] });
      expect(request.adUnits[0].adserverTargeting.relevad_rtd).to.deep.equal(['segment1']);
      expect(bid.params).to.not.have.property('keywords');
    });

    it('leaves keywords untouched when no Relevad data is returned', function() {
      const bid = { bidder: 'msft', params: { keywords: 'genre=rock' } };
      const request = requestFor(bid);
      enrich(request, {});
      expect(bid.params.keywords).to.equal('genre=rock');
      expect(request.adUnits[0]).to.not.have.property('adserverTargeting');
    });

    it('does not change keywords for bidders excluded by the publisher', function() {
      const bid = { bidder: 'msft', params: { keywords: 'genre=rock' } };
      enrich(requestFor(bid), response, { bidders: [{ bidder: 'rubicon' }] });
      expect(bid.params.keywords).to.equal('genre=rock');
    });
  });

  describe('Add segments and categories test 1', function() {
    it('adds contextual categories and segments', function() {
      const moduleConfig = { ...deepClone(moduleConfigCommon) };
      const reqBids = {
        ...deepClone(reqBidsCommon),
        'adUnits': deepClone(adUnitsCommon),
      };

      const data = {
        segments: ['segment1', 'segment2'],
        cats: { 'category3': 100 },
      };

      (config.getConfig('ix') || {}).firstPartyData = null;
      addRtdData(reqBids, data, moduleConfig, () => {});
      expect(reqBids.adUnits[0].bids[0].params.keywords).to.have.deep.property('relevad_rtd', ['segment1', 'segment2', 'category3']);
      expect(reqBids.adUnits[0].bids[1].ortb2.site.ext.data).to.have.deep.property('relevad_rtd', ['category3']);
      expect(reqBids.adUnits[0].bids[1].ortb2.user.ext.data).to.have.deep.property('relevad_rtd', ['segment1', 'segment2']);
      expect(reqBids.adUnits[0].bids[3].params).to.have.deep.property('target', 'relevad_rtd=segment1;relevad_rtd=segment2;relevad_rtd=category3');
      expect(reqBids.adUnits[0].bids[5].ortb2.user.ext.data).to.have.deep.property('segments', ['segment1', 'segment2']);
      expect(reqBids.adUnits[0].bids[5].ortb2.user.ext.data).to.have.deep.property('contextual_categories', ['category3']);
      expect(reqBids.ortb2Fragments.bidder.rubicon.user.ext.data).to.have.deep.property('relevad_rtd', ['segment1', 'segment2']);
      expect(config.getConfig('ix.firstPartyData')).to.have.deep.property('relevad_rtd', ['segment1', 'segment2', 'category3']);
    });
  });

  describe('Add segments and categories test 2 to one bidder out of many', function() {
    it('adds contextual categories and segments', function() {
      const moduleConfig = { ...deepClone(moduleConfigCommon) };
      const reqBids = {
        ...deepClone(reqBidsCommon),
        'adUnits': deepClone(adUnitsCommon),
      };

      const data = {
        segments: ['segment1', 'segment2'],
        cats: { 'category3': 100 },
        wl: { 'appnexus': { 'placementId': '13144370' } },
      };

      (config.getConfig('ix') || {}).firstPartyData = null;
      addRtdData(reqBids, data, moduleConfig, () => { });
      expect(reqBids.adUnits[0].bids[0].params.keywords).to.have.deep.property('relevad_rtd', ['segment1', 'segment2', 'category3']);
      expect(reqBids.adUnits[0].bids[1].ortb2?.site?.ext?.data || {}).to.not.have.property('relevad_rtd');
      expect(reqBids.adUnits[0].bids[1].ortb2?.user?.ext?.data || {}).to.not.have.property('relevad_rtd');
      expect(reqBids.adUnits[0].bids[3].params || {}).to.not.have.deep.property('target', 'relevad_rtd=segment1;relevad_rtd=segment2;relevad_rtd=category3');
      expect(reqBids.adUnits[0].bids[5].ortb2?.user?.ext?.data || {}).to.not.have.deep.property('segments', ['segment1', 'segment2']);
      expect(reqBids.adUnits[0].bids[5].ortb2?.user?.ext?.data || {}).to.not.have.deep.property('contextual_categories', ['category3']);
      expect(reqBids.adUnits[0].bids[5].ortb2?.user?.ext?.data || {}).to.not.have.deep.property('contextual_categories', { '0': 'category3' });
      expect(reqBids.ortb2Fragments?.bidder?.rubicon?.user?.ext?.data || {}).to.not.have.deep.property('relevad_rtd', ['segment1', 'segment2']);
      expect(config.getConfig('ix.firstPartyData') || {}).to.not.have.deep.property('relevad_rtd', ['segment1', 'segment2', 'category3']);
    });
  });

  describe('Add segments and categories test 4', function() {
    it('adds contextual categories and segments', function() {
      const moduleConfig = {
        'dryrun': true,
        params: {
          setgpt: true,
          minscore: 50,
          partnerid: 12345,
        }
      };

      const reqBids = {
        'timeout': 10000,
        'adUnits': deepClone(adUnitsCommon),
        'adUnitCodes': ['/19968336/header-bid-tag-0'],
        'ortb2Fragments': {
          'global': {
            'site': {
              'page': 'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html?pbjs_debug=true',
              'domain': 'localhost.localdomain:8888',
              'publisher': {
                'domain': 'localhost.localdomain:8888'
              }
            },
            'device': {
              'w': 355,
              'h': 682,
              'dnt': 0,
              'ua': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
              'language': 'en'
            }
          },
          'bidder': {}
        },
        'metrics': {},
        'defer': { 'promise': {} }
      };

      const data = {
        segments: ['segment1', 'segment2'],
        cats: { 'category3': 100 }
      };
      (config.getConfig('ix') || {}).firstPartyData = null;
      addRtdData(reqBids, data, moduleConfig, () => {});
      expect(reqBids.adUnits[0].bids[0].params.keywords).to.have.deep.property('relevad_rtd', ['segment1', 'segment2', 'category3']);
    });
  });

  describe('Get Segments And Categories', function() {
    it('gets data from async request and adds contextual categories and segments', function() {
      const moduleConfig = {
        params: {
          'dryrun': true,
          sdtgpt: false,
          minscore: 50,
          bidders: [{ bidder: 'appnexus' },
            { bidder: 'other' }]
        }
      };

      const reqBidsConfigObj = {
        adUnits: [{
          bids: [{
            bidder: 'appnexus',
            params: {
              placementId: 13144370,
              keywords: {}
            }
          }, {
            bidder: 'other'
          }]
        }]
      };

      const data = {
        segments: ['segment1', 'segment2'],
        cats: { 'category3': 100 }
      };

      getBidRequestData(reqBidsConfigObj, () => {}, moduleConfig, {});

      const request = server.requests[0];
      request.respond(200, responseHeader, JSON.stringify(data));

      expect(reqBidsConfigObj.adUnits[0].bids[0].params.keywords).to.have.deep.property('relevad_rtd', ['segment1', 'segment2', 'category3']);
      expect(reqBidsConfigObj.adUnits[0].bids[1].ortb2.site.ext.data).to.have.deep.property('relevad_rtd', ['category3']);
      expect(reqBidsConfigObj.adUnits[0].bids[1].ortb2.user.ext.data).to.have.deep.property('relevad_rtd', ['segment1', 'segment2']);
    });
  });
});

describe('Process auction end data', function() {
  it('Collects bid data on auction end event', function() {
    const auctionEndData = {
      'auctionDetails': {
        'auctionId': 'f7ec9895-5809-475e-8fef-49cbc221921a',
        'auctionStatus': 'completed',
        'adUnits': [
          {
            'code': '/19968336/header-bid-tag-0',
            'mediaTypes': {
              'banner': { 'sizes': [[728, 90]] }
            },
            'bids': [
              {
                'bidder': 'appnexus',
                'params': {
                  'placementId': '13144370',
                  'keywords': {
                    'relevad_rtd': ['IAB410-391', 'IAB63-53']
                  }
                }
              }
            ],
            'ortb2Imp': { 'ext': { 'data': { 'relevad_rtd': ['IAB410-391', 'IAB63-53'] }, } },
            'sizes': [[728, 90]],
          }
        ],
        'adUnitCodes': ['/19968336/header-bid-tag-0'],
        'bidderRequests': [
          {
            'bidderCode': 'appnexus',
            'auctionId': 'f7ec9895-5809-475e-8fef-49cbc221921a',
            'bidderRequestId': '1d917281b2bf6c',
            'bids': [
              {
                'bidder': 'appnexus',
                'params': {
                  'placementId': '13144370',
                  'keywords': {
                    'relevad_rtd': [
                      'IAB410-391',
                      'IAB63-53'
                    ]
                  }
                },
                'ortb2Imp': {
                  'ext': { 'data': { 'relevad_rtd': ['IAB410-391', 'IAB63-53'] }, }
                },
                'mediaTypes': { 'banner': { 'sizes': [[728, 90]] } },
                'adUnitCode': '/19968336/header-bid-tag-0',
                'sizes': [[728, 90]],
                'bidId': '20f0b347b07f94',
                'bidderRequestId': '1d917281b2bf6c',
                'auctionId': 'f7ec9895-5809-475e-8fef-49cbc221921a',
                'src': 'client',
                'bidRequestsCount': 1,
                'bidderRequestsCount': 1,
                'bidderWinsCount': 0,
                'ortb2': {
                  'site': {
                    'page': 'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html',
                    'domain': 'localhost.localdomain:8888',
                    'publisher': { 'domain': 'localhost.localdomain:8888' },
                    'cat': ['IAB410-391', 'IAB63-53'],
                    'pagecat': ['IAB410-391', 'IAB63-53'],
                    'sectioncat': ['IAB410-391', 'IAB63-53']
                  },
                  'device': {
                    'w': 326,
                    'h': 649,
                    'dnt': 0,
                    'ua': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
                    'language': 'en'
                  }
                }
              }
            ],
            'timeout': 10000,
            'refererInfo': {
              'reachedTop': true,
              'isAmp': false,
              'numIframes': 0,
              'stack': [
                'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html'
              ],
              'topmostLocation': 'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html',
              'location': 'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html',
              'canonicalUrl': null,
              'page': 'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html',
              'domain': 'www.localhost.localdomain:8888',
              'ref': null,
              'legacy': {
                'reachedTop': true,
                'isAmp': false,
                'numIframes': 0,
                'stack': ['http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html'],
                'referer': 'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html',
                'canonicalUrl': null
              }
            },
            'ortb2': {
              'site': {
                'page': 'http://www.localhost.localdomain:8888/integrationExamples/gpt/relevadRtdProvider_example.html',
                'domain': 'localhost.localdomain:8888',
                'publisher': { 'domain': 'localhost.localdomain:8888' },
                'cat': ['IAB410-391', 'IAB63-53'],
                'pagecat': ['IAB410-391', 'IAB63-53'],
                'sectioncat': ['IAB410-391', 'IAB63-53']
              },
              'device': {
                'w': 326,
                'h': 649,
                'dnt': 0,
                'ua': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
                'language': 'en'
              }
            },
            'start': 1674132848498
          }
        ],
        'noBids': [],
        'bidsReceived': [
          {
            'bidderCode': 'appnexus',
            'width': 728,
            'height': 90,
            'adId': '3222e6ead116f3',
            'requestId': '20f0b347b07f94',
            'transactionId': 'df8586ac-6476-4fbf-a727-eda99996dc39',
            'auctionId': 'f7ec9895-5809-475e-8fef-49cbc221921a',
            'mediaType': 'banner',
            'source': 'client',
            'cpm': 1.5,
            'creativeId': 98493734,
            'currency': 'USD',
            'netRevenue': true,
            'ttl': 300,
            'adUnitCode': '/19968336/header-bid-tag-0',
            'adapterCode': 'appnexus',
            'originalCpm': 1.5,
            'originalCurrency': 'USD',
            'responseTimestamp': 1674132848649,
            'requestTimestamp': 1674132848498,
            'bidder': 'appnexus',
            'size': '728x90',
          }
        ],
      },
      'config': {
        'name': 'RelevadRTDModule',
        'waitForIt': true,
        'dryrun': true,
        'params': {
          'partnerid': 12345,
          'setgpt': true
        }
      },
      'userConsent': { 'gdpr': null, 'usp': null, 'gpp': null, 'coppa': false }
    };

    const auctionDetails = auctionEndData['auctionDetails'];
    const userConsent = auctionEndData['userConsent'];
    const moduleConfig = auctionEndData['config'];

    relevadSubmodule.onAuctionEndEvent(auctionDetails, moduleConfig, userConsent);
    expect(serverData.clientdata).to.deep.equal(
      {
        'event': 'bids',
        'adunits': [
          {
            'code': '/19968336/header-bid-tag-0',
            'bids': [
              {
                'bidder': 'appnexus',
                'cpm': 1.5,
                'currency': 'USD',
                'type': 'banner',
                'ttr': undefined,
                'dealId': undefined,
                'size': '728x90'
              }
            ]
          }
        ],
        'reledata': { segments: ['segment1', 'segment2'], cats: { 'category3': 100 }, },
        'gdpra': '',
        'gdprc': '',
        'aid': '',
        'cid': '12345',
        'pid': '',
      }
    );
  });
});
