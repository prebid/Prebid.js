import { expect } from 'chai';
import { spec } from 'modules/pubxBidAdapter.js';
import { newBidder } from 'src/adapters/bidderFactory.js';
import * as utils from 'src/utils.js';
import { config } from 'src/config.js';
import * as pageDetail from 'src/activities/pageDetail.js';
import * as refererDetection from 'src/refererDetection.js';

describe('pubxAdapter', function () {
  const adapter = newBidder(spec);
  const ENDPOINT = 'https://api.primecaster.net/adlogue/api/slot/bid';

  describe('inherited functions', function () {
    it('exists and is a function', function () {
      expect(adapter.callBids).to.exist.and.to.be.a('function');
    });
  });

  describe('isBidRequestValid', function () {
    const bid = {
      bidder: 'pubx',
      params: {
        sid: '12345abc'
      }
    };

    it('should return true when required params found', function () {
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return false when required params are not passed', function () {
      const invalidBid = Object.assign({}, bid);
      delete invalidBid.params;
      invalidBid.params = {};
      expect(spec.isBidRequestValid(invalidBid)).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    const bidRequests = [
      {
        id: '26c1ee0038ac11',
        params: {
          sid: '12345abc'
        },
        ortb2: {
          site: {
            page: `${location.href}?test=1`
          }
        }
      }
    ];

    const data = {
      banner: {
        sid: '12345abc',
        pu: encodeURIComponent(
          utils.deepAccess(bidRequests[0], 'ortb2.site.page').replace(/\?.*$/, '')
        ),
      },
    };

    it('sends bid request to ENDPOINT via GET', function () {
      const request = spec.buildRequests(bidRequests)[0];
      expect(request.url).to.equal(ENDPOINT);
      expect(request.method).to.equal('GET');
    });

    it('should attach params to the banner request', function () {
      const request = spec.buildRequests(bidRequests)[0];
      expect(request.data).to.deep.equal(data.banner);
    });
  });

  describe('getUserSyncs', function () {
    const sandbox = sinon.createSandbox();

    const keywordsText = 'meta1,meta2,meta3,meta4,meta5';
    const descriptionText = 'description1description2description3description4description5description';

    let metaEls;

    beforeEach(function () {
      metaEls = [['keywords', keywordsText], ['description', descriptionText]].map(([name, content]) => {
        const el = document.createElement('meta');
        el.setAttribute('name', name);
        el.setAttribute('content', content);
        document.head.appendChild(el);
        return el;
      });
    });

    afterEach(function () {
      metaEls.forEach(el => el.remove());
      sandbox.restore();
    });

    let kwString = '';
    let kwEnc = '';
    let descContent = '';
    let descEnc = '';

    it('returns empty sync array when iframe is not enabled', function () {
      const syncOptions = {};
      expect(spec.getUserSyncs(syncOptions)).to.deep.equal([]);
    });

    it('returns kwEnc when there is kwTag with more than 20 length', function () {
      const kwArray = keywordsText.substr(0, 20).split(',');
      kwArray.pop();
      kwString = kwArray.join();
      kwEnc = encodeURIComponent(kwString);
      const syncs = spec.getUserSyncs({ iframeEnabled: true });
      expect(syncs[0].url).to.include(`pkw=${kwEnc}`);
    });

    it('returns kwEnc when there is kwTag with more than 60 length', function () {
      descContent = descContent.substr(0, 60);
      descEnc = encodeURIComponent(descContent);
      const syncs = spec.getUserSyncs({ iframeEnabled: true });
      expect(syncs[0].url).to.include(`pkw=${descEnc}`);
    });

    it('returns titleEnc when there is titleContent with more than 30 length', function () {
      let titleText = 'title1title2title3title4title5title';

      if (titleText.length > 30) {
        titleText = titleText.substr(0, 30);
      }

      sandbox.stub(document, 'title').value('title1title2title3title4title5title');

      const syncs = spec.getUserSyncs({ iframeEnabled: true });
      expect(syncs[0].url).to.include(`pt=${encodeURIComponent(titleText)}`);
    });

    it('returns pd with the description truncated to 60 characters', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true });
      expect(syncs[0].url).to.include(`pd=${encodeURIComponent(descriptionText.substr(0, 60))}&`);
    });

    it('checks transmitPageDetail for the alias that registers the syncs', function () {
      const docStub = sandbox.stub(pageDetail, 'getPageDocument').returns(null);
      spec.getUserSyncs.call({ ...spec, code: 'pubxAlias' }, { iframeEnabled: true });
      spec.getUserSyncs({ iframeEnabled: true });
      expect(docStub.firstCall.args[0]).to.include({ componentType: 'bidder', componentName: 'pubxAlias' });
      expect(docStub.secondCall.args[0]).to.include({ componentName: 'pubx' });
    });

    it('takes the page URL and referrer from refererInfo, without the query string', function () {
      const refStub = sandbox.stub(refererDetection, 'getRefererInfo').returns({
        page: 'https://page.example/article?a=1',
        topmostLocation: 'https://top.example/',
        ref: 'https://referrer.example/from?b=2'
      });
      const url = spec.getUserSyncs.call({ ...spec, code: 'pubxAlias' }, { iframeEnabled: true })[0].url;
      expect(url).to.include(`&pu=${encodeURIComponent('https://page.example/article')}&`);
      expect(url).to.include(`&pref=${encodeURIComponent('https://referrer.example/from')}&`);
      expect(refStub.firstCall.args[0]).to.include({ componentType: 'bidder', componentName: 'pubxAlias' });
    });

    it('falls back to topmostLocation but never to the browser location or referrer', function () {
      sandbox.stub(refererDetection, 'getRefererInfo').returns({ page: null, topmostLocation: 'https://top.example/', ref: null });
      let url = spec.getUserSyncs({ iframeEnabled: true })[0].url;
      expect(url).to.include(`&pu=${encodeURIComponent('https://top.example/')}&pref=&`);
      refererDetection.getRefererInfo.returns({ page: null, topmostLocation: null, ref: null });
      url = spec.getUserSyncs({ iframeEnabled: true })[0].url;
      expect(url).to.include('&pu=&pref=&');
    });

    it('does not send keywords, description or title when transmitPageDetail is denied', function () {
      sandbox.stub(document, 'title').value('a title');
      config.setConfig({ pageDetail: { reduce: true } });
      try {
        const url = spec.getUserSyncs({ iframeEnabled: true })[0].url;
        expect(url).to.include('?pkw=&pd=&');
        expect(url).to.match(/&pt=$/);
      } finally {
        config.resetConfig();
      }
    });
  });

  describe('interpretResponse', function () {
    const serverResponse = {
      body: {
        TTL: 300,
        adm: '<div>some creative</div>',
        cid: 'TKmB',
        cpm: 500,
        currency: 'JPY',
        height: 250,
        width: 300,
        adomains: [
          'test.com'
        ],
      }
    };

    const bidRequests = [
      {
        id: '26c1ee0038ac11',
        params: {
          sid: '12345abc'
        }
      }
    ];

    const bidResponses = [
      {
        requestId: '26c1ee0038ac11',
        cpm: 500,
        currency: 'JPY',
        width: 300,
        height: 250,
        creativeId: 'TKmB',
        netRevenue: true,
        ttl: 300,
        ad: '<div>some creative</div>',
        meta: {
          advertiserDomains: [
            'test.com'
          ]
        },
      }
    ];
    it('should return empty array when required param is empty', function () {
      const serverResponseWithCidEmpty = {
        body: {
          TTL: 300,
          adm: '<div>some creative</div>',
          cid: '',
          cpm: '',
          currency: 'JPY',
          height: 250,
          width: 300,
        }
      };
      const result = spec.interpretResponse(serverResponseWithCidEmpty, bidRequests[0]);
      expect(result).to.be.empty;
    });
    it('handles banner responses', function () {
      const result = spec.interpretResponse(serverResponse, bidRequests[0])[0];
      expect(result.requestId).to.equal(bidResponses[0].requestId);
      expect(result.width).to.equal(bidResponses[0].width);
      expect(result.height).to.equal(bidResponses[0].height);
      expect(result.creativeId).to.equal(bidResponses[0].creativeId);
      expect(result.currency).to.equal(bidResponses[0].currency);
      expect(result.netRevenue).to.equal(bidResponses[0].netRevenue);
      expect(result.ttl).to.equal(bidResponses[0].ttl);
      expect(result.ad).to.equal(bidResponses[0].ad);
      expect(result.meta.advertiserDomains).deep.to.equal(bidResponses[0].meta.advertiserDomains);
    });
  });
});
