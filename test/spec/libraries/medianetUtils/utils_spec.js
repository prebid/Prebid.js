import { expect } from 'chai';
import sinon from 'sinon';
import {
  calculateRoundTripTime,
  flattenObj,
  getBidResponseSize,
  isSampledForLogging,
  onHidden
} from '../../../../libraries/medianetUtils/utils.js';
import { mnetGlobals } from '../../../../libraries/medianetUtils/constants.js';

describe('medianetUtils utils', function () {
  describe('flattenObj', function () {
    it('flattens nested objects into dotted keys with string values and skips arrays', function () {
      expect(flattenObj({ a: 1, b: { c: true, d: { e: 'x' } }, list: [1, 2] })).to.deep.equal({
        'a': '1',
        'b.c': 'true',
        'b.d.e': 'x'
      });
    });
  });

  describe('getBidResponseSize', function () {
    it('formats width and height', function () {
      expect(getBidResponseSize(300, 250)).to.equal('300x250');
    });

    it('returns an empty string when a dimension is not a number', function () {
      expect(getBidResponseSize('abc', 250)).to.equal('');
      expect(getBidResponseSize(300, undefined)).to.equal('');
    });
  });

  describe('calculateRoundTripTime', function () {
    function metrics(values) {
      return { getMetrics: () => values };
    }

    it('returns -1 without metrics', function () {
      expect(calculateRoundTripTime(undefined)).to.equal(-1);
      expect(calculateRoundTripTime({})).to.equal(-1);
    });

    it('uses the client adapter total, rounded to two decimals', function () {
      expect(calculateRoundTripTime(metrics({ 'adapter.client.total': 123.4567 }))).to.equal(123.46);
    });

    it('uses the first server-side adapter total when there is no client total', function () {
      expect(calculateRoundTripTime(metrics({ 'adapter.s2s.total': [45.678, 99] }))).to.equal(45.68);
    });

    it('returns -1 when no adapter total was recorded', function () {
      expect(calculateRoundTripTime(metrics({}))).to.equal(-1);
    });
  });

  describe('onHidden', function () {
    let visibilityState;

    beforeEach(function () {
      visibilityState = 'visible';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibilityState });
    });

    afterEach(function () {
      delete document.visibilityState;
    });

    it('runs the callback immediately when the page is already hidden', function () {
      visibilityState = 'hidden';
      const cb = sinon.spy();
      onHidden(cb);
      expect(cb.calledOnce).to.equal(true);
    });

    it('runs the callback once when the page becomes hidden', function () {
      const cb = sinon.spy();
      onHidden(cb);
      expect(cb.called).to.equal(false);
      visibilityState = 'hidden';
      window.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
      expect(cb.calledOnce).to.equal(true);
    });

    it('keeps listening when once is false', function () {
      const cb = sinon.spy();
      onHidden(cb, false);
      visibilityState = 'hidden';
      window.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
      expect(cb.callCount).to.equal(2);
    });
  });

  describe('isSampledForLogging', function () {
    let loggingPercent;

    beforeEach(function () {
      loggingPercent = mnetGlobals.configuration.loggingPercent;
    });

    afterEach(function () {
      mnetGlobals.configuration.loggingPercent = loggingPercent;
    });

    it('samples every page at 100 percent', function () {
      mnetGlobals.configuration.loggingPercent = '100';
      expect(isSampledForLogging()).to.equal(true);
    });

    it('samples no page at 0 percent', function () {
      mnetGlobals.configuration.loggingPercent = '0';
      expect(isSampledForLogging()).to.equal(false);
    });
  });
});
