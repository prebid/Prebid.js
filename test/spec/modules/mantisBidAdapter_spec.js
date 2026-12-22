import { expect } from 'chai';
import { spec, storage, sfPostMessage, iframePostMessage } from 'modules/mantisBidAdapter.js';
import * as utils from 'src/utils.js';
import { config } from 'src/config.js';
import * as pageDetail from 'src/activities/pageDetail.js';
import * as refererDetection from 'src/refererDetection.js';
import { buildWindowTree } from '../../helpers/refererDetectionHelper.js';
import { server } from 'test/mocks/xhr.js';

describe('MantisAdapter', function () {
  const sandbox = sinon.createSandbox();

  beforeEach(function () {
    sandbox.useFakeTimers();
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('isBidRequestValid', function () {
    const bid = {
      'bidder': 'mantis',
      'params': {
        'property': '10433394',
        'zone': 'zone'
      },
      'adUnitCode': 'adunit-code',
      'sizes': [[300, 250], [300, 600]],
      'bidId': '30b31c1838de1e',
      'bidderRequestId': '22edbae2733bf6',
      'auctionId': '1d1a030790a475',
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

  describe('viewability', function() {
    it('iframe (viewed)', () => {
      let viewed = false;

      sandbox.stub(document, 'getElementsByTagName').withArgs('iframe').returns([
        {
          name: 'mantis',
          getBoundingClientRect: () => ({
            top: 10,
            bottom: 260,
            left: 10,
            right: 190,
            width: 300,
            height: 250
          })
        }
      ]);

      iframePostMessage({ innerHeight: 500, innerWidth: 500 }, 'mantis', () => viewed = true);

      sandbox.clock.runAll();

      expect(viewed).to.equal(true);
    });

    it('safeframe (viewed)', () => {
      let viewed = false;

      sfPostMessage({
        ext: {
          register: (width, height, callback) => {
            expect(width).to.equal(100);
            expect(height).to.equal(200);

            callback();
          },
          inViewPercentage: () => 60
        }
      }, 100, 200, () => viewed = true);

      expect(viewed).to.equal(true);
    });

    it('safeframe (unviewed)', () => {
      let viewed = false;

      sfPostMessage({
        ext: {
          register: (width, height, callback) => {
            expect(width).to.equal(100);
            expect(height).to.equal(200);

            callback();
          },
          inViewPercentage: () => 30
        }
      }, 100, 200, () => viewed = true);

      expect(viewed).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    const bidRequests = [
      {
        'bidder': 'mantis',
        'params': {
          'property': '10433394',
          'zone': 'zone'
        },
        'adUnitCode': 'adunit-code',
        'sizes': [[300, 250], [300, 600]],
        'bidId': '30b31c1838de1e',
        'bidderRequestId': '22edbae2733bf6',
        'auctionId': '1d1a030790a475',
      }
    ];

    it('gdpr consent not required', function () {
      const request = spec.buildRequests(bidRequests, { gdprConsent: { gdprApplies: false } });

      expect(request.url).not.to.include('consent=false');
    });

    it('gdpr consent required', function () {
      const request = spec.buildRequests(bidRequests, { gdprConsent: { gdprApplies: true } });

      expect(request.url).to.include('consent=false');
    });

    it('usp consent', function () {
      const request = spec.buildRequests(bidRequests, { uspConsent: 'foobar' });

      expect(request.url).to.include('usp=foobar');
    });

    it('domain override', function () {
      window.mantis_domain = 'https://foo';
      const request = spec.buildRequests(bidRequests);

      expect(request.url).to.include('https://foo');

      delete window.mantis_domain;
    });

    it('standard request', function () {
      const request = spec.buildRequests(bidRequests);

      expect(request.url).to.include('property=10433394');
      expect(request.url).to.include('bids[0][bidId]=30b31c1838de1e');
      expect(request.url).to.include('bids[0][config][zone]=zone');
      expect(request.url).to.include('bids[0][sizes][0][width]=300');
      expect(request.url).to.include('bids[0][sizes][0][height]=250');
      expect(request.url).to.include('bids[0][sizes][1][width]=300');
      expect(request.url).to.include('bids[0][sizes][1][height]=600');
    });

    it('use window uuid', function () {
      window.mantis_uuid = 'foo';

      const request = spec.buildRequests(bidRequests);

      expect(request.url).to.include('uuid=foo');

      delete window.mantis_uuid;
    });

    it('use storage uuid', function () {
      sandbox.stub(storage, 'hasLocalStorage').callsFake(() => true);
      sandbox.stub(storage, 'getDataFromLocalStorage').withArgs('mantis:uuid').returns('bar');

      const request = spec.buildRequests(bidRequests);

      expect(request.url).to.include('uuid=bar');
    });

    it('detect amp', function () {
      sandbox.stub(utils, 'getWindowTop').returns({});
      var oldContext = window.context;

      window.context = {};
      window.context.tagName = 'AMP-AD';
      window.context.canonicalUrl = 'https://canonical.example/';
      window.context.location = { href: 'https://amp-location.example/' };
      window.context.referrer = 'https://amp-referrer.example/';

      try {
        let request = spec.buildRequests(bidRequests, { refererInfo: { page: 'https://page.example/amp', canonicalUrl: 'https://canonical.example/amp', topmostLocation: 'https://source.example/amp', ref: 'https://referrer.example/' } });
        expect(request.url).to.include('amp=true');
        expect(request.url).to.include('url=https%3A%2F%2Fcanonical.example%2Famp');
        expect(request.url).to.include('referrer=https%3A%2F%2Freferrer.example%2F');

        request = spec.buildRequests(bidRequests, { refererInfo: { page: 'https://page.example/amp', canonicalUrl: null, topmostLocation: 'https://source.example/amp', ref: null } });
        expect(request.url).to.include('url=https%3A%2F%2Fsource.example%2Famp');

        request = spec.buildRequests(bidRequests, { refererInfo: { page: 'https://page.example/amp', canonicalUrl: null, topmostLocation: null, ref: null } });
        expect(request.url).to.include('amp=true');
        expect(request.url).not.to.include('url=');
        expect(request.url).not.to.include('referrer=');
        expect(request.url).not.to.include('amp-location.example');
        expect(request.url).not.to.include('amp-referrer.example');
      } finally {
        window.context = oldContext;
      }
    });

    it('sends the AMP context referrer that referer detection reads in an AMP ad frame', function () {
      const ampWindow = buildWindowTree(['https://example.com/some/page/amp/', 'https://ad-iframe.ampproject.org/ad']);
      ampWindow.context = {
        sourceUrl: 'https://example.com/some/page/amp/',
        canonicalUrl: 'https://example.com/some/page/',
        referrer: 'https://news.example/'
      };
      const request = spec.buildRequests(bidRequests, { refererInfo: refererDetection.detectReferer(ampWindow)() });
      expect(request.url).to.include('referrer=https%3A%2F%2Fnews.example%2F');
    });
  });

  describe('page URL and referrer', function () {
    const bidRequests = [{ bidder: 'mantis', params: { property: '10433394', zone: 'zone' }, sizes: [[300, 250]], bidId: 'b1' }];

    beforeEach(function () {
      window.mantis_link = true;
    });

    afterEach(function () {
      delete window.mantis_link;
    });

    it('takes url from refererInfo.topmostLocation and referrer from refererInfo.ref', function () {
      const request = spec.buildRequests(bidRequests, {
        refererInfo: { page: 'https://page.example/article', topmostLocation: 'https://top.example/', ref: 'https://referrer.example/' }
      });
      expect(request.url).to.include('url=https%3A%2F%2Ftop.example%2F');
      expect(request.url).to.include('referrer=https%3A%2F%2Freferrer.example%2F');
    });

    it('never falls back to the browser', function () {
      const request = spec.buildRequests(bidRequests, { refererInfo: { page: 'https://page.example/article', topmostLocation: null, ref: null } });
      expect(request.url).not.to.include('referrer=');
      expect(request.url).not.to.include('url=');
      expect(request.url).not.to.include(encodeURIComponent(window.location.href));
    });

    it('does not send url from an iframe', function () {
      delete window.mantis_link;
      sandbox.stub(utils, 'getWindowTop').returns({});
      const request = spec.buildRequests(bidRequests, { refererInfo: { page: 'https://page.example/article', ref: 'https://referrer.example/' } });
      expect(request.url).to.include('iframe=true');
      expect(request.url).not.to.include('url=');
      expect(request.url).to.include('referrer=https%3A%2F%2Freferrer.example%2F');
    });

    it('reads refererInfo for the alias in use in user syncs', function () {
      const stub = sandbox.stub(refererDetection, 'getRefererInfo').returns({ page: 'https://page.example/', topmostLocation: 'https://sync-page.example/', ref: 'https://sync-ref.example/' });
      const [sync] = spec.getUserSyncs.call({ ...spec, code: 'mantisAlias' }, { iframeEnabled: true });
      expect(sync.url).to.include('url=https%3A%2F%2Fsync-page.example%2F');
      expect(sync.url).to.include('referrer=https%3A%2F%2Fsync-ref.example%2F');
      expect(stub.firstCall.args[0]).to.include({ componentType: 'bidder', componentName: 'mantisAlias' });
    });
  });

  describe('page title', function () {
    const bidRequests = [{ bidder: 'mantis', params: { property: '10433394', zone: 'zone' }, sizes: [[300, 250]], bidId: 'b1' }];

    beforeEach(function () {
      window.mantis_link = true;
      sandbox.stub(utils, 'getWindowTop').returns({
        document: { title: 'Mantis Title', referrer: 'https://ref.example/', location: { href: 'https://page.example/' } }
      });
    });

    afterEach(function () {
      delete window.mantis_link;
      config.resetConfig();
    });

    it('sends the top window title when transmitPageDetail is allowed', function () {
      const request = spec.buildRequests(bidRequests, { bidderCode: 'mantis' });
      expect(request.url).to.include('title=Mantis%20Title');
    });

    it('sends an empty title when transmitPageDetail is denied', function () {
      config.setConfig({ pageDetail: { reduce: true } });
      const request = spec.buildRequests(bidRequests, { bidderCode: 'mantis', refererInfo: { page: 'https://page.example/', topmostLocation: 'https://top.example/' } });
      expect(request.url).not.to.include('Mantis');
      expect(request.url).to.include('url=https%3A%2F%2Ftop.example%2F');
    });

    it('checks the title against the alias in use for bid requests and user syncs', function () {
      const stub = sinon.stub(pageDetail, 'getDocumentTitle').returns('');
      try {
        spec.buildRequests(bidRequests, { bidderCode: 'mantisAlias' });
        spec.getUserSyncs.call({ ...spec, code: 'mantisAlias' }, { iframeEnabled: true });
        spec.getUserSyncs.call({ ...spec, code: 'mantisAlias' }, { pixelEnabled: true });
        expect(stub.callCount).to.equal(3);
        stub.getCalls().forEach(call => expect(call.args[0]).to.include({ componentType: 'bidder', componentName: 'mantisAlias' }));
      } finally {
        stub.restore();
      }
    });
  });

  describe('getUserSyncs', function () {
    it('iframe', function () {
      const result = spec.getUserSyncs({
        iframeEnabled: true
      });

      expect(result[0].type).to.equal('iframe');
      expect(result[0].url).to.include('https://mantodea.mantisadnetwork.com/prebid/iframe');
    });

    it('pixel', function () {
      const result = spec.getUserSyncs({
        pixelEnabled: true
      });

      expect(result[0].type).to.equal('image');
      expect(result[0].url).to.include('https://mantodea.mantisadnetwork.com/prebid/pixel');
    });
  });

  describe('interpretResponse', function () {
    it('use ad ttl if provided', function () {
      const response = {
        body: {
          ttl: 360,
          uuid: 'uuid',
          ads: [
            {
              bid: 'bid',
              cpm: 1,
              view: 'view',
              width: 300,
              ttl: 250,
              height: 250,
              html: '<!-- Creative -->'
            }
          ]
        }
      };

      const expectedResponse = [
        {
          requestId: 'bid',
          cpm: 1,
          width: 300,
          height: 250,
          ttl: 250,
          ad: '<!-- Creative -->',
          creativeId: 'view',
          netRevenue: true,
          meta: {
            advertiserDomains: []
          },
          currency: 'USD'
        }
      ];
      let bidderRequest;

      const result = spec.interpretResponse(response, { bidderRequest });
      expect(result[0]).to.deep.equal(expectedResponse[0]);
    });

    it('use global ttl if provded', function () {
      const response = {
        body: {
          ttl: 360,
          uuid: 'uuid',
          ads: [
            {
              bid: 'bid',
              cpm: 1,
              view: 'view',
              domains: ['foobar.com'],
              width: 300,
              height: 250,
              html: '<!-- Creative -->'
            }
          ]
        }
      };

      const expectedResponse = [
        {
          requestId: 'bid',
          cpm: 1,
          width: 300,
          height: 250,
          ttl: 360,
          ad: '<!-- Creative -->',
          creativeId: 'view',
          netRevenue: true,
          meta: {
            advertiserDomains: ['foobar.com']
          },
          currency: 'USD'
        }
      ];
      let bidderRequest;

      const result = spec.interpretResponse(response, { bidderRequest });
      expect(result[0]).to.deep.equal(expectedResponse[0]);
    });

    it('display ads returned', function () {
      const response = {
        body: {
          uuid: 'uuid',
          ads: [
            {
              bid: 'bid',
              cpm: 1,
              view: 'view',
              width: 300,
              domains: ['foobar.com'],
              height: 250,
              html: '<!-- Creative -->'
            }
          ]
        }
      };

      const expectedResponse = [
        {
          requestId: 'bid',
          cpm: 1,
          width: 300,
          height: 250,
          ttl: 86400,
          ad: '<!-- Creative -->',
          creativeId: 'view',
          netRevenue: true,
          meta: {
            advertiserDomains: ['foobar.com']
          },
          currency: 'USD'
        }
      ];
      let bidderRequest;

      sandbox.stub(storage, 'hasLocalStorage').returns(true);
      const spy = sandbox.spy(storage, 'setDataInLocalStorage');

      const result = spec.interpretResponse(response, { bidderRequest });

      expect(spy.calledWith('mantis:uuid', 'uuid'));
      expect(result[0]).to.deep.equal(expectedResponse[0]);
      expect(window.mantis_uuid).to.equal(response.body.uuid);
    });

    it('no ads returned', function () {
      const response = {
        body: {
          ads: []
        }
      };
      let bidderRequest;

      const result = spec.interpretResponse(response, { bidderRequest });
      expect(result.length).to.equal(0);
    });
  });
});

describe('MantisAdapter iframe messages', function () {
  const PIXEL = 'https://mantodea.mantisadnetwork.com/viewed?view=1';
  let sandbox, frameEl, innerEl, otherEl, frames;

  function addFrame(doc) {
    const el = doc.createElement('iframe');
    el.src = 'about:blank';
    doc.body.appendChild(el);
    return el;
  }

  function fakeFrame(name, contentWindow) {
    return {
      name,
      contentWindow,
      getBoundingClientRect: () => ({ top: 10, bottom: 260, left: 10, right: 190, width: 300, height: 250 })
    };
  }

  function post(data, source) {
    window.dispatchEvent(new MessageEvent('message', { data, source }));
    sandbox.clock.tick(2000);
  }

  function pixelRequests() {
    return server.requests.filter(rq => rq.url.includes('/viewed'));
  }

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    frameEl = addFrame(document);
    innerEl = addFrame(frameEl.contentDocument);
    otherEl = addFrame(document);
    frames = [fakeFrame('mantis-ad', frameEl.contentWindow), fakeFrame('other-ad', otherEl.contentWindow)];
    sandbox.stub(document, 'getElementsByTagName').withArgs('iframe').callsFake(() => frames);
    sandbox.useFakeTimers();
    delete window.$sf;
    delete window.mantis_domain;
  });

  afterEach(function () {
    sandbox.restore();
    frameEl.remove();
    otherEl.remove();
    delete window.$sf;
    delete window.mantis_domain;
  });

  it('fires the pixel without credentials for a message from the named frame', function () {
    post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel: PIXEL } }, frameEl.contentWindow);

    const requests = pixelRequests();
    expect(requests).to.have.length(1);
    expect(requests[0].url).to.equal(PIXEL);
    expect(requests[0].withCredentials).to.equal(false);
  });

  it('fires the pixel for a message from a window nested in the named frame', function () {
    post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel: PIXEL } }, innerEl.contentWindow);

    expect(pixelRequests()).to.have.length(1);
  });

  it('ignores a message from a window outside the named frame', function () {
    post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel: PIXEL } }, otherEl.contentWindow);

    expect(pixelRequests()).to.have.length(0);
  });

  it('only fires https pixels on the Mantis host', function () {
    [
      'http://mantodea.mantisadnetwork.com/viewed',
      'https://example.com/viewed',
      'https://mantodea.mantisadnetwork.com.example.com/viewed',
      'javascript:alert(1)//viewed',
      '/viewed',
      42
    ].forEach(pixel => {
      post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel } }, frameEl.contentWindow);
    });

    expect(pixelRequests()).to.have.length(0);
  });

  it('fires the parsed absolute pixel URL', function () {
    post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel: 'https:/mantodea.mantisadnetwork.com/../viewed' } }, frameEl.contentWindow);

    const requests = pixelRequests();
    expect(requests).to.have.length(1);
    expect(requests[0].url).to.equal('https://mantodea.mantisadnetwork.com/viewed');
  });

  it('accepts pixels on the host of mantis_domain', function () {
    window.mantis_domain = 'https://custom.example';

    post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel: PIXEL } }, frameEl.contentWindow);
    post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel: 'https://custom.example/viewed' } }, frameEl.contentWindow);

    const requests = pixelRequests();
    expect(requests).to.have.length(1);
    expect(requests[0].url).to.equal('https://custom.example/viewed');
  });

  it('accepts pixels on the host of a scheme-relative mantis_domain', function () {
    window.mantis_domain = '//custom.example';

    post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel: 'https://custom.example/viewed' } }, frameEl.contentWindow);

    expect(pixelRequests()).to.have.length(1);
  });

  it('resolves a relative mantis_domain against the document base', function () {
    const base = document.createElement('base');
    base.href = 'https://proxy.example/';
    document.head.appendChild(base);
    try {
      window.mantis_domain = '/mantis';

      post({ mantis: true, type: 'iframe', data: { frame: 'mantis-ad', pixel: 'https://proxy.example/mantis/viewed' } }, frameEl.contentWindow);
    } finally {
      base.remove();
    }

    expect(pixelRequests()).to.have.length(1);
  });

  it('checks the pixel in the safeframe path', function () {
    window.$sf = { ext: { register: (w, h, callback) => callback(), inViewPercentage: () => 100 } };

    post({ mantis: true, type: 'iframe', data: { pixel: 'https://example.com/viewed' } }, null);
    expect(pixelRequests()).to.have.length(0);

    post({ mantis: true, type: 'iframe', data: { pixel: PIXEL } }, null);
    expect(pixelRequests()).to.have.length(1);
  });

  it('ignores messages without object data', function () {
    const errors = [];
    const onError = (e) => { errors.push(e); e.preventDefault(); };
    window.addEventListener('error', onError);
    try {
      [null, undefined, 'mantis', { mantis: true, type: 'iframe', data: null }].forEach(data => {
        post(data, frameEl.contentWindow);
      });
    } finally {
      window.removeEventListener('error', onError);
    }

    expect(errors).to.have.length(0);
    expect(pixelRequests()).to.have.length(0);
  });
});
