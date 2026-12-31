import {
  getCurrencyRates
} from 'test/fixtures/fixtures.js';

import { getGlobal } from 'src/prebidGlobal.js';

import {
  setConfig,
  addBidResponseHook,
  currencySupportEnabled,
  currencyRates,
  responseReady
  , requestBidsHook
} from 'modules/currency.js';
import { createBid } from '../../../src/bidfactory.js';
import * as utils from 'src/utils.js';
import { EVENTS, REJECTION_REASON } from '../../../src/constants.js';
import { server } from '../../mocks/xhr.js';
import * as events from 'src/events.js';
import { enrichFPD } from '../../../src/fpd/enrichment.js';
import { responsesReady } from 'src/auction.js';
import { config } from 'src/config.js';
import { requestBidsHook as floorsHook, handleSetFloorsConfig } from 'modules/priceFloors.js';
import { registerActivityControl } from '../../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from '../../../src/activities/activities.js';

var expect = require('chai').expect;

describe('currency', function () {
  let fakeCurrencyFileServer;
  let sandbox;
  let clock;

  function makeBid(bidProps) {
    return Object.assign(createBid(), bidProps);
  }

  beforeEach(function () {
    fakeCurrencyFileServer = server;
  });

  afterEach(function () {
    setConfig({});
  });

  describe('setConfig', function () {
    beforeEach(function() {
      sandbox = sinon.createSandbox();
      clock = sinon.useFakeTimers(1046952000000); // 2003-03-06T12:00:00Z
    });

    afterEach(function () {
      sandbox.restore();
      clock.restore();
    });

    it('results in currencySupportEnabled = false when currency not configured', function () {
      setConfig({});
      expect(currencySupportEnabled).to.equal(false);
      expect(getGlobal().convertCurrency).to.be.undefined;
    });
    it('adds conversion function onto pbjs global var once initiated', function () {
      setConfig({ 'adServerCurrency': 'JPY' });
      expect(getGlobal().convertCurrency).to.be.a('function');
    });
    it('results in currencySupportEnabled = true and currencyRates being loaded when configured', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'JPY' });
      fakeCurrencyFileServer.respond();
      expect(currencyRates.dataAsOf).to.equal('2017-04-25');
      expect(currencySupportEnabled).to.equal(true);
    });

    describe('when rates are configured while the rates file is still loading', () => {
      const rates = { USD: { JPY: 100 } };

      it('does not refetch the file after the superseded request fails', () => {
        fakeCurrencyFileServer.respondWith('not json');
        setConfig({ adServerCurrency: 'JPY' });
        setConfig({ adServerCurrency: 'JPY', rates });
        fakeCurrencyFileServer.respond();

        const requestCount = fakeCurrencyFileServer.requests.length;
        events.emit(EVENTS.AUCTION_INIT, {});
        expect(fakeCurrencyFileServer.requests.length).to.equal(requestCount);
        expect(currencyRates.conversions).to.eql(rates);
      });

      it('keeps the configured rates when the superseded request succeeds', () => {
        fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
        setConfig({ adServerCurrency: 'JPY' });
        setConfig({ adServerCurrency: 'JPY', rates });
        fakeCurrencyFileServer.respond();
        expect(currencyRates.conversions).to.eql(rates);
      });
    });

    it('does not lose loaded rates when reconfigured', () => {
      const config = {
        adServerCurrency: 'USD',
        defaultRates: {
          'USD': { 'JPY': 1 }
        }
      };
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig(config);
      fakeCurrencyFileServer.respond();
      setConfig(config);
      expect(currencyRates.conversions).to.eql(getCurrencyRates().conversions);
    });

    it('uses latest defaultRates when no other rates are available', () => {
      setConfig({
        defaultRates: {
          'USD': { 'JPY': 1 }
        }
      });
      setConfig({
        defaultRates: {
          'USD': { 'JPY': 2 }
        }
      });
      expect(currencyRates.conversions).to.eql({
        'USD': { 'JPY': 2 }
      });
    });

    [false, true].forEach(deny => {
      it(`should request the rates file without credentials, and ${deny ? 'without' : 'with the page\'s'} referrer when transmitPageDetail is ${deny ? 'denied' : 'allowed'}`, () => {
        const unregister = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
          if (deny && component === 'prebid.currency') return { allow: false };
        });
        try {
          setConfig({ 'adServerCurrency': 'JPY' });
          const { credentials, referrerPolicy } = server.requests[0].fetch.request;
          expect(credentials).to.equal('same-origin');
          expect(referrerPolicy).to.equal(deny ? 'no-referrer' : '');
        } finally {
          unregister();
        }
      });
    });

    it('currency file is called even when default rates are specified', function() {
      // RESET to request currency file (specifically url value for this test)
      setConfig({ 'adServerCurrency': undefined });

      // DO NOT SET DEFAULT RATES, currency file should be requested
      setConfig({
        'adServerCurrency': 'JPY'
      });
      fakeCurrencyFileServer.respond();
      expect(fakeCurrencyFileServer.requests.length).to.equal(1);
      expect(fakeCurrencyFileServer.requests[0].url).to.equal('https://cdn.jsdelivr.net/gh/prebid/currency-file@1/latest.json?date=20030306');

      // RESET to request currency file (specifically url value for this test)
      setConfig({ 'adServerCurrency': undefined });

      // SET DEFAULT RATES, currency file should STILL be requested
      setConfig({
        'adServerCurrency': 'JPY',
        'defaultRates': {
          'GBP': { 'CNY': 66, 'JPY': 132, 'USD': 264 },
          'USD': { 'CNY': 60, 'GBP': 120, 'JPY': 240 }
        }
      });
      fakeCurrencyFileServer.respond();
      expect(fakeCurrencyFileServer.requests.length).to.equal(2);
      expect(fakeCurrencyFileServer.requests[1].url).to.equal('https://cdn.jsdelivr.net/gh/prebid/currency-file@1/latest.json?date=20030306');
    });

    it('forgets defaultRates when reset', () => {
      fakeCurrencyFileServer.respondWith([500, {}, 'error']);
      setConfig({ adServerCurrency: 'JPY', defaultRates: { USD: { JPY: 100 } } });
      fakeCurrencyFileServer.respond();

      setConfig({});

      const logWarn = sandbox.spy(utils, 'logWarn');
      const logError = sandbox.spy(utils, 'logError');
      setConfig({ adServerCurrency: 'JPY' });
      fakeCurrencyFileServer.respond();
      sinon.assert.neverCalledWithMatch(logWarn, 'falling back to currency.defaultRates');
      sinon.assert.called(logError);
    });

    it('date macro token $$TODAY$$ is replaced by current date (formatted as yyyymmdd)', function () {
      // RESET to request currency file (specifically url value for this test)
      setConfig({ 'adServerCurrency': undefined });

      // date macro should replace $$TODAY$$ with date when DEFAULT_CURRENCY_RATE_URL is used
      setConfig({ 'adServerCurrency': 'JPY' });
      fakeCurrencyFileServer.respond();
      expect(fakeCurrencyFileServer.requests[0].url).to.equal('https://cdn.jsdelivr.net/gh/prebid/currency-file@1/latest.json?date=20030306');

      // RESET to request currency file (specifically url value for this test)
      setConfig({ 'adServerCurrency': undefined });

      // date macro should not modify 'conversionRateFile' if TOKEN is not found
      setConfig({
        'adServerCurrency': 'JPY',
        'conversionRateFile': 'http://test.net/currency.json?date=foobar'
      });
      fakeCurrencyFileServer.respond();
      expect(fakeCurrencyFileServer.requests[1].url).to.equal('http://test.net/currency.json?date=foobar');

      // RESET to request currency file (specifically url value for this test)
      setConfig({ 'adServerCurrency': undefined });

      // date macro should replace $$TODAY$$ with date for 'conversionRateFile' is configured
      setConfig({
        'adServerCurrency': 'JPY',
        'conversionRateFile': 'http://test.net/currency.json?date=$$TODAY$$'
      });
      fakeCurrencyFileServer.respond();
      expect(fakeCurrencyFileServer.requests[2].url).to.equal('http://test.net/currency.json?date=20030306');

      // RESET to request currency file (specifically url value for this test)
      setConfig({ 'adServerCurrency': undefined });

      // MULTIPLE TOKENS used in a url is not supported. Only the TOKEN at left-most position is REPLACED
      setConfig({
        'adServerCurrency': 'JPY',
        'conversionRateFile': 'http://test.net/$$TODAY$$/currency.json?date=$$TODAY$$'
      });
      fakeCurrencyFileServer.respond();
      expect(fakeCurrencyFileServer.requests[3].url).to.equal('http://test.net/20030306/currency.json?date=$$TODAY$$');
    });
  });

  describe('global currency function', function () {
    it('still returns conversion if default rates present with fetch not returned yet', function () {
      setConfig({
        'adServerCurrency': 'USD',
        'defaultRates': {
          'USD': { EUR: 2, JPY: 100 }
        }
      });
      // first conversion should use default rates
      expect(getGlobal().convertCurrency(1.0, 'USD', 'EUR')).to.equal(2);
      expect(getGlobal().convertCurrency(1.0, 'USD', 'JPY')).to.equal(100);
      fakeCurrencyFileServer.respond();
    });
    it('uses fetch rates if returned', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify({
        'dataAsOf': '2017-04-25',
        'conversions': {
          'USD': { EUR: 4, JPY: 200 }
        }
      }));
      setConfig({
        'adServerCurrency': 'USD',
        'defaultRates': {
          'USD': { EUR: 2, JPY: 100 }
        }
      });
      // now respond and should use updates rates
      fakeCurrencyFileServer.respond();
      expect(getGlobal().convertCurrency(1.0, 'USD', 'EUR')).to.equal(4);
      expect(getGlobal().convertCurrency(1.0, 'USD', 'JPY')).to.equal(200);
    });
    it('uses default rates until currency file is loaded', function () {
      setConfig({
        adServerCurrency: 'USD',
        defaultRates: {
          USD: {
            JPY: 100
          }
        }
      });

      // Race condition where a bid is converted before the file has been loaded
      expect(getGlobal().convertCurrency(1.0, 'USD', 'JPY')).to.equal(100);

      fakeCurrencyFileServer.respondWith(JSON.stringify({
        'dataAsOf': '2017-04-25',
        'conversions': {
          'USD': { JPY: 200 }
        }
      }));
      fakeCurrencyFileServer.respond();
      expect(getGlobal().convertCurrency(1.0, 'USD', 'JPY')).to.equal(200);
    });
  });
  describe('bidder override', function () {
    it('allows setConfig to set bidder currency', function () {
      setConfig({});

      var bid = { cpm: 1, bidder: 'rubicon' };
      var innerBid;

      setConfig({
        adServerCurrency: 'GBP',
        bidderCurrencyDefault: {
          rubicon: 'GBP'
        }
      });

      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);

      expect(innerBid.currency).to.equal('GBP');
      expect(typeof innerBid.getCpmInNewCurrency).to.equal('function');
      expect(innerBid.getCpmInNewCurrency('GBP')).to.equal('1.000');
    });

    it('uses adapter currency over currency override if specified', function () {
      setConfig({});

      var bid = { cpm: 1, currency: 'JPY', bidder: 'rubicon' };
      var innerBid;

      setConfig({
        adServerCurrency: 'JPY',
        bidderCurrencyDefault: {
          rubicon: 'GBP'
        }
      });

      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);

      expect(innerBid.currency).to.equal('JPY');
      expect(typeof innerBid.getCpmInNewCurrency).to.equal('function');
      expect(innerBid.getCpmInNewCurrency('JPY')).to.equal('1.000');
    });

    it('uses rates specified in json when provided', function () {
      setConfig({
        adServerCurrency: 'USD',
        rates: {
          USD: {
            JPY: 100
          }
        }
      });

      var bid = { cpm: 100, currency: 'JPY', bidder: 'rubicon' };
      var innerBid;

      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);

      expect(innerBid.cpm).to.equal(1);
      expect(typeof innerBid.getCpmInNewCurrency).to.equal('function');
      expect(innerBid.getCpmInNewCurrency('JPY')).to.equal('100.000');
    });

    it('does not block auctions if rates do not need to be fetched', () => {
      sandbox.stub(responseReady, 'resolve');
      setConfig({
        adServerCurrency: 'USD',
        rates: {
          USD: {
            JPY: 100
          }
        }
      });
      sinon.assert.called(responseReady.resolve);
    });

    it('uses rates specified in json when provided and consider boosted bid', function () {
      setConfig({
        adServerCurrency: 'USD',
        rates: {
          USD: {
            JPY: 100
          }
        }
      });

      var bid = { cpm: 100, currency: 'JPY', bidder: 'rubicon' };
      var innerBid;

      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);

      expect(innerBid.cpm).to.equal(1);
      expect(typeof innerBid.getCpmInNewCurrency).to.equal('function');
      expect(innerBid.getCpmInNewCurrency('JPY')).to.equal('100.000');

      // Boosting the bid now
      innerBid.cpm *= 10;
      expect(innerBid.cpm).to.equal(10.0000);
      expect(typeof innerBid.getCpmInNewCurrency).to.equal('function');
      expect(innerBid.getCpmInNewCurrency('JPY')).to.equal('1000.000');
    });

    describe('when rates fail to load', () => {
      let bid, addBidResponse, reject;
      beforeEach(() => {
        bid = makeBid({ cpm: 100, currency: 'JPY', bidder: 'rubicoin' });
        addBidResponse = sinon.spy();
        reject = sinon.spy();
      });
      it('uses default rates if specified', function () {
        setConfig({
          adServerCurrency: 'USD',
          defaultRates: {
            USD: {
              JPY: 100
            }
          }
        });

        // default response is 404
        addBidResponseHook(addBidResponse, 'au', bid);
        fakeCurrencyFileServer.respond();
        sinon.assert.calledWith(addBidResponse, 'au', sinon.match(innerBid => {
          expect(innerBid.cpm).to.equal(1);
          expect(typeof innerBid.getCpmInNewCurrency).to.equal('function');
          expect(innerBid.getCpmInNewCurrency('JPY')).to.equal('100.000');
          return true;
        }));
      });

      [
        null, {}, { conversions: [] }, { conversions: {} }, { conversions: { USD: null } },
        { conversions: { USD: {} } }, { conversions: { USD: { JPY: 0 } } }, { conversions: { USD: { JPY: 'bad' } } }
      ].forEach(body => {
        it(`keeps defaults and retries when the rates file contains ${JSON.stringify(body)}`, () => {
          setConfig({ adServerCurrency: 'USD', defaultRates: { USD: { JPY: 100 } } });
          addBidResponseHook(addBidResponse, 'au', bid, reject);
          server.requests[0].respond(200, {}, JSON.stringify(body));

          sinon.assert.notCalled(reject);
          sinon.assert.calledOnce(addBidResponse);
          expect(bid).to.include({ cpm: 1, currency: 'USD' });
          events.emit(EVENTS.AUCTION_INIT, {});
          expect(server.requests).to.have.lengthOf(2);
          server.requests[1].respond(200, {}, JSON.stringify(getCurrencyRates()));
          expect(currencyRates.dataAsOf).to.equal('2017-04-25');
        });
      });

      it('continues to accept a rates file with numeric strings', () => {
        setConfig({ adServerCurrency: 'USD' });
        addBidResponseHook(addBidResponse, 'au', bid, reject);
        server.requests[0].respond(200, {}, JSON.stringify({ conversions: { USD: { JPY: '100' } } }));
        sinon.assert.calledOnce(addBidResponse);
        expect(bid).to.include({ cpm: 1, currency: 'USD' });
      });

      it('rejects bids if no default rates are specified', () => {
        setConfig({
          adServerCurrency: 'USD',
        });
        addBidResponseHook(addBidResponse, 'au', bid, reject);
        fakeCurrencyFileServer.respond();
        sinon.assert.notCalled(addBidResponse);
        sinon.assert.calledWith(reject, REJECTION_REASON.CANNOT_CONVERT_CURRENCY);
      });

      it('attempts to load rates again on the next auction', () => {
        setConfig({
          adServerCurrency: 'USD',
        });
        fakeCurrencyFileServer.respond();
        fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
        events.emit(EVENTS.AUCTION_INIT, {});
        addBidResponseHook(addBidResponse, 'au', bid, reject);
        fakeCurrencyFileServer.respond();
        sinon.assert.calledWith(addBidResponse, 'au', bid, reject);
      });
    });
  });

  describe('currency.addBidResponseDecorator bidResponseQueue', function () {
    it('not run until currency rates file is loaded', function (done) {
      setConfig({});

      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));

      const bid = { 'cpm': 1, 'currency': 'USD' };

      setConfig({ 'adServerCurrency': 'JPY' });

      let responseAdded = false;
      let isReady = false;
      responseReady.promise.then(() => { isReady = true; });

      addBidResponseHook(Object.assign(function() {
        responseAdded = true;
      }), 'elementId', bid);

      setTimeout(() => {
        expect(responseAdded).to.equal(false);
        expect(isReady).to.equal(false);
        fakeCurrencyFileServer.respond();

        setTimeout(() => {
          expect(responseAdded).to.equal(true);
          expect(isReady).to.equal(true);
          done();
        });
      });
    });
  });

  describe('currency.addBidResponseDecorator', function () {
    let reject;
    beforeEach(() => {
      reject = sinon.stub().returns({ status: 'rejected' });
    });

    it('should leave bid at 1 when currency support is not enabled and fromCurrency is USD', function () {
      setConfig({});
      var bid = makeBid({ 'cpm': 1, 'currency': 'USD' });
      var innerBid;
      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);
      expect(innerBid.cpm).to.equal(1);
    });

    it('should reject bid when currency support is not enabled and fromCurrency is not USD', function () {
      setConfig({});

      var bid = makeBid({ 'cpm': 1, 'currency': 'GBP' });
      let bidAdded = false;
      addBidResponseHook(function(adCodeId, bid) {
        bidAdded = true;
      }, 'elementId', bid, reject);
      expect(bidAdded).to.be.false;
      expect(reject.calledOnce).to.be.true;
    });

    it('should not buffer bid when currency is already in desired currency', function () {
      setConfig({
        'adServerCurrency': 'USD'
      });
      var bid = makeBid({ 'cpm': 1, 'currency': 'USD' });
      var innerBid;
      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);
      expect(bid).to.equal(innerBid);
    });

    it('should reject bid when fromCurrency is not supported in file', function () {
      // RESET to request currency file
      setConfig({ 'adServerCurrency': undefined });

      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'JPY' });
      fakeCurrencyFileServer.respond();
      var bid = makeBid({ 'cpm': 1, 'currency': 'ABC' });
      let bidAdded = false;
      addBidResponseHook(function(adCodeId, bid) {
        bidAdded = true;
      }, 'elementId', bid, reject);
      expect(bidAdded).to.be.false;
      expect(reject.calledOnce).to.be.true;
    });

    it('releases queued bids and readiness as soon as explicit rates replace a pending request', async function () {
      fakeCurrencyFileServer.respondWith('not json');
      setConfig({ adServerCurrency: 'EUR', defaultRates: { USD: { JPY: 90 } } });
      expect(getGlobal().convertCurrency(1, 'USD', 'JPY')).to.equal(90);
      const addBidResponse = sinon.spy();
      const ready = sinon.spy();
      responseReady.promise.then(ready);
      addBidResponseHook(addBidResponse, 'elementId', makeBid({ 'cpm': 1, 'currency': 'USD' }), reject);
      setConfig({ 'adServerCurrency': 'JPY', rates: { USD: { JPY: 100 } } });

      await Promise.resolve();
      sinon.assert.calledOnce(ready);
      sinon.assert.notCalled(reject);
      sinon.assert.calledOnce(addBidResponse);
      expect(addBidResponse.args[0][1].cpm).to.equal(100);
      expect(addBidResponse.args[0][1].currency).to.equal('JPY');
      fakeCurrencyFileServer.respond();
      sinon.assert.calledOnce(addBidResponse);
    });

    it('settles pending responses on reset without passing old bids to the next configuration', async function () {
      setConfig({ adServerCurrency: 'JPY' });
      const addBidResponse = sinon.spy();
      addBidResponseHook(addBidResponse, 'elementId', makeBid({ cpm: 1, currency: 'USD' }), reject);
      const ready = responsesReady(Promise.resolve());
      setConfig({});
      sinon.assert.calledOnceWithExactly(reject, REJECTION_REASON.CANNOT_CONVERT_CURRENCY);
      setConfig({ adServerCurrency: 'EUR' });
      await ready;
      server.requests[0].respond(200, {}, JSON.stringify(getCurrencyRates()));
      server.requests[1].respond(200, {}, JSON.stringify(getCurrencyRates()));
      sinon.assert.notCalled(addBidResponse);
      sinon.assert.calledOnce(reject);
    });

    [1, '1'].forEach(rate => {
      it(`sets the target currency without rounding for a ${typeof rate} rate at parity`, function () {
        setConfig({ adServerCurrency: 'EUR' });
        const addBidResponse = sinon.spy();
        const submit = () => addBidResponseHook(addBidResponse, 'elementId', makeBid({
          cpm: 1.13999, currency: 'USD', meta: { deal: { cpm: 2.34567 } }
        }), reject);
        submit();
        server.requests[0].respond(200, {}, JSON.stringify({ conversions: { USD: { EUR: rate } } }));
        submit(); // Use the cached rate.
        sinon.assert.calledTwice(addBidResponse);
        addBidResponse.args.forEach(([, bid]) => {
          expect(bid).to.include({ cpm: 1.13999, currency: 'EUR' });
          expect(bid.meta.deal.cpm).to.equal(2.34567);
        });
      });
    });

    it('should not let a request from before a reset reject bids waiting on a newer request', function () {
      setConfig({ 'adServerCurrency': 'JPY' });
      setConfig({});
      setConfig({ 'adServerCurrency': 'JPY' });
      const addBidResponse = sinon.spy();
      addBidResponseHook(addBidResponse, 'elementId', makeBid({ 'cpm': 1, 'currency': 'USD' }), reject);

      fakeCurrencyFileServer.requests[0].respond(200, {}, 'not json');
      sinon.assert.notCalled(reject);
      sinon.assert.notCalled(addBidResponse);

      fakeCurrencyFileServer.requests[1].respond(200, {}, JSON.stringify(getCurrencyRates()));
      sinon.assert.calledOnce(addBidResponse);
    });

    it('should process queued bids when the rates response is not valid JSON', function () {
      fakeCurrencyFileServer.respondWith('not json');
      setConfig({ 'adServerCurrency': 'JPY' });
      const bid = makeBid({ 'cpm': 1, 'currency': 'USD' });
      const addBidResponse = sinon.spy();
      addBidResponseHook(addBidResponse, 'elementId', bid, reject);
      expect(reject.called).to.be.false;

      fakeCurrencyFileServer.respond();
      sinon.assert.notCalled(addBidResponse);
      sinon.assert.calledWith(reject, REJECTION_REASON.CANNOT_CONVERT_CURRENCY);
    });

    it('should reject bid when adServerCurrency is not supported in file', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'ABC' });
      fakeCurrencyFileServer.respond();
      var bid = makeBid({ 'cpm': 1, 'currency': 'GBP' });
      let bidAdded = false;
      addBidResponseHook(function(adCodeId, bid) {
        bidAdded = true;
      }, 'elementId', bid, reject);
      expect(bidAdded).to.be.false;
      expect(reject.calledOnce).to.be.true;
    });

    it('should reject bid when rates have not loaded when the auction times out', () => {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'JPY' });
      const bid = makeBid({ cpm: 1, currency: 'USD', auctionId: 'aid' });
      const noConversionBid = makeBid({ cpm: 1, currency: 'JPY', auctionId: 'aid' });
      const reject = sinon.spy();
      const addBidResponse = sinon.spy();
      addBidResponseHook(addBidResponse, 'au', bid, reject);
      addBidResponseHook(addBidResponse, 'au', noConversionBid, reject);
      events.emit(EVENTS.AUCTION_TIMEOUT, { auctionId: 'aid' });
      fakeCurrencyFileServer.respond();
      sinon.assert.calledOnce(addBidResponse);
      sinon.assert.calledWith(addBidResponse, 'au', noConversionBid, reject);
      sinon.assert.calledOnce(reject);
      sinon.assert.calledWith(reject, REJECTION_REASON.CANNOT_CONVERT_CURRENCY);
    });

    it('should return 1 when currency support is enabled and same currency code is requested as is set to adServerCurrency', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'JPY' });
      fakeCurrencyFileServer.respond();
      var bid = makeBid({ 'cpm': 1, 'currency': 'JPY' });
      var innerBid;
      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);
      expect(innerBid.cpm).to.equal(1);
      expect(innerBid.currency).to.equal('JPY');
    });

    it('should return direct conversion rate when fromCurrency is one of the configured bases', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'GBP' });
      fakeCurrencyFileServer.respond();
      var bid = makeBid({ 'cpm': 1, 'currency': 'USD' });
      var innerBid;
      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);
      expect(innerBid.cpm).to.equal(0.7798);
      expect(innerBid.currency).to.equal('GBP');
    });

    it('should return reciprocal conversion rate when adServerCurrency is one of the configured bases, but fromCurrency is not', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'GBP' });
      fakeCurrencyFileServer.respond();
      var bid = makeBid({ 'cpm': 1, 'currency': 'CNY' });
      var innerBid;
      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);
      expect(innerBid.cpm).to.equal(0.1133);
      expect(innerBid.currency).to.equal('GBP');
    });

    it('should return intermediate conversion rate when neither fromCurrency nor adServerCurrency is one of the configured bases', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'CNY' });
      fakeCurrencyFileServer.respond();
      var bid = makeBid({ 'cpm': 1, 'currency': 'JPY' });
      var innerBid;
      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);
      expect(innerBid.cpm).to.equal(0.0623);
      expect(innerBid.currency).to.equal('CNY');
    });

    Object.entries({
      reciprocal: { adServerCurrency: 'USD', cpm: 100000, expected: 5.4258 },
      intermediate: { adServerCurrency: 'EUR', cpm: 100000, expected: 5.0756 }
    }).forEach(([t, { adServerCurrency, cpm, expected }]) => {
      it(`should not round a small ${t} conversion rate`, function () {
        setConfig({ adServerCurrency, rates: { USD: { IDR: 18430.45, EUR: 0.935454 } } });
        var bid = makeBid({ cpm, currency: 'IDR' });
        var innerBid;
        addBidResponseHook(function(adCodeId, bid) {
          innerBid = bid;
        }, 'elementId', bid);
        expect(innerBid.cpm).to.equal(expected);
      });
    });

    it('should convert meta.deal amounts at the same rate as cpm', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ 'adServerCurrency': 'GBP' });
      fakeCurrencyFileServer.respond();
      var bid = makeBid({ 'cpm': 1, 'currency': 'USD', meta: { deal: { type: 2, cpm: 2, priorityAdjustedCpm: 4, onSchedule: 0.5, priority: 1 } } });
      var innerBid;
      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);
      expect(innerBid.cpm).to.equal(0.7798);
      expect(innerBid.meta.deal.cpm).to.be.closeTo(1.5596, 0.0001);
      expect(innerBid.meta.deal.priorityAdjustedCpm).to.be.closeTo(3.1192, 0.0001);
      expect(innerBid.meta.deal).to.include({ type: 2, onSchedule: 0.5, priority: 1 });
    });

    it('should leave meta.deal amounts unchanged when no conversion is needed', function () {
      setConfig({ 'adServerCurrency': 'USD' });
      var bid = makeBid({ 'cpm': 1, 'currency': 'USD', meta: { deal: { type: 2, cpm: 2, priorityAdjustedCpm: 4 } } });
      var innerBid;
      addBidResponseHook(function(adCodeId, bid) {
        innerBid = bid;
      }, 'elementId', bid);
      expect(innerBid.meta.deal).to.eql({ type: 2, cpm: 2, priorityAdjustedCpm: 4 });
    });
  });

  describe('enrichFpd', function() {
    function fpd(ortb2 = {}) {
      return enrichFPD(Promise.resolve(ortb2));
    }
    it('should set adServerCurrency on ortb', function () {
      fakeCurrencyFileServer.respondWith(JSON.stringify(getCurrencyRates()));
      setConfig({ adServerCurrency: 'EUR' });
      return fpd({}).then((ortb) => {
        expect(ortb.ext.prebid.adServerCurrency).to.eql('EUR');
      });
    });
  });

  describe('auctionDelay param', () => {
    const continueAuction = sinon.stub();
    let logWarnSpy;

    beforeEach(function() {
      sandbox = sinon.createSandbox();
      clock = sinon.useFakeTimers(1046952000000); // 2003-03-06T12:00:00Z
      logWarnSpy = sinon.spy(utils, 'logWarn');
    });

    afterEach(function () {
      clock.runAll();
      sandbox.restore();
      clock.restore();
      utils.logWarn.restore();
      continueAuction.resetHistory();
    });

    it('should delay auction start when auctionDelay set in module config', () => {
      setConfig({ auctionDelay: 2000, adServerCurrency: 'USD' });
      const reqBidsConfigObj = {
        auctionId: '128937'
      };
      requestBidsHook(continueAuction, reqBidsConfigObj);
      clock.tick(1000);
      expect(continueAuction.notCalled).to.be.true;
    });

    for (const [action, nextConfig] of [
      ['explicit rates arrive', { adServerCurrency: 'USD', rates: { USD: { EUR: 1 } } }],
      ['currency is disabled', {}]
    ]) {
      it(`resumes a delayed auction exactly once when ${action}`, async () => {
        setConfig({ auctionDelay: 2000, adServerCurrency: 'USD' });
        requestBidsHook(continueAuction, { auctionId: '128937' });
        sinon.assert.notCalled(continueAuction);
        setConfig(nextConfig);
        await Promise.resolve();
        sinon.assert.calledOnce(continueAuction);
        server.requests[0].respond(200, {}, JSON.stringify(getCurrencyRates()));
        clock.tick(2000);
        sinon.assert.calledOnce(continueAuction);
      });
    }

    for (const [action, currency] of [
      ['explicit rates arrive', { adServerCurrency: 'USD', rates: { USD: { EUR: 1 } } }],
      ['currency is disabled', {}]
    ]) {
      it(`uses updated floors when ${action} in the same config update`, async () => {
        const bid = { bidder: 'test' };
        const request = { auctionId: 'auction', adUnits: [{ code: 'slot', bids: [bid] }] };
        const data = { currency: 'USD', schema: { fields: ['mediaType'] }, values: { banner: 1 } };
        try {
          config.setConfig({ currency: { auctionDelay: 2000, adServerCurrency: 'USD' }, floors: { floorMin: 1, data } });
          requestBidsHook(options => floorsHook(continueAuction, options), request);
          config.setConfig({ currency, floors: { floorMin: 10, data } });
          await Promise.resolve();
          sinon.assert.calledOnce(continueAuction);
          expect(bid.getFloor({ mediaType: 'banner', size: '*' }).floor).to.equal(10);
        } finally {
          config.resetConfig();
          handleSetFloorsConfig({ enabled: false });
        }
      });
    }

    it('keeps an auction queued after a reset on its own rates request', async () => {
      setConfig({ auctionDelay: 2000, adServerCurrency: 'USD' });
      requestBidsHook(continueAuction, { auctionId: 'old' });
      setConfig({});
      setConfig({ auctionDelay: 2000, adServerCurrency: 'JPY' });
      const nextAuction = sinon.spy();
      requestBidsHook(nextAuction, { auctionId: 'new' });

      await Promise.resolve();
      sinon.assert.calledOnce(continueAuction);
      sinon.assert.notCalled(nextAuction);
      server.requests[1].respond(200, {}, JSON.stringify(getCurrencyRates()));
      sinon.assert.calledOnce(nextAuction);
    });

    it('keeps a new auction delayed if processing a queued bid reconfigures currency', async () => {
      setConfig({ auctionDelay: 2000, adServerCurrency: 'JPY' });
      const previousAuction = sinon.spy();
      const newAuction = sinon.spy();
      requestBidsHook(previousAuction, { auctionId: 'previous' });
      addBidResponseHook(() => {
        setConfig({});
        setConfig({ auctionDelay: 2000, adServerCurrency: 'EUR' });
        requestBidsHook(newAuction, { auctionId: 'new' });
      }, 'ad-unit', makeBid({ cpm: 1, currency: 'USD' }), sinon.spy());

      setConfig({ adServerCurrency: 'JPY', rates: { USD: { JPY: 100 } } });
      await Promise.resolve();
      sinon.assert.calledOnce(previousAuction);
      sinon.assert.notCalled(newAuction);
      server.requests[1].respond(200, {}, JSON.stringify(getCurrencyRates()));
      sinon.assert.calledOnce(newAuction);
    });

    it('keeps a new auction delayed if rejecting a queued bid reconfigures currency', async () => {
      setConfig({ auctionDelay: 2000, adServerCurrency: 'JPY' });
      const previousAuction = sinon.spy();
      const newAuction = sinon.spy();
      requestBidsHook(previousAuction, { auctionId: 'previous' });
      addBidResponseHook(sinon.spy(), 'ad-unit', makeBid({ cpm: 1, currency: 'USD' }), () => {
        setConfig({ auctionDelay: 2000, adServerCurrency: 'EUR' });
        requestBidsHook(newAuction, { auctionId: 'new' });
      });

      setConfig({});
      await Promise.resolve();
      sinon.assert.calledOnce(previousAuction);
      sinon.assert.notCalled(newAuction);
      server.requests[1].respond(200, {}, JSON.stringify(getCurrencyRates()));
      sinon.assert.calledOnce(newAuction);
    });

    it('should start auction when auctionDelay time passed', () => {
      setConfig({ auctionDelay: 2000, adServerCurrency: 'USD' });
      const reqBidsConfigObj = {
        auctionId: '128937'
      };
      requestBidsHook(continueAuction, reqBidsConfigObj);
      clock.tick(3000);
      expect(logWarnSpy.calledOnce).to.equal(true);
      expect(continueAuction.calledOnce).to.be.true;
    });

    it('should run a delayed auction, and retry on the next auction, when the rates response is not valid JSON', () => {
      fakeCurrencyFileServer.respondWith('not json');
      setConfig({ auctionDelay: 3000, adServerCurrency: 'USD' });
      requestBidsHook(continueAuction, { auctionId: '128937' });
      expect(continueAuction.notCalled).to.be.true;

      fakeCurrencyFileServer.respond();
      expect(continueAuction.calledOnce).to.be.true;

      const requestCount = fakeCurrencyFileServer.requests.length;
      events.emit(EVENTS.AUCTION_INIT, {});
      expect(fakeCurrencyFileServer.requests.length).to.equal(requestCount + 1);
    });

    it('should run auction if rates were fetched before auctionDelay time', () => {
      setConfig({ auctionDelay: 3000, adServerCurrency: 'USD' });
      const reqBidsConfigObj = {
        auctionId: '128937'
      };
      fakeCurrencyFileServer.respond();
      requestBidsHook(continueAuction, reqBidsConfigObj);
      expect(continueAuction.calledOnce).to.be.true;
    });
  });
});
