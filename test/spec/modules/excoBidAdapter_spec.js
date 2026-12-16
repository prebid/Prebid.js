import { expect } from 'chai';
import { spec as adapter, AdapterHelpers, SID, ENDPOINT, BIDDER_CODE } from 'modules/excoBidAdapter';
import { BANNER, VIDEO } from '../../../src/mediaTypes.js';
import { config } from '../../../src/config.js';
import sinon from 'sinon';
import { server } from 'test/mocks/xhr.js';
import * as utils from 'src/utils.js';

describe('ExcoBidAdapter', function () {
  const helpers = new AdapterHelpers();

  const BID = {
    bidId: '1731e91fa1236fd',
    adUnitCode: '300x250',
    bidder: BIDDER_CODE,
    params: {
      accountId: 'accountId',
      publisherId: 'publisherId',
      tagId: 'tagId',
    },
    mediaTypes: {
      banner: {
        sizes: [[300, 250]],
      },
    },
    transactionId: 'transactionId',
    sizes: [[300, 250]],
    bidderRequestId: '1677eaa35e64f46',
    auctionId: 'auctionId',
    bidRequestsCount: 1,
    bidderRequestsCount: 1,
    bidderWinsCount: 0,
  };

  const BIDDER_REQUEST = {
    bidderCode: BIDDER_CODE,
    auctionId: 'auctionId',
    bidderRequestId: '1677eaa35e64f46',
    bids: [BID],
    gdprConsent: {
      consentString: 'consent_string',
      gdprApplies: true,
    },
    gppString: 'gpp_string',
    gppSid: [7],
    uspConsent: 'consent_string',
    refererInfo: {
      page: 'https://www.greatsite.com',
      ref: 'https://www.somereferrer.com',
    },
    ortb2: {
      site: {
        content: {
          language: 'en',
        },
      },
      device: {
        w: 1309,
        h: 1305,
        dnt: 0,
        ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
        language: 'en',
        sua: {
          source: 1,
          platform: { brand: 'Windows' },
          browsers: [
            { brand: 'Not(A:Brand', version: ['99'] },
            { brand: 'Google Chrome', version: ['133'] },
            { brand: 'Chromium', version: ['133'] },
          ],
          mobile: 0,
        },
      }
    },
  };

  const BID_SERVER_RESPONSE = {
    body: {
      ext: {
        usersync: {
          exco: {
            status: 'none',
            syncs: [
              {
                url: 'https://example.com/sync.gif',
                type: 'image'
              },
              {
                url: 'https://example.com/sync.html',
                type: 'iframe'
              }
            ]
          }
        }
      }
    }
  };

  let BUILT_REQ = null;

  describe('isBidRequestValid', function () {
    it('should return false if accountId is missing', function () {
      const bid = { ...BID, params: { publisherId: 'publisherId', tagId: 'tagId' } };
      expect(adapter.isBidRequestValid(bid)).to.be.false;
    });

    it('should return false if publisherId is missing', function () {
      const bid = { ...BID, params: { accountId: 'accountId', tagId: 'tagId' } };
      expect(adapter.isBidRequestValid(bid)).to.be.false;
    });

    it('should return false if tagId is missing', function () {
      const bid = { ...BID, params: { accountId: 'accountId', publisherId: 'publisherId' } };
      expect(adapter.isBidRequestValid(bid)).to.be.false;
    });

    it('should return true if all required params are present', function () {
      expect(adapter.isBidRequestValid(BID)).to.be.true;
    });
  });

  describe('buildRequests', function () {
    let sandbox;
    before(function () {
      sandbox = sinon.createSandbox();
      sandbox.stub(Date, 'now').returns(1000);
    });

    it('should build request', function () {
      config.setConfig({
        bidderTimeout: 3000,
        enableTIDs: true,
      });

      const requests = adapter.buildRequests([BID], BIDDER_REQUEST);
      expect(requests).to.have.length(1);

      const req = requests[0];
      expect(req.method).to.equal('POST');
      expect(req.url).to.equal(ENDPOINT);

      const ext = req.data.ext[BIDDER_CODE] || {};
      expect(ext.pbversion).to.equal('$prebid.version$');
      expect(ext.sid).to.equal(SID);

      BUILT_REQ = req;
    });

    after(function () {
      sandbox.restore();
    });
  });

  describe('interpretResponse', function () {
    const SERVER_RESPONSE = {
      body: {
        id: 'b1ec10d0-a1af-44e5-8a85-cb7b1652fe81',
        seatbid: [
          {
            bid: [
              {
                id: 'b7b6eddb-9924-425e-aa52-5eba56689abe',
                impid: BID.bidId,
                cpm: 10.56,
                adm: '<iframe>console.log("hello world")</iframe>',
                lurl: 'https://ads-ssp-stg.hit.buzz/loss?loss=${AUCTION_LOSS}&min_to_win=${AUCTION_MIN_TO_WIN}',
                nurl: 'http://example.com/win/1234',
                adomain: ['crest.com'],
                iurl: 'https://thetradedesk-t-general.s3.amazonaws.com/AdvertiserLogos/qrr9d3g.png',
                crid: 'h6bvt3rl',
                w: 300,
                h: 250,
                mtype: 2,
                creativeId: 'h6bvt3rl',
                netRevenue: true,
                mediaType: BANNER,
                ext: {
                  advid: 37981,
                  bidtype: 1,
                  dspid: 377,
                  origbidcpm: 0,
                  origbidcur: 'USD',
                  wDSPByrId: '3000',
                },
                currency: 'USD',
              },
            ],
          },
        ],
      }
    };

    it('should return an array of interpreted banner responses', function () {
      const responses = adapter.interpretResponse(SERVER_RESPONSE, BUILT_REQ);
      expect(responses).to.have.length(1);
      expect(responses[0]).to.deep.equal({
        seatBidId: 'b7b6eddb-9924-425e-aa52-5eba56689abe',
        mediaType: BANNER,
        requestId: BID.bidId,
        cpm: 10.56,
        width: 300,
        height: 250,
        adapterCode: BIDDER_CODE,
        bidderCode: BIDDER_CODE,
        creativeId: 'h6bvt3rl',
        creative_id: 'h6bvt3rl',
        ttl: 3000,
        eventtrackers: [],
        meta: {
          advertiserDomains: [
            'crest.com'
          ],
          mediaType: BANNER
        },
        ad: '<div style="position:absolute;left:0px;top:0px;visibility:hidden;"><img src="http://example.com/win/1234"></div><iframe>console.log("hello world")</iframe>',
        netRevenue: true,
        nurl: 'http://example.com/win/1234',
        currency: 'USD',
        adUrl: undefined,
      });
    });

    it('should keep netRevenue false when the bid says so', function () {
      expect(helpers.adoptBidResponse({ meta: {} }, { netRevenue: false }, {}).netRevenue).to.equal(false);
      expect(helpers.adoptBidResponse({ meta: {} }, {}, {}).netRevenue).to.equal(true);
    });

    it('should return empty array when there is no response', function () {
      const responses = adapter.interpretResponse(null, BUILT_REQ);
      expect(responses).to.have.length(0);
    });

    it('should return empty array when there is no ad', function () {
      const responses = adapter.interpretResponse({ price: 1, ad: '' }, BUILT_REQ);
      expect(responses).to.have.length(0);
    });

    it('should return empty array when there is no price', function () {
      const responses = adapter.interpretResponse({
        price: null,
        ad: 'great ad',
      }, BUILT_REQ);
      expect(responses).to.have.length(0);
    });
  });

  describe('getUserSyncs', function () {
    const serverResponses = [BID_SERVER_RESPONSE];
    const isExcoSync = (sync) => sync.type === 'iframe' && sync.url.startsWith('https://cdn.ex.co/sync/');

    it('should return only the exco sync if no server responses', function () {
      const syncs = adapter.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, []);
      expect(syncs).to.have.length(1);
      expect(isExcoSync(syncs[0])).to.be.true;
    });

    it('should return empty if no server responses and iframes are disabled', function () {
      const syncs = adapter.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, []);
      expect(syncs).to.deep.equal([]);
    });

    it('should return iframe only user syncs', function () {
      const syncs = adapter.getUserSyncs({ iframeEnabled: true, pixelEnabled: false }, serverResponses);
      expect(syncs).to.have.length(2);
      expect(isExcoSync(syncs[0])).to.be.true;
      expect(syncs[1]).to.deep.equal({ type: 'iframe', url: 'https://example.com/sync.html' });
    });

    it('should include gdpr consent in the exco sync url', function () {
      const [sync] = adapter.getUserSyncs({ iframeEnabled: true }, [], { gdprApplies: true, consentString: 'abc' });
      const params = new URL(sync.url).searchParams;
      expect(params.get('gdpr')).to.equal('1');
      expect(params.get('gdpr_consent')).to.equal('abc');
    });

    it('should not double-encode consent strings in the exco sync url', function () {
      const params = new URL(helpers.createSyncUrl({
        gdprApplies: true,
        consentString: 'a+b/c=',
        gppString: 'DBABMA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA',
        applicableSections: [2, 6]
      })).searchParams;
      expect(params.get('gdpr_consent')).to.equal('a+b/c=');
      expect(params.get('gpp')).to.equal('DBABMA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA');
      expect(params.get('gpp_sid')).to.equal('2,6');
    });

    it('should return pixels only user syncs', function () {
      const syncs = adapter.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, serverResponses);
      expect(syncs).to.deep.equal([
        { type: 'image', url: 'https://example.com/sync.gif' },
      ]);
    });
  });

  describe('onTimeout', function () {
    const bid = {
      bidder: adapter.code,
      adUnitCode: 'adunit-code',
      sizes: [[300, 250]],
      // as adapterManager.callTimedOutBidders passes them: one entry per bid of this bidder on the ad unit
      params: [{
        accountId: 'accountId',
        publisherId: 'publisherId',
        tagId: 'tagId',
      }],
      metrics: {
        timeSince: () => 500,
      },
      ortb2: {}
    };

    it('should exists and be a function', () => {
      expect(adapter.onTimeout).to.exist.and.to.be.a('function');
    });

    it('Should create event url', function() {
      const pixelUrl = helpers.getEventUrl([bid], 'mcd_bidder_auction_timeout');
      adapter.onTimeout([bid]);
      expect(server.requests[0].url).to.equal(pixelUrl);
    });

    it('Should trigger event url', function() {
      adapter.onTimeout([bid]);
      expect(server.requests.length).to.equal(1);
    });

    it('Should include the bid params and time passed in the event url', function() {
      const params = new URL(helpers.getEventUrl([bid], 'mcd_bidder_auction_timeout')).searchParams;
      expect(params.get('publisherId')).to.equal('publisherId');
      expect(params.get('accountId')).to.equal('accountId');
      expect(params.get('tagId')).to.equal('tagId');
      expect(params.get('extraData.timepassed')).to.equal('500');
    });

    it('Should not throw when the bid has no metrics', function() {
      const { metrics, ...noMetrics } = bid;
      const params = new URL(helpers.getEventUrl([noMetrics], 'mcd_bidder_auction_timeout')).searchParams;
      expect(params.has('extraData.timepassed')).to.be.false;
      expect(params.get('tagId')).to.equal('tagId');
    });
  });

  describe('onBidWon', function() {
    it('should exists and be a function', () => {
      expect(adapter.onBidWon).to.exist.and.to.be.a('function');
    });

    it('Should trigger nurl pixel', function() {
      const bid = {
        bidder: adapter.code,
        adUnitCode: 'adunit-code',
        sizes: [[300, 250]],
        nurl: 'http://example.com/win/1234',
        mediaType: VIDEO,
        params: {
          accountId: 'accountId',
          publisherId: 'publisherId',
          tagId: 'tagId',
        }
      };

      adapter.onBidWon(bid);
      expect(server.requests.length).to.equal(1);
    });

    it('Should trigger nurl pixel with correct parameters', function() {
      const bid = {
        bidder: adapter.code,
        adUnitCode: 'adunit-code',
        sizes: [[300, 250]],
        nurl: 'http://example.com/win/1234?ad_auction_won',
        mediaType: VIDEO,
        params: {
          accountId: 'accountId',
          publisherId: 'publisherId',
          tagId: 'tagId',
        }
      };

      adapter.onBidWon(bid);

      expect(server.requests.length).to.equal(1);
      expect(server.requests[0].url).to.contain('ext_auction_won');
    });

    it('Should not trigger pixel if no bid nurl', function() {
      const bid = {
        bidder: adapter.code,
        adUnitCode: 'adunit-code',
        sizes: [[300, 250]],
        params: {
          accountId: 'accountId',
          publisherId: 'publisherId',
          tagId: 'tagId',
        }
      };

      adapter.onBidWon(bid);
      expect(server.requests.length).to.equal(0);
    });
  });

  describe('isDebugEnabled', function () {
    let originalConfig;

    beforeEach(function () {
      originalConfig = config.getConfig('debug');
    });

    afterEach(function () {
      config.setConfig({ debug: originalConfig });
    });

    it('should return true if debug is enabled in config', function () {
      config.setConfig({ debug: true });
      expect(helpers.isDebugEnabled()).to.be.true;
    });

    it('should return false if debug is disabled in config', function () {
      config.setConfig({ debug: false });
      expect(helpers.isDebugEnabled()).to.be.false;
    });

    it('should return true if URL contains exco_debug=true', function () {
      expect(helpers.isDebugEnabled('https://example.com?exco_debug=true')).to.be.true;
    });

    it('should return false if URL does not contain exco_debug=true', function () {
      expect(helpers.isDebugEnabled('https://example.com')).to.be.false;
    });
  });
});

describe('excoBidAdapter consent IDs', function () {
  it('declares its GVL ID', function () {
    expect(adapter.gvlid).to.equal(444);
  });
});

describe('excoBidAdapter postMessage handling', function () {
  const HREF = 'exco-test-player';
  let sandbox, helpers, handler, elements, parentWindow;

  function addFrame(doc, src) {
    const frame = doc.createElement('iframe');
    frame.src = src;
    doc.body.appendChild(frame);
    elements.push(frame);
    return frame;
  }

  function ping(source, href = HREF, origin = 'https://player.example') {
    handler({
      data: { type: 'exco-adapter', eventName: 'exco-adapter-ping', metadata: { href, sid: 'sid' } },
      source,
      origin
    });
  }

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    elements = [];
    parentWindow = { postMessage: sinon.spy(), frames: [] };
    const getParentWindow = utils.getParentWindow;
    sandbox.stub(utils, 'getParentWindow').callsFake(win => win === window ? parentWindow : getParentWindow(win));
    const addEventListener = window.addEventListener.bind(window);
    sandbox.stub(window, 'addEventListener').callsFake((type, listener, ...rest) => {
      if (type === 'message') {
        handler = listener;
      } else {
        addEventListener(type, listener, ...rest);
      }
    });
    helpers = new AdapterHelpers();
    helpers.listenForMessages();
  });

  afterEach(function () {
    sandbox.restore();
    elements.forEach(el => el.remove());
  });

  it('replies to a ping from the frame named by href', function () {
    const frame = addFrame(document, `about:blank#${HREF}`);
    const reply = sandbox.stub(frame.contentWindow, 'postMessage');

    ping(frame.contentWindow);

    sinon.assert.calledOnce(reply);
    const [message, targetOrigin] = reply.firstCall.args;
    expect(message.type).to.equal('exco-adapter');
    expect(message.eventName).to.equal('exco-adapter-pong');
    expect(message.metadata.sid).to.equal('sid');
    expect(message.metadata).to.have.property('viewPercent');
    expect(targetOrigin).to.equal('https://player.example');
    sinon.assert.notCalled(parentWindow.postMessage);
  });

  it('replies to the sending frame when several frames match href', function () {
    const first = addFrame(document, `about:blank#${HREF}`);
    const second = addFrame(document, `about:blank#${HREF}`);
    const firstReply = sandbox.stub(first.contentWindow, 'postMessage');
    const secondReply = sandbox.stub(second.contentWindow, 'postMessage');

    ping(second.contentWindow);

    sinon.assert.notCalled(firstReply);
    sinon.assert.calledOnce(secondReply);
  });

  it('uses * as the target origin for an opaque sender origin', function () {
    const frame = addFrame(document, `about:blank#${HREF}`);
    const reply = sandbox.stub(frame.contentWindow, 'postMessage');

    ping(frame.contentWindow, HREF, 'null');

    sinon.assert.calledWith(reply, sinon.match.object, '*');
  });

  it('replies to a sender nested inside the frame and to the frame', function () {
    const frame = addFrame(document, `about:blank#${HREF}`);
    const inner = addFrame(frame.contentDocument, 'about:blank');
    const innerReply = sandbox.stub(inner.contentWindow, 'postMessage');
    const frameReply = sandbox.stub(frame.contentWindow, 'postMessage');

    ping(inner.contentWindow);

    sinon.assert.calledOnce(innerReply);
    sinon.assert.calledOnce(frameReply);
  });

  it('ignores a ping from a window outside the frame', function () {
    const frame = addFrame(document, `about:blank#${HREF}`);
    const other = addFrame(document, 'about:blank#other');
    const frameReply = sandbox.stub(frame.contentWindow, 'postMessage');
    const otherReply = sandbox.stub(other.contentWindow, 'postMessage');

    ping(other.contentWindow);

    sinon.assert.notCalled(frameReply);
    sinon.assert.notCalled(otherReply);
    sinon.assert.notCalled(parentWindow.postMessage);
  });

  it('does not treat href as a selector', function () {
    const sender = addFrame(document, 'about:blank#sender');
    const input = document.createElement('input');
    input.setAttribute('value', 'abc');
    document.body.appendChild(input);
    elements.push(input);
    const reply = sandbox.stub(sender.contentWindow, 'postMessage');

    expect(() => ping(sender.contentWindow, 'x"], input[value^="a')).to.not.throw();

    sinon.assert.notCalled(reply);
    sinon.assert.notCalled(parentWindow.postMessage);
  });

  it('ignores pings without a string href or a source', function () {
    const frame = addFrame(document, `about:blank#${HREF}`);
    const reply = sandbox.stub(frame.contentWindow, 'postMessage');

    expect(() => {
      handler({ data: { type: 'exco-adapter', eventName: 'exco-adapter-ping' }, source: frame.contentWindow });
      handler({ data: null, source: frame.contentWindow });
      ping(frame.contentWindow, { includes: () => true });
      ping(frame.contentWindow, '');
      ping(null);
    }).to.not.throw();

    sinon.assert.notCalled(reply);
    sinon.assert.notCalled(parentWindow.postMessage);
  });
});
