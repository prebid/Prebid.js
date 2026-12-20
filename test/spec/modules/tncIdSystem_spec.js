import { tncidSubModule, TNC_ID_TIMEOUT_MS } from 'modules/tncIdSystem';
import { attachIdSystem } from '../../../modules/userId/index.js';
import { createEidsArray } from '../../../modules/userId/eids.js';
import { loadExternalScriptStub } from 'test/mocks/adloaderStub.js';

const consentData = {
  gdpr: {
    gdprApplies: true,
    consentString: 'GDPR_CONSENT_STRING'
  }
};

describe('TNCID tests', function () {
  describe('name', () => {
    it('should expose the name of the submodule', () => {
      expect(tncidSubModule.name).to.equal('tncId');
    });
  });

  describe('gvlid', () => {
    it('should expose the vendor id', () => {
      expect(tncidSubModule.gvlid).to.equal(750);
    });
  });

  describe('decode', () => {
    it('should wrap the given value inside an object literal', () => {
      expect(tncidSubModule.decode('TNCID_TEST_ID')).to.deep.equal({
        tncid: 'TNCID_TEST_ID'
      });
    });
  });

  describe('getId', () => {
    afterEach(function () {
      Object.defineProperty(window, '__tnc', { value: undefined, configurable: true });
      Object.defineProperty(window, '__tncPbjs', { value: undefined, configurable: true });
    });

    it('Should NOT give TNCID if GDPR applies but consent string is missing', function () {
      const res = tncidSubModule.getId({}, { gdpr: { gdprApplies: true } });
      expect(res).to.be.undefined;
    });

    it('Should NOT give TNCID if there is no TNC script on page and no fallback url in configuration', async function () {
      const completeCallback = sinon.spy();
      const { callback } = tncidSubModule.getId({}, consentData);

      await callback(completeCallback);
      expect(callback).to.be.an('function');
      expect(completeCallback.calledOnceWithExactly()).to.be.true;
    });

    it('Should NOT give TNCID if fallback script is not loaded correctly', async function () {
      const completeCallback = sinon.spy();
      const { callback } = tncidSubModule.getId({
        params: { url: 'www.thenewco.tech' }
      }, consentData);

      await callback(completeCallback);
      expect(completeCallback.calledOnceWithExactly()).to.be.true;
    });

    describe('when the fallback script fails to load', function () {
      beforeEach(function () {
        delete window.__tncPbjs;
      });

      afterEach(function () {
        delete window.__tncPbjs;
      });

      it('Should call back once with no TNCID', async function () {
        loadExternalScriptStub.callsFake((url, type, code, callbacks) => callbacks?.error?.(new Error('load failed')));
        const completeCallback = sinon.spy();
        const { callback } = tncidSubModule.getId({ params: { url: 'https://www.thenewco.tech' } }, consentData);

        await callback(completeCallback);
        expect(completeCallback.calledOnceWithExactly()).to.be.true;
      });
    });

    describe('when the TNC script may never answer', function () {
      const config = { params: { url: 'https://www.thenewco.tech' } };
      let sandbox, clock, completeCallback, scriptCallbacks, onReady, tncidRequest;

      beforeEach(function () {
        delete window.__tncPbjs;
        sandbox = sinon.createSandbox();
        clock = sandbox.useFakeTimers();
        completeCallback = sinon.spy();
        tncidRequest = {};
        tncidRequest.promise = new Promise((resolve, reject) => Object.assign(tncidRequest, { resolve, reject }));
        loadExternalScriptStub.callsFake((url, type, code, callbacks) => {
          scriptCallbacks = callbacks;
          window.__tncPbjs = {
            ready: (readyFunc) => { onReady = readyFunc; },
            getTNCID: sinon.stub().returns(tncidRequest.promise)
          };
        });
      });

      afterEach(function () {
        sandbox.restore();
        delete window.__tncPbjs;
      });

      const loadScript = () => scriptCallbacks.success();
      const becomeReady = () => onReady();
      const returnTncid = () => tncidRequest.resolve('TNCID_TEST_ID_3');

      async function startAndRun(steps) {
        tncidSubModule.getId(config, consentData).callback(completeCallback);
        for (const step of steps) {
          step();
          await clock.tickAsync(0);
        }
      }

      [
        ['the script never loads', [], [loadScript, becomeReady, returnTncid]],
        ['the script never calls ready', [loadScript], [becomeReady, returnTncid]],
        ['getTNCID never settles', [loadScript, becomeReady], [returnTncid]]
      ].forEach(([reason, stepsBefore, stepsAfter]) => {
        it(`Should call back with no TNCID at the timeout if ${reason}, and ignore a late answer`, async function () {
          await startAndRun(stepsBefore);
          await clock.tickAsync(TNC_ID_TIMEOUT_MS - 1);
          expect(completeCallback.called).to.be.false;
          await clock.tickAsync(1);
          expect(completeCallback.calledOnceWithExactly()).to.be.true;

          for (const step of stepsAfter) {
            step();
            await clock.tickAsync(0);
          }
          expect(window.__tncPbjs.getTNCID.calledOnce).to.be.true;
          expect(completeCallback.calledOnce).to.be.true;
        });
      });

      it('Should call back with no TNCID at the timeout if a TNC object already on the page never becomes ready', async function () {
        Object.defineProperty(window, '__tnc', { value: { ready: () => {} }, configurable: true });
        await startAndRun([]);
        await clock.tickAsync(TNC_ID_TIMEOUT_MS - 1);
        expect(completeCallback.called).to.be.false;
        await clock.tickAsync(1);
        expect(loadExternalScriptStub.called).to.be.false;
        expect(completeCallback.calledOnceWithExactly()).to.be.true;
      });

      [
        ['the TNCID is returned', [loadScript, becomeReady, returnTncid], ['TNCID_TEST_ID_3']],
        ['the script fails to load', [() => scriptCallbacks.error(new Error('load failed'))], []],
        ['getTNCID fails', [loadScript, becomeReady, () => tncidRequest.reject(new Error('no id'))], []]
      ].forEach(([outcome, steps, expectedArgs]) => {
        it(`Should clear the timeout after ${outcome}`, async function () {
          await startAndRun(steps);
          expect(completeCallback.calledOnceWithExactly(...expectedArgs)).to.be.true;
          expect(clock.countTimers()).to.equal(0);
          await clock.tickAsync(TNC_ID_TIMEOUT_MS);
          expect(completeCallback.calledOnce).to.be.true;
        });
      });

      it('Should not call back again if the callback throws', async function () {
        completeCallback = sinon.stub().throws(new Error('callback failed'));
        await startAndRun([loadScript, becomeReady, returnTncid]);
        await clock.tickAsync(TNC_ID_TIMEOUT_MS);
        expect(completeCallback.calledOnce).to.be.true;
      });
    });

    it(`Should call external script if TNC is not loaded on page`, async function() {
      const completeCallback = sinon.spy();
      const { callback } = tncidSubModule.getId({ params: { url: 'https://www.thenewco.tech?providerId=test' } }, { gdprApplies: false });

      await callback(completeCallback);
      expect(window).to.contain.property('__tncPbjs');
    });

    it('TNCID is returned if page has TNC script with ns: __tnc', async function () {
      Object.defineProperty(window, '__tnc', {
        value: {
          ready: (readyFunc) => { readyFunc(); },
          getTNCID: async (name) => { return 'TNCID_TEST_ID_1'; },
        },
        configurable: true
      });

      const completeCallback = sinon.spy();
      const { callback } = tncidSubModule.getId({}, { gdprApplies: false });

      await callback(completeCallback);
      expect(completeCallback.calledOnceWithExactly('TNCID_TEST_ID_1')).to.be.true;
    });

    it('TNC script with ns __tncPbjs is created', async function () {
      const completeCallback = sinon.spy();
      const { callback } = tncidSubModule.getId({ params: { url: 'TEST_URL' } }, consentData);

      await callback(completeCallback);
      expect(window).to.contain.property('__tncPbjs');
    });

    it('TNCID is returned if page has TNC script with ns: __tncPbjs', async function () {
      Object.defineProperty(window, '__tncPbjs', {
        value: {
          ready: (readyFunc) => { readyFunc(); },
          getTNCID: async (name) => { return 'TNCID_TEST_ID_2'; },
          options: {},
        },
        configurable: true,
        writable: true
      });

      const completeCallback = sinon.spy();
      const { callback } = tncidSubModule.getId({ params: { url: 'www.thenewco.tech' } }, consentData);

      await callback(completeCallback);
      expect(completeCallback.calledOnceWithExactly('TNCID_TEST_ID_2')).to.be.true;
    });
  });

  describe('eid', () => {
    before(() => {
      attachIdSystem(tncidSubModule);
    });
    it('tncid', function() {
      const userId = {
        tncid: 'TEST_TNCID'
      };
      const newEids = createEidsArray(userId);
      expect(newEids.length).to.equal(1);
      expect(newEids[0]).to.deep.equal({
        source: 'thenewco.it',
        uids: [{
          id: 'TEST_TNCID',
          atype: 3
        }]
      });
    });
  });
});
