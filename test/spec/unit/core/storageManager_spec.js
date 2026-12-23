import {
  canSetCookie,
  deviceAccessRule,
  enableStorage,
  getCoreStorageManager,
  newStorageManager,
  resetData,
  STORAGE_TYPE_COOKIES,
  STORAGE_TYPE_LOCALSTORAGE,
  storageAllowedRule,
  storageCallbacks,
} from 'src/storageManager.js';
import adapterManager from 'src/adapterManager.js';
import { config } from 'src/config.js';
import * as utils from 'src/utils.js';
import { hook } from '../../../../src/hook.js';
import { MODULE_TYPE_BIDDER, MODULE_TYPE_PREBID } from '../../../../src/activities/modules.js';
import { ACTIVITY_ACCESS_DEVICE } from '../../../../src/activities/activities.js';
import {
  ACTIVITY_PARAM_COMPONENT_NAME,
  ACTIVITY_PARAM_COMPONENT_TYPE, ACTIVITY_PARAM_STORAGE_WRITE, ACTIVITY_PARAM_STORAGE_KEY,
  ACTIVITY_PARAM_STORAGE_TYPE
} from '../../../../src/activities/params.js';
import { activityParams } from '../../../../src/activities/activityParams.js';
import { registerActivityControl } from '../../../../src/activities/rules.js';

describe('storage manager', function() {
  before(() => {
    hook.ready();
  });

  beforeEach(function () {
    resetData();
  });

  afterEach(function () {
    config.resetConfig();
  });

  it('should allow to set cookie for core modules without checking gdpr enforcements', function () {
    const coreStorage = getCoreStorageManager();
    const date = new Date();
    date.setTime(date.getTime() + (24 * 60 * 60 * 1000));
    const expires = date.toUTCString();
    coreStorage.setCookie('hello', 'world', expires);
    expect(coreStorage.getCookie('hello')).to.equal('world');
  });

  it('should add done callbacks to storageCallbacks array', function () {
    const noop = sinon.spy();
    const coreStorage = newStorageManager();

    coreStorage.setCookie('foo', 'bar', null, null, null, noop);
    coreStorage.getCookie('foo', noop);
    coreStorage.localStorageIsEnabled(noop);
    coreStorage.cookiesAreEnabled(noop);
    coreStorage.setDataInLocalStorage('foo', 'bar', noop);
    coreStorage.getDataFromLocalStorage('foo', noop);
    coreStorage.removeDataFromLocalStorage('foo', noop);
    coreStorage.hasLocalStorage(noop);
    coreStorage.setDataInSessionStorage('foo', 'bar', noop);
    coreStorage.getDataFromSessionStorage('foo', noop);
    coreStorage.removeDataFromSessionStorage('foo', noop);
    coreStorage.hasSessionStorage(noop);

    expect(storageCallbacks.length).to.equal(12);
  });

  it('should allow bidder to access device if gdpr enforcement module is not included', function () {
    const deviceAccessSpy = sinon.spy(utils, 'hasDeviceAccess');
    const storage = newStorageManager();
    storage.setCookie('foo1', 'baz1');
    expect(deviceAccessSpy.calledOnce).to.equal(true);
    deviceAccessSpy.restore();
  });

  describe('before storage is enabled', () => {
    let isAllowed, mgr;
    beforeEach(() => {
      isAllowed = sinon.stub().returns(true);
      mgr = newStorageManager({ moduleType: MODULE_TYPE_PREBID, moduleName: 'mockModule' }, { isAllowed });
      sinon.stub(utils, 'logWarn');
      enableStorage(false);
    });
    afterEach(() => {
      enableStorage();
      utils.logWarn.restore();
    });

    it('denies synchronous access without consulting activity controls', () => {
      expect(mgr.localStorageIsEnabled()).to.be.false;
      expect(mgr.cookiesAreEnabled()).to.be.false;
      sinon.assert.notCalled(isAllowed);
      sinon.assert.calledWith(utils.logWarn, sinon.match('mockModule'));
    });

    it('does not write to storage', () => {
      mgr.setDataInLocalStorage('storageGateTest', 'value');
      enableStorage();
      try {
        expect(mgr.getDataFromLocalStorage('storageGateTest')).to.equal(null);
      } finally {
        mgr.removeDataFromLocalStorage('storageGateTest');
      }
    });

    it('evaluates callback access once it has been enabled', () => {
      const done = sinon.stub();
      mgr.localStorageIsEnabled(done);
      enableStorage();
      storageCallbacks.forEach(cb => cb());
      sinon.assert.calledWith(done, true);
      sinon.assert.called(isAllowed);
    });

    it('does not cache cookie checks made before it was enabled', () => {
      expect(canSetCookie(undefined, mgr)).to.be.false;
      enableStorage();
      expect(canSetCookie(undefined, mgr)).to.be.true;
    });
  });

  describe(`accessDevice activity check`, () => {
    let isAllowed;

    function mkManager(moduleType, moduleName) {
      return newStorageManager({ moduleType, moduleName }, { isAllowed });
    }

    beforeEach(() => {
      isAllowed = sinon.stub();
    });

    it('should pass module type and name as activity params', () => {
      mkManager(MODULE_TYPE_PREBID, 'mockMod').localStorageIsEnabled();
      sinon.assert.calledWith(isAllowed, ACTIVITY_ACCESS_DEVICE, sinon.match({
        [ACTIVITY_PARAM_COMPONENT_TYPE]: MODULE_TYPE_PREBID,
        [ACTIVITY_PARAM_COMPONENT_NAME]: 'mockMod',
        [ACTIVITY_PARAM_STORAGE_TYPE]: STORAGE_TYPE_LOCALSTORAGE
      }));
    });

    it('should pass storage key as activity param', () => {
      mkManager(MODULE_TYPE_PREBID, 'mockMod').getCookie('foo');
      sinon.assert.calledWith(isAllowed, ACTIVITY_ACCESS_DEVICE, sinon.match({
        [ACTIVITY_PARAM_STORAGE_TYPE]: STORAGE_TYPE_COOKIES,
        [ACTIVITY_PARAM_STORAGE_KEY]: 'foo',
      }));
    });

    it('should pass write = false on reads', () => {
      mkManager(MODULE_TYPE_PREBID, 'mockMod').getCookie('foo');
      sinon.assert.calledWith(isAllowed, ACTIVITY_ACCESS_DEVICE, sinon.match({
        [ACTIVITY_PARAM_STORAGE_WRITE]: false
      }));
    });

    it('should pass write = true on writes', () => {
      const mgr = mkManager(MODULE_TYPE_PREBID, 'mockMod');
      mgr.setDataInLocalStorage('foo', 'bar');
      try {
        sinon.assert.calledWith(isAllowed, ACTIVITY_ACCESS_DEVICE, sinon.match({
          [ACTIVITY_PARAM_STORAGE_WRITE]: true
        }));
      } finally {
        mgr.removeDataFromLocalStorage('foo');
      }
    });

    it('should NOT pass storage key if advertiseKeys = false', () => {
      newStorageManager({
        moduleType: MODULE_TYPE_PREBID,
        moduleName: 'mockMod',
        advertiseKeys: false
      }, { isAllowed }).getCookie('foo');
      expect(isAllowed.getCall(0).args[1][ACTIVITY_PARAM_STORAGE_KEY]).to.not.exist;
    });

    it('should not pass storage key when not relevant', () => {
      mkManager(MODULE_TYPE_PREBID, 'mockMod').cookiesAreEnabled();
      expect(isAllowed.getCall(0).args[1][ACTIVITY_PARAM_STORAGE_KEY]).to.be.undefined;
    });

    ['Local', 'Session'].forEach(type => {
      describe(`${type} storage`, () => {
        it('should deny access if activity is denied', () => {
          isAllowed.returns(false);
          const mgr = mkManager(MODULE_TYPE_PREBID, 'mockMod');
          mgr[`setDataIn${type}Storage`]('testKey', 'val');
          expect(mgr[`getDataFrom${type}Storage`]('testKey')).to.not.exist;
        });
      });
    });

    it('should use bidder aliases when possible', () => {
      adapterManager.registerBidAdapter({ callBids: sinon.stub(), getSpec: () => ({}) }, 'mockBidder');
      adapterManager.aliasBidAdapter('mockBidder', 'mockAlias');
      const mgr = mkManager(MODULE_TYPE_BIDDER, 'mockBidder');
      config.runWithBidder('mockAlias', () => mgr.cookiesAreEnabled());
      sinon.assert.calledWith(isAllowed, ACTIVITY_ACCESS_DEVICE, sinon.match({
        [ACTIVITY_PARAM_COMPONENT_NAME]: 'mockAlias'
      }));
    });

    it('should use the running alias when it is an alias of another alias', () => {
      adapterManager.registerBidAdapter({ callBids: sinon.stub(), getSpec: () => ({}) }, 'chainBase');
      adapterManager.aliasBidAdapter('chainBase', 'chainMid');
      adapterManager.aliasBidAdapter('chainMid', 'chainTop');
      const mgr = mkManager(MODULE_TYPE_BIDDER, 'chainBase');
      config.runWithBidder('chainTop', () => mgr.cookiesAreEnabled());
      sinon.assert.calledWith(isAllowed, ACTIVITY_ACCESS_DEVICE, sinon.match({
        [ACTIVITY_PARAM_COMPONENT_NAME]: 'chainTop'
      }));
    });
  });

  ['localStorage', 'sessionStorage'].forEach(storage => {
    const Storage = storage.charAt(0).toUpperCase() + storage.substring(1);

    describe(`${storage} forbidden access in 3rd-party context`, function () {
      let errorLogSpy;
      let originalStorage;
      const storageMock = {
        get: () => {
          throw Error;
        }
      };

      beforeEach(function () {
        originalStorage = window[storage];
        Object.defineProperty(window, storage, storageMock);
        errorLogSpy = sinon.spy(utils, 'logError');
      });

      afterEach(function () {
        Object.defineProperty(window, storage, { get: () => originalStorage });
        errorLogSpy.restore();
      });

      it('should not throw if storage is not accessible when setting/getting/removing', function () {
        const coreStorage = newStorageManager();

        coreStorage[`setDataIn${Storage}`]('key', 'value');
        const val = coreStorage[`getDataFrom${Storage}`]('key');
        coreStorage[`removeDataFrom${Storage}`]('key');

        expect(val).to.be.null;
        sinon.assert.calledThrice(errorLogSpy);
      });
    });
  });

  ['localStorage', 'sessionStorage'].forEach(storage => {
    const Storage = storage.charAt(0).toUpperCase() + storage.substring(1);

    describe(`${storage} with a key-scoped activity control`, function () {
      const ALLOWED_KEY = 'keyScopedAllowed';
      const OTHER_KEY = 'keyScopedOther';
      let rule, unregisterRule, mgr;

      beforeEach(function () {
        window[storage].removeItem(ALLOWED_KEY);
        window[storage].removeItem(OTHER_KEY);
        rule = sinon.spy((params) => {
          if (params[ACTIVITY_PARAM_COMPONENT_NAME] === 'keyScopedMod') {
            return { allow: params[ACTIVITY_PARAM_STORAGE_KEY] === ALLOWED_KEY };
          }
        });
        unregisterRule = registerActivityControl(ACTIVITY_ACCESS_DEVICE, 'key-scoped test rule', rule);
        mgr = newStorageManager({ moduleType: MODULE_TYPE_PREBID, moduleName: 'keyScopedMod' });
      });

      afterEach(function () {
        unregisterRule();
        window[storage].removeItem(ALLOWED_KEY);
        window[storage].removeItem(OTHER_KEY);
      });

      it('allows set, get and remove for the allowed key', function () {
        mgr[`setDataIn${Storage}`](ALLOWED_KEY, 'value');
        expect(window[storage].getItem(ALLOWED_KEY)).to.equal('value');
        expect(mgr[`getDataFrom${Storage}`](ALLOWED_KEY)).to.equal('value');
        mgr[`removeDataFrom${Storage}`](ALLOWED_KEY);
        expect(window[storage].getItem(ALLOWED_KEY)).to.be.null;
      });

      it('denies set, get and remove for other keys', function () {
        mgr[`setDataIn${Storage}`](OTHER_KEY, 'value');
        expect(window[storage].getItem(OTHER_KEY)).to.be.null;
        window[storage].setItem(OTHER_KEY, 'existing');
        expect(mgr[`getDataFrom${Storage}`](OTHER_KEY)).to.be.null;
        mgr[`removeDataFrom${Storage}`](OTHER_KEY);
        expect(window[storage].getItem(OTHER_KEY)).to.equal('existing');
      });

      it('evaluates the activity rule once per operation, with the key', function () {
        const ops = [
          () => mgr[`setDataIn${Storage}`](ALLOWED_KEY, 'value'),
          () => mgr[`getDataFrom${Storage}`](ALLOWED_KEY),
          () => mgr[`removeDataFrom${Storage}`](ALLOWED_KEY),
        ];
        ops.forEach(op => {
          rule.resetHistory();
          op();
          sinon.assert.calledOnce(rule);
          sinon.assert.calledWith(rule, sinon.match({ [ACTIVITY_PARAM_STORAGE_KEY]: ALLOWED_KEY }));
        });
      });

      it('evaluates the activity rule once per operation when using callbacks', function () {
        const done = sinon.stub();
        mgr[`setDataIn${Storage}`](ALLOWED_KEY, 'value', done);
        mgr[`getDataFrom${Storage}`](ALLOWED_KEY, done);
        mgr[`removeDataFrom${Storage}`](ALLOWED_KEY, done);
        storageCallbacks.forEach(cb => cb());
        sinon.assert.calledThrice(rule);
        expect(done.getCall(1).args[0]).to.equal('value');
        expect(window[storage].getItem(ALLOWED_KEY)).to.be.null;
      });
    });

    describe(`${storage} is enabled`, function () {
      let store;
      beforeEach(function () {
        store = window[storage];
        store.clear();
      });

      afterEach(function () {
        store.clear();
      });

      it('should remove side-effect after checking', function () {
        const storageMgr = newStorageManager();

        store.setItem('unrelated', 'dummy');
        const val = storageMgr[`${storage}IsEnabled`]();

        expect(val).to.be.true;
        expect(store.length).to.be.eq(1);
        expect(store.getItem('unrelated')).to.be.eq('dummy');
      });
    });
  });

  describe('deviceAccess control', () => {
    afterEach(() => {
      config.resetConfig();
    });

    it('should allow by default', () => {
      config.resetConfig();
      expect(deviceAccessRule()).to.not.exist;
    });

    it('should deny access when set', () => {
      config.setConfig({ deviceAccess: false });
      sinon.assert.match(deviceAccessRule(), { allow: false });
    });
  });

  describe('allowStorage access control rule', () => {
    const ALLOWED_BIDDER = 'allowed-bidder';
    const ALLOW_KEY = 'storageAllowed';

    function mockBidderSettings(val) {
      return {
        get(bidder, key) {
          if (bidder === ALLOWED_BIDDER && key === ALLOW_KEY) {
            return val;
          } else {
            return undefined;
          }
        }
      };
    }

    Object.entries({
      disallowed: ['denied_bidder', false],
      allowed: [ALLOWED_BIDDER, true]
    }).forEach(([t, [bidderCode, isBidderAllowed]]) => {
      describe(`for ${t} bidders`, () => {
        Object.entries({
          'all': {
            configValues: [
              true,
              ['html5', 'cookie']
            ],
            shouldWork: {
              html5: true,
              cookie: true
            }
          },
          'none': {
            configValues: [
              false,
              []
            ],
            shouldWork: {
              html5: false,
              cookie: false
            }
          },
          'localStorage': {
            configValues: [
              'html5',
              ['html5']
            ],
            shouldWork: {
              html5: true,
              cookie: false
            }
          },
          'cookies': {
            configValues: [
              'cookie',
              ['cookie']
            ],
            shouldWork: {
              html5: false,
              cookie: true
            }
          }
        }).forEach(([t, { configValues, shouldWork: { cookie, html5 } }]) => {
          describe(`when ${t} is allowed`, () => {
            configValues.forEach(configValue => describe(`storageAllowed = ${configValue}`, () => {
              Object.entries({
                [STORAGE_TYPE_LOCALSTORAGE]: 'allow localStorage',
                [STORAGE_TYPE_COOKIES]: 'allow cookies'
              }).forEach(([type, desc]) => {
                const shouldWork = isBidderAllowed && ({ html5, cookie })[type];
                it(`${shouldWork ? '' : 'NOT'} ${desc}`, () => {
                  const res = storageAllowedRule(activityParams(MODULE_TYPE_BIDDER, bidderCode, {
                    [ACTIVITY_PARAM_STORAGE_TYPE]: type
                  }), mockBidderSettings(configValue));
                  if (shouldWork) {
                    expect(res).to.not.exist;
                  } else {
                    sinon.assert.match(res, { allow: false });
                  }
                });
              });
            }));
          });
        });
      });
    });
  });
});

describe('canSetCookie', () => {
  let allow, unregisterACRule;
  beforeEach(() => {
    allow = true;
    unregisterACRule = registerActivityControl(ACTIVITY_ACCESS_DEVICE, 'test', (params) => {
      if (params.component === 'prebid.storage') {
        return { allow };
      }
    });
  });
  afterEach(() => {
    unregisterACRule();
    canSetCookie.clear();
  });

  it('should return true when allowed', () => {
    expect(canSetCookie()).to.be.true;
  });
  it('should not leave stray cookies', () => {
    const previousCookies = document.cookie;
    canSetCookie();
    expect(previousCookies).to.eql(document.cookie);
  });
  it('should return false when not allowed', () => {
    allow = false;
    expect(canSetCookie()).to.be.false;
  });

  it('should cache results', () => {
    expect(canSetCookie()).to.be.true;
    allow = false;
    expect(canSetCookie()).to.be.true;
  });
});
