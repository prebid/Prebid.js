import { expect } from 'chai';
import { makebidInterceptor } from '../../../modules/debugging/bidInterceptor.js';
import {
  makeBidderBidInterceptor,
  disableDebugging,
  getConfig,
  sessionLoader,
} from '../../../modules/debugging/debugging.js';
import '../../../modules/debugging/index.js';
import { makePbsInterceptor } from '../../../modules/debugging/pbsInterceptor.js';
import {
  configureFpdValidation,
  startAuctionFpdValidationHook,
  validateOrtb2ForDebug,
} from '../../../modules/debugging/fpdValidation.js';
import {
  bidderCapacityHook,
  configureCapacityDiagnostics,
  pbsCapacityHook,
  resetCapacityDiagnostics,
} from '../../../modules/debugging/capacityDiagnostics.js';
import { config } from '../../../src/config.js';
import { hook } from '../../../src/hook.js';
import {
  addBidderRequestsBound,
  addBidderRequestsHook,
  addBidResponseBound,
  addBidResponseHook,
} from '../../../modules/debugging/legacy.js';
import * as utils from '../../../src/utils.js';
import { addBidderRequests, addBidResponse } from '../../../src/auction.js';
import { prefixLog } from '../../../src/utils.js';
import { createBid } from '../../../src/bidfactory.js';
import { VIDEO, BANNER, NATIVE } from '../../../src/mediaTypes.js';
import { Renderer } from '../../../src/Renderer.js';

describe('bid interceptor', () => {
  let interceptor, mockSetTimeout;
  beforeEach(() => {
    mockSetTimeout = sinon.stub().callsFake((fn) => fn());
    const BidInterceptor = makebidInterceptor({ utils, VIDEO, BANNER, NATIVE, Renderer });
    interceptor = new BidInterceptor({ setTimeout: mockSetTimeout, logger: prefixLog('TEST') });
  });

  function setRules(...rules) {
    interceptor.updateConfig({
      intercept: rules
    });
  }

  describe('serializeConfig', () => {
    Object.entries({
      regexes: /pat/,
      functions: () => ({}),
      'undefined': undefined,
      date: new Date(),
      symbol: Symbol('test'),
      map: new Map(),
      set: new Set(),
    }).forEach(([test, arg]) => {
      it(`should filter out ${test}`, () => {
        const valid = [{ key1: 'value' }, { key2: 'value' }];
        const ser = interceptor.serializeConfig([...valid, { outer: { inner: arg } }]);
        expect(ser).to.eql(valid);
      });
    });
  });

  describe('match()', () => {
    Object.entries({
      value: { key: 'value' },
      regex: { key: /^value$/ },
      'function': (o) => o.key === 'value'
    }).forEach(([test, matcher]) => {
      describe(`by ${test}`, () => {
        it('should work on matching top-level properties', () => {
          setRules({ when: matcher });
          const rule = interceptor.match({ key: 'value' });
          expect(rule).to.not.eql(null);
        });

        it('should work on matching nested properties', () => {
          setRules({ when: { outer: { inner: matcher } } });
          const rule = interceptor.match({ outer: { inner: { key: 'value' } } });
          expect(rule).to.not.eql(null);
        });

        it('should not work on non-matching inputs', () => {
          setRules({ when: matcher });
          expect(interceptor.match({ key: 'different-value' })).to.not.be.ok;
          expect(interceptor.match({ differentKey: 'value' })).to.not.be.ok;
        });
      });
    });

    it('should respect rule order', () => {
      setRules({ when: { key: 'value' } }, { when: {} }, { when: {} });
      const rule = interceptor.match({});
      expect(rule.no).to.equal(2);
    });

    it('should pass extra arguments to property function matchers', () => {
      const matchDef = {
        key: sinon.stub(),
        outer: { inner: { key: sinon.stub() } }
      };
      const extraArgs = [{}, {}];
      setRules({ when: matchDef });
      interceptor.match({ key: {}, outer: { inner: { key: {} } } }, ...extraArgs);
      [matchDef.key, matchDef.outer.inner.key].forEach((fn) => {
        expect(fn.calledOnceWith(sinon.match.any, ...extraArgs.map(sinon.match.same))).to.be.true;
      });
    });

    it('should pass extra arguments to single-function matcher', () => {
      const matchDef = sinon.stub();
      setRules({ when: matchDef });
      const args = [{}, {}, {}];
      interceptor.match(...args);
      expect(matchDef.calledOnceWith(...args.map(sinon.match.same))).to.be.true;
    });
  });

  describe('rule', () => {
    function matchingRule({ replace, options }) {
      setRules({ when: {}, then: replace, options: options });
      return interceptor.match({});
    }

    describe('.replace()', () => {
      const REQUIRED_KEYS = [
        // https://docs.prebid.org/dev-docs/bidder-adaptor.html#bidder-adaptor-Interpreting-the-Response
        'requestId', 'cpm', 'currency', 'width', 'height', 'ttl',
        'creativeId', 'netRevenue', 'meta', 'ad'
      ];
      it('should include required bid response keys by default', () => {
        expect(matchingRule({}).replace({})).to.include.keys(REQUIRED_KEYS);
      });

      Object.entries({
        value: { key: 'value' },
        'function': () => ({ key: 'value' })
      }).forEach(([test, replDef]) => {
        describe(`by ${test}`, () => {
          it('should merge top-level properties with replace definition', () => {
            const result = matchingRule({ replace: replDef }).replace({});
            expect(result).to.include.keys(REQUIRED_KEYS);
            expect(result.key).to.equal('value');
          });

          it('should merge nested properties with replace definition', () => {
            const result = matchingRule({ replace: { outer: { inner: replDef } } }).replace({});
            expect(result).to.include.keys(REQUIRED_KEYS);
            expect(result.outer.inner).to.eql({ key: 'value' });
          });

          it('should respect array vs object definitions', () => {
            const result = matchingRule({ replace: { item: [replDef] } }).replace({});
            expect(result.item).to.be.an('array');
            expect(result.item.length).to.equal(1);
            expect(result.item[0]).to.eql({ key: 'value' });
          });
        });
      });

      it('should pass extra arguments to single function replacer', () => {
        const replDef = sinon.stub();
        const args = [{}, {}, {}];
        matchingRule({ replace: replDef }).replace(...args);
        expect(replDef.calledOnceWith(...args.map(sinon.match.same))).to.be.true;
      });

      it('should pass extra arguments to function property replacers', () => {
        const replDef = {
          key: sinon.stub(),
          outer: { inner: { key: sinon.stub() } }
        };
        const args = [{}, {}, {}];
        matchingRule({ replace: replDef }).replace(...args);
        [replDef.key, replDef.outer.inner.key].forEach((repl) => {
          expect(repl.calledOnceWith(...args.map(sinon.match.same))).to.be.true;
        });
      });
    });

    describe('.options', () => {
      it('should include default rule options', () => {
        const optDef = { someOption: 'value' };
        const ruleOptions = matchingRule({ options: optDef }).options;
        expect(ruleOptions).to.include(optDef);
        expect(ruleOptions).to.include(interceptor.DEFAULT_RULE_OPTIONS);
      });

      it('should override defaults', () => {
        const optDef = { delay: 123 };
        const ruleOptions = matchingRule({ options: optDef }).options;
        expect(ruleOptions).to.eql(optDef);
      });
    });
  });

  describe('intercept()', () => {
    let done, addBid;

    function intercept(args = {}) {
      const bidRequest = { bids: args.bids || [] };
      return interceptor.intercept(Object.assign({ bidRequest, done, addBid }, args));
    }

    beforeEach(() => {
      done = sinon.spy();
      addBid = sinon.spy();
    });

    describe('on no match', () => {
      it('should return untouched bids and bidRequest', () => {
        const bids = [{}, {}];
        const bidRequest = {};
        const result = intercept({ bids, bidRequest });
        expect(result.bids).to.equal(bids);
        expect(result.bidRequest).to.equal(bidRequest);
      });

      it('should call done() immediately', () => {
        intercept();
        expect(done.calledOnce).to.be.true;
        expect(mockSetTimeout.args[0][1]).to.equal(0);
      });

      it('should not call addBid', () => {
        intercept();
        expect(addBid.called).to.not.be.ok;
      });
    });

    describe('on match', () => {
      let match1, match2, repl1, repl2;
      const DELAY_1 = 123;
      const DELAY_2 = 321;
      const REQUEST = {
        bids: [
          { id: 1, match: false },
          { id: 2, match: 1 },
          { id: 3, match: 2 }
        ]
      };

      beforeEach(() => {
        match1 = sinon.stub().callsFake((bid) => bid.match === 1);
        match2 = sinon.stub().callsFake((bid) => bid.match === 2);
        repl1 = sinon.stub().returns({ replace: 1 });
        repl2 = sinon.stub().returns({ replace: 2 });
        setRules(
          { when: match1, then: repl1, options: { delay: DELAY_1 } },
          { when: match2, then: repl2, options: { delay: DELAY_2 } },
        );
      });

      it('should return only non-matching bids', () => {
        const { bids, bidRequest } = intercept({ bidRequest: REQUEST });
        expect(bids).to.eql([REQUEST.bids[0]]);
        expect(bidRequest.bids).to.eql([REQUEST.bids[0]]);
      });

      it('should call addBid for each matching bid', () => {
        intercept({ bidRequest: REQUEST });
        expect(addBid.callCount).to.equal(2);
        expect(addBid.calledWith(sinon.match({ replace: 1, isDebug: true }), REQUEST.bids[1])).to.be.true;
        expect(addBid.calledWith(sinon.match({ replace: 2, isDebug: true }), REQUEST.bids[2])).to.be.true;
        [DELAY_1, DELAY_2].forEach((delay) => {
          expect(mockSetTimeout.calledWith(sinon.match.any, delay)).to.be.true;
        });
      });

      it('should not call onBid when then is null', () => {
        setRules({
          when: { id: 2 },
          then: null
        });
        intercept({ bidRequest: REQUEST });
        sinon.assert.notCalled(addBid);
      });

      it('should call done()', () => {
        intercept({ bidRequest: REQUEST });
        expect(done.calledOnce).to.be.true;
      });

      it('should pass bid and bidRequest to match and replace functions', () => {
        intercept({ bidRequest: REQUEST });
        Object.entries({
          1: [match1, repl1],
          2: [match2, repl2]
        }).forEach(([index, fns]) => {
          fns.forEach((fn) => {
            expect(fn.calledWith(REQUEST.bids[index], REQUEST)).to.be.true;
          });
        });
      });
    });
  });
});

describe('Debugging config', () => {
  it('should behave gracefully when sessionStorage throws', () => {
    const logError = sinon.stub();
    const getStorage = () => { throw new Error(); };
    getConfig({ enabled: false }, { getStorage, logger: { logError }, hook, utils });
    expect(logError.called).to.be.true;
  });

  it('registers the capacity hooks only while debugging is enabled', () => {
    const logger = { logMessage: sinon.stub(), logError: sinon.stub() };
    const storage = { setItem: sinon.stub(), removeItem: sinon.stub() };
    const registered = () => [
      hook.get('processBidderRequests').getHooks({ hook: bidderCapacityHook }).length,
      hook.get('processPBSRequest').getHooks({ hook: pbsCapacityHook }).length,
    ];
    try {
      expect(registered()).to.eql([0, 0]);
      getConfig({ enabled: true }, { getStorage: () => storage, DEBUG_KEY: 'key', config, hook, logger, utils });
      expect(registered()).to.eql([1, 1]);
    } finally {
      getConfig({ enabled: false }, { getStorage: () => storage, DEBUG_KEY: 'key', config, hook, logger, utils });
      config.resetConfig();
    }
    expect(registered()).to.eql([0, 0]);
  });
});

describe('fpdValidation', () => {
  const invalidOrtb2 = {
    imp: { id: 'invalid-top-level-property' },
    user: { yob: 'not-a-number' },
  };

  it('should validate against a clone and keep original ortb2 untouched', () => {
    const logWarn = sinon.spy();
    configureFpdValidation({ utils, logger: { logWarn } });
    const result = validateOrtb2ForDebug(invalidOrtb2);
    expect(result).to.equal(invalidOrtb2);
    expect(result.imp).to.deep.equal({ id: 'invalid-top-level-property' });
    expect(result.user).to.deep.equal({ yob: 'not-a-number' });
    // debugging does not alter data, so warnings read "Invalid" rather than "Filtered"
    expect(logWarn.firstCall.args[0]).to.match(/^Invalid /);
  });

  it('should throw when deepClone is not available', () => {
    const logWarn = sinon.spy();
    configureFpdValidation({ utils: { ...utils, deepClone: undefined }, logger: { logWarn } });
    expect(() => validateOrtb2ForDebug(invalidOrtb2)).to.throw();
    expect(logWarn.called).to.be.false;
  });

  it('should validate global and bidder ortb2 on startAuction', () => {
    const bidderOrtb2 = { user: { yob: 'bidder-not-a-number' } };
    const globalOrtb2 = { ...invalidOrtb2 };
    const logWarn = sinon.spy();
    configureFpdValidation({ utils, logger: { logWarn } });
    const next = sinon.stub();

    startAuctionFpdValidationHook(next, {
      ortb2Fragments: {
        global: globalOrtb2,
        bidder: { testBidder: bidderOrtb2 }
      }
    });

    expect(next.calledOnce).to.be.true;
    expect(logWarn.callCount).to.be.at.least(2);
    expect(globalOrtb2.imp).to.deep.equal({ id: 'invalid-top-level-property' });
    expect(bidderOrtb2.user.yob).to.equal('bidder-not-a-number');
  });

  it('should never mutate req.ortb2Fragments, even when validation filters data', () => {
    const logWarn = sinon.spy();
    configureFpdValidation({ utils, logger: { logWarn } });
    const req = {
      ortb2Fragments: {
        global: {
          imp: { id: 'invalid-top-level-property' },
          user: { yob: 'not-a-number' },
          device: { w: 1920, h: 1080 },
        },
        bidder: {
          bidderA: { user: { yob: 'bidder-not-a-number' }, site: { domain: 'example.com' } },
        },
      },
    };
    const snapshot = utils.deepClone(req.ortb2Fragments);

    startAuctionFpdValidationHook(sinon.stub(), req);

    // validation actually ran against the invalid data...
    expect(logWarn.called).to.be.true;
    // ...but the request fragments are left untouched
    expect(req.ortb2Fragments).to.deep.equal(snapshot);
  });

  it('should always call next passing it the original request', () => {
    configureFpdValidation({ utils, logger: { logWarn: sinon.spy() } });
    const next = sinon.stub();
    const req = { ortb2Fragments: { global: { user: { yob: 'not-a-number' } }, bidder: {} } };

    startAuctionFpdValidationHook(next, req);

    expect(next.calledOnce).to.be.true;
    expect(next.firstCall.args[0]).to.equal(req);
  });

  it('should call next passing it the original request when there is nothing to validate', () => {
    configureFpdValidation({ utils, logger: { logWarn: sinon.spy() } });
    const next = sinon.stub();
    const req = {};

    startAuctionFpdValidationHook(next, req);

    expect(next.calledOnce).to.be.true;
    expect(next.firstCall.args[0]).to.equal(req);
  });

  it('should call next passing it the original request even if validation throws', () => {
    const logWarn = sinon.spy();
    configureFpdValidation({ utils, logger: { logWarn } });
    const next = sinon.stub();
    const req = {};
    Object.defineProperty(req, 'ortb2Fragments', {
      get() { throw new Error('boom'); }
    });

    expect(() => startAuctionFpdValidationHook(next, req)).to.not.throw();
    expect(next.calledOnce).to.be.true;
    expect(next.firstCall.args[0]).to.equal(req);
  });
});

describe('capacityDiagnostics', () => {
  let entries, logger, ajax, next;

  function respondingAjax() {
    return sinon.stub().callsFake((url, callback) => callback.success('{}'));
  }

  function callBidder({ bidderCode = 'bidderA', alwaysHasCapacity, url = 'https://bid.example/auction' } = {}) {
    ajax = respondingAjax();
    next = sinon.stub().callsFake((spec, bids, bidderRequest, wrappedAjax) => {
      wrappedAjax(url, { success: sinon.stub(), error: sinon.stub() }, 'data', { method: 'POST' });
    });
    bidderCapacityHook(next, { code: bidderCode }, [], { bidderCode, alwaysHasCapacity }, ajax, sinon.stub(), {});
  }

  function setProtocol(url, nextHopProtocol) {
    entries.push({ name: url, nextHopProtocol });
  }

  beforeEach(() => {
    entries = [];
    logger = { logWarn: sinon.stub(), logInfo: sinon.stub() };
    resetCapacityDiagnostics();
    configureCapacityDiagnostics({
      logger,
      schedule: (fn) => fn(),
      performance: () => ({
        getEntriesByName: (name) => entries.filter((entry) => entry.name === name),
        getEntriesByType: () => entries.slice(),
      }),
    });
  });

  after(() => {
    resetCapacityDiagnostics();
    configureCapacityDiagnostics({
      logger: prefixLog('DEBUG:'),
      schedule: (fn) => setTimeout(fn, 0),
      performance: () => window.performance,
    });
  });

  it('passes the request and its arguments through to ajax', () => {
    const success = sinon.stub();
    ajax = respondingAjax();
    bidderCapacityHook((spec, bids, bidderRequest, wrappedAjax, ...rest) => {
      expect(rest).to.eql(['wrap', 'cbs']);
      wrappedAjax('https://bid.example/auction', { success }, 'data', { method: 'POST' });
    }, { code: 'bidderA' }, [], { bidderCode: 'bidderA' }, ajax, 'wrap', 'cbs');
    sinon.assert.calledWith(ajax, 'https://bid.example/auction', sinon.match.object, 'data', { method: 'POST' });
    sinon.assert.calledWith(success, '{}');
  });

  it('warns when a bidder with alwaysHasCapacity answers over HTTP/1.1', () => {
    setProtocol('https://bid.example/auction', 'http/1.1');
    callBidder({ alwaysHasCapacity: true });
    sinon.assert.calledOnce(logger.logWarn);
    expect(logger.logWarn.firstCall.args[0]).to.contain(`Bidder 'bidderA' sets alwaysHasCapacity, but https://bid.example answered over http/1.1`);
    sinon.assert.notCalled(logger.logInfo);
  });

  ['h2', 'h3'].forEach((protocol) => {
    it(`suggests alwaysHasCapacity when a bidder without it answers over ${protocol}`, () => {
      setProtocol('https://bid.example/auction', protocol);
      callBidder();
      sinon.assert.calledOnce(logger.logInfo);
      expect(logger.logInfo.firstCall.args[0]).to.contain(`Bidder 'bidderA': https://bid.example answered over ${protocol}, so it could set alwaysHasCapacity: true`);
      sinon.assert.notCalled(logger.logWarn);
    });
  });

  it('is silent for HTTP/2 with the flag and HTTP/1.1 without it', () => {
    setProtocol('https://h2.example/auction', 'h2');
    setProtocol('https://h1.example/auction', 'http/1.1');
    callBidder({ bidderCode: 'h2Bidder', alwaysHasCapacity: true, url: 'https://h2.example/auction' });
    callBidder({ bidderCode: 'h1Bidder', url: 'https://h1.example/auction' });
    sinon.assert.notCalled(logger.logWarn);
    sinon.assert.notCalled(logger.logInfo);
  });

  it('is silent when the protocol is empty or the entry is missing, and checks the next request', () => {
    setProtocol('https://bid.example/auction', '');
    callBidder({ alwaysHasCapacity: true });
    callBidder({ alwaysHasCapacity: true, url: 'https://bid.example/missing' });
    sinon.assert.notCalled(logger.logWarn);
    sinon.assert.notCalled(logger.logInfo);
    setProtocol('https://bid.example/auction', 'http/1.1');
    callBidder({ alwaysHasCapacity: true });
    sinon.assert.calledOnce(logger.logWarn);
  });

  it('logs once per bidder', () => {
    setProtocol('https://bid.example/auction', 'h2');
    callBidder();
    callBidder();
    callBidder({ bidderCode: 'bidderB' });
    sinon.assert.calledTwice(logger.logInfo);
    expect(logger.logInfo.secondCall.args[0]).to.contain(`Bidder 'bidderB'`);
  });

  it('checks after error responses and function callbacks too', () => {
    setProtocol('https://bid.example/auction', 'h2');
    ajax = sinon.stub().callsFake((url, callback) => callback.error('timeout'));
    bidderCapacityHook((spec, bids, bidderRequest, wrappedAjax) => {
      wrappedAjax('https://bid.example/auction', { error: sinon.stub() });
    }, { code: 'bidderA' }, [], { bidderCode: 'bidderA' }, ajax);
    ajax = sinon.stub().callsFake((url, onResponse) => onResponse('{}'));
    bidderCapacityHook((spec, bids, bidderRequest, wrappedAjax) => {
      wrappedAjax('https://bid.example/auction', sinon.stub());
    }, { code: 'bidderB' }, [], { bidderCode: 'bidderB' }, ajax);
    sinon.assert.calledTwice(logger.logInfo);
  });

  it('does not let a failing check affect the request', () => {
    configureCapacityDiagnostics({ performance: () => { throw new Error(); } });
    const success = sinon.stub();
    ajax = respondingAjax();
    expect(() => bidderCapacityHook((spec, bids, bidderRequest, wrappedAjax) => {
      wrappedAjax('https://bid.example/auction', { success });
    }, { code: 'bidderA' }, [], { bidderCode: 'bidderA' }, ajax)).to.not.throw();
    sinon.assert.calledOnce(success);
  });

  describe('Prebid Server instances', () => {
    function callPbs(s2sConfig, url) {
      ajax = respondingAjax();
      pbsCapacityHook((s2sBidRequest, bidRequests, wrappedAjax) => {
        wrappedAjax(url, { success: sinon.stub() }, 'data', {});
      }, { s2sConfig }, [], ajax, {});
    }

    it('warns about s2sConfig.alwaysHasCapacity on HTTP/1.1, naming the instance', () => {
      setProtocol('https://pbs.example/openrtb2/auction?gzip=1', 'http/1.1');
      callPbs({ name: 'pbsA', alwaysHasCapacity: true, endpoint: { p1Consent: 'https://pbs.example/openrtb2/auction' } }, 'https://pbs.example/openrtb2/auction?gzip=1');
      sinon.assert.calledOnce(logger.logWarn);
      expect(logger.logWarn.firstCall.args[0]).to.contain(`Prebid Server 'pbsA' sets s2sConfig.alwaysHasCapacity`);
    });

    it('suggests the flag once per instance, keyed by endpoint when unnamed', () => {
      setProtocol('https://pbs1.example/auction', 'h2');
      setProtocol('https://pbs2.example/auction', 'h3');
      const first = { endpoint: { p1Consent: 'https://pbs1.example/auction' } };
      const second = { endpoint: { p1Consent: 'https://pbs2.example/auction' } };
      callPbs(first, 'https://pbs1.example/auction');
      callPbs(first, 'https://pbs1.example/auction');
      callPbs(second, 'https://pbs2.example/auction');
      sinon.assert.calledTwice(logger.logInfo);
      expect(logger.logInfo.firstCall.args[0]).to.contain(`Prebid Server 'https://pbs1.example/auction'`);
      expect(logger.logInfo.firstCall.args[0]).to.contain('s2sConfig.alwaysHasCapacity: true');
      expect(logger.logInfo.secondCall.args[0]).to.contain(`Prebid Server 'https://pbs2.example/auction'`);
    });

    it('is silent when the instance sets the flag and answers over HTTP/2', () => {
      setProtocol('https://pbs.example/auction', 'h2');
      callPbs({ name: 'pbsA', alwaysHasCapacity: true, endpoint: { p1Consent: 'https://pbs.example/auction' } }, 'https://pbs.example/auction');
      sinon.assert.notCalled(logger.logWarn);
      sinon.assert.notCalled(logger.logInfo);
    });
  });
});

describe('bidderBidInterceptor', () => {
  let next, interceptBids, onCompletion, interceptResult, done, addBid, wrapCallback, wrapped, bidderBidInterceptor;

  function interceptorArgs({ spec = {}, bids = [], bidRequest = {}, ajax = {}, cbs = {} } = {}) {
    return [next, interceptBids, spec, bids, bidRequest, ajax, wrapCallback, Object.assign({ onCompletion }, cbs)];
  }

  beforeEach(() => {
    bidderBidInterceptor = makeBidderBidInterceptor({ utils });
    next = sinon.spy();
    wrapped = false;
    wrapCallback = sinon.stub().callsFake(cb => {
      if (cb == null) return cb;
      return function () {
        wrapped = true;
        try {
          return cb.apply(this, arguments);
        } finally {
          wrapped = false;
        }
      };
    });
    interceptBids = sinon.stub().callsFake((opts) => {
      done = opts.done;
      addBid = opts.addBid;
      return interceptResult;
    });
    onCompletion = sinon.spy();
    interceptResult = { bids: [], bidRequest: {} };
  });

  it('should pass to interceptBid an addBid that triggers onBid', () => {
    const onBid = sinon.stub().callsFake(() => {
      expect(wrapped).to.be.true;
    });
    bidderBidInterceptor(...interceptorArgs({ cbs: { onBid } }));
    const bid = {
      bidder: 'bidder'
    };
    addBid(bid);
    expect(onBid.calledWith(sinon.match.same(bid))).to.be.true;
  });

  describe('with no remaining bids', () => {
    it('should pass a done callback that triggers onCompletion', () => {
      bidderBidInterceptor(...interceptorArgs());
      expect(onCompletion.calledOnce).to.be.false;
      interceptBids.args[0][0].done();
      expect(onCompletion.calledOnce).to.be.true;
    });

    it('should call onResponse', () => {
      const onResponse = sinon.stub();
      bidderBidInterceptor(...interceptorArgs({ cbs: { onResponse } }));
      sinon.assert.called(onResponse);
    });

    it('should not call next()', () => {
      bidderBidInterceptor(...interceptorArgs());
      expect(next.called).to.be.false;
    });
  });

  describe('with remaining bids', () => {
    const REMAINING_BIDS = [{ id: 1 }, { id: 2 }];
    beforeEach(() => {
      interceptResult = { bids: REMAINING_BIDS, bidRequest: { bids: REMAINING_BIDS } };
    });

    it('should call next', () => {
      const callbacks = {
        onResponse: {},
        onRequest: {},
        onBid: {}
      };
      const args = interceptorArgs({ cbs: callbacks });
      const expectedNextArgs = [
        args[2],
        interceptResult.bids,
        interceptResult.bidRequest,
        ...args.slice(5, args.length - 1),
      ].map(sinon.match.same)
        .concat([sinon.match({
          onResponse: sinon.match.same(callbacks.onResponse),
          onRequest: sinon.match.same(callbacks.onRequest),
          onBid: sinon.match.same(callbacks.onBid)
        })]);
      bidderBidInterceptor(...args);
      expect(next.calledOnceWith(...expectedNextArgs)).to.be.true;
    });

    it('should trigger onCompletion once both interceptBids.done and next.cbs.onCompletion are called ', () => {
      bidderBidInterceptor(...interceptorArgs());
      expect(onCompletion.calledOnce).to.be.false;
      next.args[0][next.args[0].length - 1].onCompletion();
      expect(onCompletion.calledOnce).to.be.false;
      done();
      expect(onCompletion.calledOnce).to.be.true;
    });
  });
});

describe('pbsBidInterceptor', () => {
  const EMPTY_INT_RES = { bids: [], bidRequest: { bids: [] } };
  let next, interceptBids, s2sBidRequest, bidRequests, ajax, onResponse, onError, onBid, interceptResults,
    addBids, dones, reqIdx;

  beforeEach(() => {
    reqIdx = 0;
    [addBids, dones] = [[], []];
    next = sinon.spy();
    ajax = sinon.spy();
    onResponse = sinon.spy();
    onError = sinon.spy();
    onBid = sinon.spy();
    interceptBids = sinon.stub().callsFake((opts) => {
      addBids.push(opts.addBid);
      dones.push(opts.done);
      return interceptResults[reqIdx++];
    });
    s2sBidRequest = {};
    bidRequests = [{ bids: [] }, { bids: [] }];
    interceptResults = [EMPTY_INT_RES, EMPTY_INT_RES];
  });

  const pbsBidInterceptor = makePbsInterceptor({ createBid, utils });
  function callInterceptor() {
    return pbsBidInterceptor(next, interceptBids, s2sBidRequest, bidRequests, ajax, { onResponse, onError, onBid });
  }

  it('passes addBids that trigger onBid', () => {
    callInterceptor();
    bidRequests.forEach((_, i) => {
      const bid = { adUnitCode: i, prop: i };
      const bidRequest = { req: i };
      addBids[i](bid, bidRequest);
      expect(onBid.calledWith({ adUnit: i, bid: sinon.match(bid) }));
    });
  });

  describe('on no match', () => {
    it('should not call next', () => {
      callInterceptor();
      expect(next.called).to.be.false;
    });

    it('should pass done callbacks that trigger a dummy onResponse once they all run', () => {
      callInterceptor();
      expect(onResponse.called).to.be.false;
      bidRequests.forEach((_, i) => {
        dones[i]();
        expect(onResponse.called).to.equal(i === bidRequests.length - 1);
      });
      expect(onResponse.calledWith(true, [])).to.be.true;
    });
  });

  describe('on match', () => {
    let matchingBids;
    beforeEach(() => {
      matchingBids = [
        [{ bidId: 1, matching: true }, { bidId: 2, matching: true }],
        [],
        [{ bidId: 3, matching: true }]
      ];
      interceptResults = matchingBids.map((bids) => ({ bids, bidRequest: { bids } }));
      s2sBidRequest = {
        ad_units: [
          { bids: [{ bid_id: 1, matching: true }, { bid_id: 3, matching: true }, { bid_id: 100 }, { bid_id: 101 }] },
          { bids: [{ bid_id: 2, matching: true }, { bid_id: 110 }, { bid_id: 111 }] },
          { bids: [{ bid_id: 120 }] }
        ]
      };
      bidRequests = matchingBids.map((mBids, i) => [
        { bidId: 100 + (i * 10) },
        { bidId: 101 + (i * 10) },
        ...mBids
      ]);
    });

    it('should call next', () => {
      callInterceptor();
      expect(next.calledOnceWith(
        sinon.match.any,
        sinon.match.any,
        ajax,
        sinon.match({
          onError,
          onBid
        })
      )).to.be.true;
    });

    it('should filter out intercepted bids from s2sBidRequest', () => {
      callInterceptor();
      const interceptedS2SReq = next.args[0][0];
      const allMatching = interceptedS2SReq.ad_units.every((u) => u.bids.length > 0 && u.bids.every((b) => b.matching));
      expect(allMatching).to.be.true;
    });

    it('should pass bidRequests as returned by interceptBids', () => {
      callInterceptor();
      const passedBidReqs = next.args[0][1];
      interceptResults
        .filter((r) => r.bids.length > 0)
        .forEach(({ bidRequest }, i) => {
          expect(passedBidReqs[i]).to.equal(bidRequest);
        });
    });

    it('should pass an onResponse that triggers original onResponse only once all intercept dones are called', () => {
      callInterceptor();
      const interceptedOnResponse = next.args[0][next.args[0].length - 1].onResponse;
      expect(onResponse.called).to.be.false;
      const responseArgs = ['dummy', 'args'];
      interceptedOnResponse(...responseArgs);
      expect(onResponse.called).to.be.false;
      dones.forEach((f, i) => {
        f();
        expect(onResponse.called).to.equal(i === dones.length - 1);
      });
      expect(onResponse.calledOnceWith(...responseArgs)).to.be.true;
    });
  });
});

describe('bid overrides', function () {
  let sandbox;
  const logger = prefixLog('TEST');

  beforeEach(function () {
    sandbox = sinon.createSandbox();
  });

  afterEach(function () {
    window.sessionStorage.clear();
    config.resetConfig();
    sandbox.restore();
  });

  describe('initialization', function () {
    beforeEach(function () {
      sandbox.stub(config, 'setConfig');
    });

    afterEach(function () {
      disableDebugging({ hook, logger });
    });

    it('should happen when enabled with setConfig', function () {
      getConfig({
        enabled: true
      }, { config, hook, logger, utils });

      expect(addBidResponse.getHooks().some(hook => hook.hook === addBidResponseBound)).to.equal(true);
      expect(addBidderRequests.getHooks().some(hook => hook.hook === addBidderRequestsBound)).to.equal(true);
    });
    it('should happen when configuration found in sessionStorage', function () {
      sessionLoader({
        storage: { getItem: () => ('{"enabled": true}') },
        config,
        hook,
        logger
      });
      expect(addBidResponse.getHooks().some(hook => hook.hook === addBidResponseBound)).to.equal(true);
      expect(addBidderRequests.getHooks().some(hook => hook.hook === addBidderRequestsBound)).to.equal(true);
    });

    it('should not throw if sessionStorage is inaccessible', function () {
      expect(() => {
        sessionLoader({
          getItem() {
            throw new Error('test');
          }
        });
      }).not.to.throw();
    });
  });

  describe('bidResponse hook', function () {
    let mockBids;
    let bids;

    beforeEach(function () {
      const baseBid = {
        'bidderCode': 'rubicon',
        'width': 970,
        'height': 250,
        'mediaType': 'banner',
        'source': 'client',
        'currency': 'USD',
        'cpm': 0.5,
        'ttl': 300,
        'netRevenue': false,
        'adUnitCode': '/19968336/header-bid-tag-0'
      };
      mockBids = [];
      mockBids.push(baseBid);
      mockBids.push(Object.assign({}, baseBid, {
        bidderCode: 'appnexus'
      }));

      bids = [];
    });

    function run(overrides) {
      mockBids.forEach(bid => {
        const next = (adUnitCode, bid) => {
          bids.push(bid);
        };
        addBidResponseHook.bind({ overrides, logger })(next, bid.adUnitCode, bid);
      });
    }

    it('should allow us to exclude bidders', function () {
      run({
        enabled: true,
        bidders: ['appnexus']
      });

      expect(bids.length).to.equal(1);
      expect(bids[0].bidderCode).to.equal('appnexus');
    });

    it('should allow us to override all bids', function () {
      run({
        enabled: true,
        bids: [{
          cpm: 2
        }]
      });

      expect(bids.length).to.equal(2);
      sinon.assert.match(bids[0], {
        cpm: 2,
        isDebug: true,
      });
      sinon.assert.match(bids[1], {
        cpm: 2,
        isDebug: true,
      });
    });

    it('should allow us to override bids by bidder', function () {
      run({
        enabled: true,
        bids: [{
          bidder: 'rubicon',
          cpm: 2
        }]
      });

      expect(bids.length).to.equal(2);
      sinon.assert.match(bids[0], {
        cpm: 2,
        isDebug: true
      });
      sinon.assert.match(bids[1], {
        cpm: 0.5,
        isDebug: sinon.match.falsy
      });
    });

    it('should allow us to override bids by adUnitCode', function () {
      mockBids[1].adUnitCode = 'test';

      run({
        enabled: true,
        bids: [{
          adUnitCode: 'test',
          cpm: 2
        }]
      });

      expect(bids.length).to.equal(2);
      sinon.assert.match(bids[0], {
        cpm: 0.5,
        isDebug: sinon.match.falsy,
      });
      sinon.assert.match(bids[1], {
        cpm: 2,
        isDebug: true,
      });
    });
  });

  describe('bidRequests hook', function () {
    let mockBidRequests;
    let bidderRequests;

    beforeEach(function () {
      const baseBidderRequest = {
        'bidderCode': 'rubicon',
        'bids': [{
          'width': 970,
          'height': 250,
          'mediaType': 'banner',
          'source': 'client',
          'currency': 'USD',
          'cpm': 0.5,
          'ttl': 300,
          'netRevenue': false,
          'adUnitCode': '/19968336/header-bid-tag-0'
        }]
      };
      mockBidRequests = [];
      mockBidRequests.push(baseBidderRequest);
      mockBidRequests.push(Object.assign({}, baseBidderRequest, {
        bidderCode: 'appnexus'
      }));

      bidderRequests = [];
    });

    function run(overrides) {
      const next = (b) => {
        bidderRequests = b;
      };
      addBidderRequestsHook.bind({ overrides, logger })(next, mockBidRequests);
    }

    it('should allow us to exclude bidders', function () {
      run({
        enabled: true,
        bidders: ['appnexus']
      });

      expect(bidderRequests.length).to.equal(1);
      expect(bidderRequests[0].bidderCode).to.equal('appnexus');
    });
  });
});
