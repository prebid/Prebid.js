import {
  addIdData,
  adUnitEidsHook,
  attachIdSystem,
  auctionDelay,
  COOKIE_SUFFIXES,
  coreStorage,
  dep,
  enrichEids,
  generateSubmoduleContainers,
  getConsentHash,
  getValidSubmoduleConfigs,
  HTML5_SUFFIXES,
  init,
  PBJS_USER_ID_OPTOUT_NAME,
  requestDataDeletion,
  setStoredValue,
  setSubmoduleRegistry,
  startAuctionHook,
  syncDelay
} from 'modules/userId/index.js';
import { UID1_EIDS } from 'libraries/uid1Eids/uid1Eids.js';
import { createEidsArray, EID_CONFIG } from 'modules/userId/eids.js';
import { config } from 'src/config.js';
import * as utils from 'src/utils.js';
import * as promises from 'src/utils/promise.js';
import * as events from 'src/events.js';
import { EVENTS } from 'src/constants.js';
import { getGlobal } from 'src/prebidGlobal.js';
import { resetConsentData, } from 'modules/consentManagementTcf.js';
import { setEventFiredFlag as liveIntentIdSubmoduleDoNotFireEvent } from '../../../libraries/liveIntentId/idSystem.js';
import { sharedIdSystemSubmodule } from 'modules/sharedIdSystem.js';
import { pubProvidedIdSubmodule } from 'modules/pubProvidedIdSystem.js';
import * as mockGpt from '../integration/faker/googletag.js';
import { requestBids, startAuction } from 'src/prebid.js';
import { hook } from '../../../src/hook.js';
import { mockGdprConsent } from '../../helpers/consentData.js';
import { getPPID } from '../../../src/adserver.js';
import { uninstall as uninstallTcfControl } from 'modules/tcfControl.js';
import { allConsent, GDPR_ACPIDS, GDPR_GVLIDS, gdprDataHandler } from '../../../src/consentHandler.js';
import { MODULE_TYPE_UID } from '../../../src/activities/modules.js';
import { ACTIVITY_ACCESS_DEVICE, ACTIVITY_ENRICH_EIDS } from '../../../src/activities/activities.js';
import {
  ACTIVITY_PARAM_COMPONENT_NAME,
  ACTIVITY_PARAM_COMPONENT_TYPE,
  ACTIVITY_PARAM_STORAGE_TYPE,
  ACTIVITY_PARAM_STORAGE_WRITE
} from '../../../src/activities/params.js';
import { isActivityAllowed, registerActivityControl } from '../../../src/activities/rules.js';
import { activityParams } from '../../../src/activities/activityParams.js';
import {
  discloseStorageUse,
  getCoreStorageManager,
  getStorageManager,
  STORAGE_TYPE_COOKIES,
  STORAGE_TYPE_LOCALSTORAGE
} from '../../../src/storageManager.js';

const assert = require('chai').assert;
const expect = require('chai').expect;
const EXPIRED_COOKIE_DATE = 'Thu, 01 Jan 1970 00:00:01 GMT';

// The module writes the pubcid cookies on sharedId's domainOverride(): the page's root domain, which a page on a
// real domain has (bs-local.com on a BrowserStack device) and localhost doesn't. Erase both that one and a host-only
// one, or a cookie the module wrote outlives the test that erased it.
function eraseCookie(name) {
  coreStorage.setCookie(name, '', EXPIRED_COOKIE_DATE);
  const domain = sharedIdSystemSubmodule.domainOverride?.();
  if (domain) coreStorage.setCookie(name, '', EXPIRED_COOKIE_DATE, undefined, domain);
}
const CONSENT_LOCAL_STORAGE_NAME = '_pbjs_userid_consent_data';

describe('User ID', function () {
  let adUnits;
  function getConfigMock(...configArrays) {
    return {
      userSync: {
        syncDelay: 0,
        userIds: configArrays.map(configArray => (configArray && configArray.length >= 3) ? getStorageMock.apply(null, configArray) : null)
      }
    };
  }

  function getStorageMock(name = 'pubCommonId', key = 'pubcid', type = 'cookie', expires = 30, refreshInSeconds) {
    return { name: name, storage: { name: key, type: type, expires: expires, refreshInSeconds: refreshInSeconds } };
  }

  function getConfigValueMock(name, value) {
    return {
      userSync: { syncDelay: 0, userIds: [{ name: name, value: value }] }
    };
  }

  function createMockIdSubmodule(name, value, aliasName, eids) {
    return {
      name,
      getId() {
        return value;
      },
      decode(v) {
        return v;
      },
      primaryIds: [],
      aliasName,
      eids
    };
  }

  function createMockEid(name, source) {
    return {
      [name]: {
        source: source || `${name}Source`,
        atype: 3,
        getValue: function(data) {
          if (data.id) {
            return data.id;
          } else {
            return data;
          }
        },
        getUidExt: function(data) {
          return data.ext;
        }
      }
    };
  }

  function getAdUnitMock(code = 'adUnit-code') {
    return {
      code,
      mediaTypes: { banner: {}, native: {} },
      sizes: [[300, 200], [300, 600]],
      bids: [{ bidder: 'sampleBidder', params: { placementId: 'banner-only-bidder' } }, { bidder: 'anotherSampleBidder', params: { placementId: 'banner-only-bidder' } }]
    };
  }

  beforeEach(() => {
    adUnits = [getAdUnitMock()];
  });

  function addConfig(cfg, name, value) {
    if (cfg && cfg.userSync && cfg.userSync.userIds) {
      cfg.userSync.userIds.forEach(element => {
        if (element[name] !== undefined) {
          element[name] = Object.assign(element[name], value);
        } else {
          element[name] = value;
        }
      });
    }

    return cfg;
  }

  let sandbox, consentSandbox, consentData, startDelay, callbackDelay;

  function clearStack() {
    return new Promise((resolve) => setTimeout(resolve));
  }

  function delay() {
    const stub = sinon.stub().callsFake(() => new Promise((resolve) => {
      stub.resolve = () => {
        resolve();
        return clearStack();
      };
    }));
    return stub;
  }

  function runBidsHook(...args) {
    startDelay = delay();

    const result = startAuctionHook(...args, { mkDelay: startDelay });
    return new Promise((resolve) => setTimeout(() => resolve(result)));
  }

  function expectImmediateBidHook(...args) {
    return runBidsHook(...args).then(() => {
      // resolving `startDelay` simulates the auction delay timing out
      sinon.assert.calledWith(startDelay, auctionDelay);
      return startDelay.resolve();
    });
  }

  function initModule(config) {
    callbackDelay = delay();
    return init(config, { mkDelay: callbackDelay });
  }

  before(function () {
    hook.ready();
    uninstallTcfControl();
    localStorage.removeItem(PBJS_USER_ID_OPTOUT_NAME);
    liveIntentIdSubmoduleDoNotFireEvent();
  });

  beforeEach(function () {
    resetConsentData();
    sandbox = sinon.createSandbox();
    consentSandbox = sinon.createSandbox();
    consentData = null;
    mockGdprConsent(consentSandbox, () => consentData);
    coreStorage.setCookie(CONSENT_LOCAL_STORAGE_NAME, '', EXPIRED_COOKIE_DATE);
  });

  afterEach(() => {
    sandbox.restore();
    consentSandbox.restore();
    config.resetConfig();
    startAuction.getHooks({ hook: startAuctionHook }).remove();
  });

  after(() => {
    init(config);
  });

  describe('GVL IDs', () => {
    beforeEach(() => {
      sinon.stub(GDPR_GVLIDS, 'register');
    });
    afterEach(() => {
      GDPR_GVLIDS.register.restore();
    });

    it('are registered when ID submodule is registered', () => {
      attachIdSystem({ name: 'gvlidMock', gvlid: 123 });
      sinon.assert.calledWith(GDPR_GVLIDS.register, MODULE_TYPE_UID, 'gvlidMock', 123);
    });

    it('registers Additional Consent provider IDs', () => {
      sinon.stub(GDPR_ACPIDS, 'register');
      try {
        attachIdSystem({ name: 'acpIdMock', acpId: 321 });
        sinon.assert.calledWith(GDPR_ACPIDS.register, MODULE_TYPE_UID, 'acpIdMock', 321);
      } finally {
        GDPR_ACPIDS.register.restore();
      }
    });
  });

  describe('userId config validation', () => {
    beforeEach(() => {
      sandbox.stub(utils, 'logWarn');
    });

    function mockConfig(storageConfig = {}) {
      return {
        name: 'mockModule',
        storage: {
          name: 'mockStorage',
          type: 'cookie',
          ...storageConfig
        }
      };
    }

    Object.entries({
      'not an object': 'garbage',
      'missing name': {},
      'empty name': { name: '' },
      'empty storage config': { name: 'mockId', storage: {} },
      'storage type, but no storage name': mockConfig({ name: '' }),
      'storage name, but no storage type': mockConfig({ type: undefined }),
    }).forEach(([t, config]) => {
      it(`should log a warning and reject configuration with ${t}`, () => {
        expect(getValidSubmoduleConfigs([config]).length).to.equal(0);
        sinon.assert.called(utils.logWarn);
      });
    });

    it('should reject non-array userId configuration', () => {
      expect(getValidSubmoduleConfigs({})).to.eql([]);
      sinon.assert.called(utils.logWarn);
    });

    it('should accept null configuration', () => {
      expect(getValidSubmoduleConfigs()).to.eql([]);
      sinon.assert.notCalled(utils.logWarn);
    });

    ['refreshInSeconds', 'expires'].forEach(param => {
      describe(`${param} parameter`, () => {
        it('should be made a number, when possible', () => {
          expect(getValidSubmoduleConfigs([mockConfig({ [param]: '123' })])[0].storage[param]).to.equal(123);
        });

        it('should log a warning when not a number', () => {
          expect(getValidSubmoduleConfigs([mockConfig({ [param]: 'garbage' })])[0].storage[param]).to.not.exist;
          sinon.assert.called(utils.logWarn);
        });

        it('should be left untouched when not specified', () => {
          expect(getValidSubmoduleConfigs([mockConfig()])[0].storage[param]).to.not.exist;
          sinon.assert.notCalled(utils.logWarn);
        });
      });
    });

    describe('serverSet parameter', () => {
      [true, false].forEach(value => {
        it(`should accept ${value}`, () => {
          expect(getValidSubmoduleConfigs([mockConfig({ serverSet: value })])[0].storage.serverSet).to.equal(value);
          sinon.assert.notCalled(utils.logWarn);
        });
      });

      it('should log a warning and be ignored when not a boolean', () => {
        expect(getValidSubmoduleConfigs([mockConfig({ serverSet: 'true' })])[0].storage.serverSet).to.not.exist;
        sinon.assert.called(utils.logWarn);
      });
    });
  });

  describe('Decorate Ad Units', function () {
    beforeEach(function () {
      // reset mockGpt so nothing else interferes
      mockGpt.disable();
      mockGpt.enable();
      eraseCookie('pubcid');
      coreStorage.setCookie('pubcid_alt', 'altpubcid200000', (new Date(Date.now() + 20000).toUTCString()));
      sinon.spy(coreStorage, 'setCookie');
      sinon.stub(utils, 'logWarn');
    });

    afterEach(function () {
      mockGpt.enable();
      requestBids.removeAll();
      config.resetConfig();
      coreStorage.setCookie.restore();
      utils.logWarn.restore();
    });

    after(function () {
      eraseCookie('pubcid');
      eraseCookie('pubcid_alt');
    });

    function getGlobalEids() {
      const ortb2Fragments = { global: {} };
      return expectImmediateBidHook(sinon.stub(), { ortb2Fragments }).then(() => ortb2Fragments.global.user?.ext?.eids);
    }

    it('Check same cookie behavior', async function () {
      let pubcid = coreStorage.getCookie('pubcid');
      expect(pubcid).to.be.null; // there should be no cookie initially

      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      config.setConfig(getConfigMock(['pubCommonId', 'pubcid', 'cookie']));
      const eids1 = await getGlobalEids();
      pubcid = coreStorage.getCookie('pubcid'); // cookies is created after requestbidHook
      expect(eids1).to.eql([
        {
          source: 'pubcid.org',
          uids: [{ id: pubcid, atype: 1 }]
        }
      ]);
      const eids2 = await getGlobalEids();
      assert.deepEqual(eids1, eids2);
    });

    it('Check different cookies', async function () {
      // Each auction's id comes from its EIDs rather than from reading the pubcid cookie back, which real Safari
      // doesn't reliably return on the test page.
      const pubcidOf = (eids) => {
        expect(eids).to.have.length(1);
        expect(eids[0].source).to.equal('pubcid.org');
        expect(eids[0].uids).to.have.length(1);
        expect(eids[0].uids[0].atype).to.equal(1);
        expect(eids[0].uids[0].id).to.be.a('string').and.not.be.empty;
        return eids[0].uids[0].id;
      };

      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      config.setConfig(getConfigMock(['pubCommonId', 'pubcid', 'cookie']));

      const pubcid1 = pubcidOf(await getGlobalEids());
      eraseCookie('pubcid'); // erase cookie

      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig(getConfigMock(['pubCommonId', 'pubcid', 'cookie']));

      const pubcid2 = pubcidOf(await getGlobalEids());
      // the erased cookie's id wasn't reused
      expect(pubcid1).to.not.equal(pubcid2);
    });

    it('Use existing cookie', async function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      config.setConfig(getConfigMock(['pubCommonId', 'pubcid_alt', 'cookie']));
      const eids = await getGlobalEids();
      expect(eids).to.eql([{
        source: 'pubcid.org',
        uids: [{ id: 'altpubcid200000', atype: 1 }]
      }]);
    });

    it('Extend cookie', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid_alt', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { extend: true });

      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      config.setConfig(customConfig);

      const eids = await getGlobalEids();
      expect(eids).to.deep.equal([{
        source: 'pubcid.org',
        uids: [{ id: 'altpubcid200000', atype: 1 }]
      }]);
    });

    it('Extend cookie with pixelUrl: getUserIdsAsync resolves once the pixel loads', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid_alt', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { extend: true, pixelUrl: '/any/pubcid/url' });
      // run submodule callbacks right away instead of after the first auction
      customConfig.userSync.auctionDelay = 10;
      const triggerPixel = sinon.stub(utils, 'triggerPixel').callsFake((url, done) => setTimeout(done));
      try {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(customConfig);

        const ids = await Promise.race([
          getGlobal().getUserIdsAsync(),
          new Promise((resolve, reject) => setTimeout(() => reject(new Error('getUserIdsAsync did not resolve')), 1000))
        ]);
        expect(ids).to.eql({ pubcid: 'altpubcid200000' });
        sinon.assert.calledOnce(triggerPixel);
        expect(triggerPixel.firstCall.args[0]).to.include('/any/pubcid/url');
      } finally {
        triggerPixel.restore();
      }
    });

    it('First visit with pixelUrl: the cookie the server sets is not rewritten from script after the pixel', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { pixelUrl: '/any/pubcid/url' });
      // run submodule callbacks right away instead of after the first auction
      customConfig.userSync.auctionDelay = 10;

      // record script writes to document.cookie, and when the pixel fired relative to them
      let proto = Object.getPrototypeOf(document);
      while (proto && !Object.getOwnPropertyDescriptor(proto, 'cookie')) proto = Object.getPrototypeOf(proto);
      const nativeCookie = Object.getOwnPropertyDescriptor(proto, 'cookie');
      const scriptWrites = [];
      let writesBeforePixel = null;
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get() { return nativeCookie.get.call(document); },
        set(value) {
          scriptWrites.push(value);
          nativeCookie.set.call(document, value);
        }
      });
      // the endpoint sets the cookie from the server, then the pixel loads
      const triggerPixel = sinon.stub(utils, 'triggerPixel').callsFake((url, done) => {
        writesBeforePixel = scriptWrites.length;
        const id = url.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)[0];
        nativeCookie.set.call(document, `pubcid=${id}; path=/`);
        setTimeout(done);
      });
      try {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(customConfig);

        const ids = await Promise.race([
          getGlobal().getUserIdsAsync(),
          new Promise((resolve, reject) => setTimeout(() => reject(new Error('getUserIdsAsync did not resolve')), 1000))
        ]);
        sinon.assert.calledOnce(triggerPixel);
        expect(ids.pubcid).to.be.a('string').and.not.be.empty;
        expect(triggerPixel.firstCall.args[0]).to.include('/any/pubcid/url').and.include(ids.pubcid);
        // getId's id was stored from script before the pixel...
        expect(scriptWrites.slice(0, writesBeforePixel).some(w => w.startsWith('pubcid='))).to.be.true;
        // ...but not again after it
        expect(scriptWrites.slice(writesBeforePixel).filter(w => w.startsWith('pubcid='))).to.eql([]);
      } finally {
        delete document.cookie;
        triggerPixel.restore();
      }
    });

    function userIdsAfterCallbacks() {
      return Promise.race([
        getGlobal().getUserIdsAsync(),
        new Promise((resolve, reject) => setTimeout(() => reject(new Error('getUserIdsAsync did not resolve')), 1000))
      ]);
    }

    function recordCookieWrites() {
      const domain = sharedIdSystemSubmodule.domainOverride?.();
      let proto = Object.getPrototypeOf(document);
      while (proto && !Object.getOwnPropertyDescriptor(proto, 'cookie')) proto = Object.getPrototypeOf(proto);
      const nativeCookie = Object.getOwnPropertyDescriptor(proto, 'cookie');
      const writes = [];
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get() { return nativeCookie.get.call(document); },
        set(value) {
          writes.push(value);
          nativeCookie.set.call(document, value);
        }
      });
      return {
        writes,
        setFromServer: (cookie) => nativeCookie.set.call(document, `${cookie}${domain ? `; domain=${domain}` : ''}`),
        restore: () => { delete document.cookie; }
      };
    }

    it('Returning visit with pixelUrl and extend: an ID the endpoint deleted is dropped', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid_alt', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { extend: true, pixelUrl: '/any/pubcid/url' });
      customConfig.userSync.auctionDelay = 10;
      const triggerPixel = sinon.stub(utils, 'triggerPixel').callsFake((url, done) => {
        eraseCookie('pubcid_alt');
        setTimeout(done);
      });
      const getId = sinon.spy(sharedIdSystemSubmodule, 'getId');
      const extendId = sinon.spy(sharedIdSystemSubmodule, 'extendId');
      try {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        // a consent hash matching the current one, so that the stored ID is extended rather than fetched again
        coreStorage.setCookie('pubcid_alt_cst', getConsentHash(), (new Date(Date.now() + 20000)).toUTCString(), undefined, sharedIdSystemSubmodule.domainOverride?.());
        config.setConfig(customConfig);
        expect(await userIdsAfterCallbacks()).to.eql({});
        sinon.assert.calledOnce(extendId);
        sinon.assert.notCalled(getId);
        sinon.assert.calledOnce(triggerPixel);
        expect(await getGlobalEids() ?? []).to.eql([]);
        expect(coreStorage.getCookie('pubcid_alt')).to.not.be.ok;
        expect(coreStorage.getCookie('pubcid_alt_cst')).to.not.be.ok;
      } finally {
        triggerPixel.restore();
        getId.restore();
        extendId.restore();
        eraseCookie('pubcid_alt_cst');
      }
    });

    it('Returning visit with pixelUrl that runs getId again: the stored ID is not rewritten from script', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { pixelUrl: '/any/pubcid/url' });
      customConfig.userSync.auctionDelay = 10;
      // without a stored consent hash, getId runs rather than extendId
      eraseCookie('pubcid_cst');
      const cookies = recordCookieWrites();
      cookies.setFromServer('pubcid=server-set-id; path=/');
      const triggerPixel = sinon.stub(utils, 'triggerPixel').callsFake((url, done) => setTimeout(done));
      const getId = sinon.spy(sharedIdSystemSubmodule, 'getId');
      try {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(customConfig);
        expect(await userIdsAfterCallbacks()).to.eql({ pubcid: 'server-set-id' });
        sinon.assert.calledOnce(getId);
        sinon.assert.calledOnce(triggerPixel);
        expect(cookies.writes.filter(w => w.startsWith('pubcid='))).to.eql([]);
        expect(cookies.writes.some(w => w.startsWith('pubcid_cst='))).to.be.true;
      } finally {
        cookies.restore();
        triggerPixel.restore();
        getId.restore();
        eraseCookie('pubcid_cst');
      }
    });

    it('First visit with pixelUrl: an ID the endpoint restored is adopted without being rewritten from script', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { pixelUrl: '/any/pubcid/url' });
      customConfig.userSync.auctionDelay = 10;
      const cookies = recordCookieWrites();
      let writesBeforePixel = null;
      const triggerPixel = sinon.stub(utils, 'triggerPixel').callsFake((url, done) => {
        writesBeforePixel = cookies.writes.length;
        cookies.setFromServer('pubcid=restored-by-server; path=/');
        setTimeout(done);
      });
      try {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(customConfig);
        expect(await userIdsAfterCallbacks()).to.eql({ pubcid: 'restored-by-server' });
        expect(cookies.writes.slice(writesBeforePixel).filter(w => w.startsWith('pubcid='))).to.eql([]);
        // the consent hash is still recorded, so the next page view doesn't run getId again
        expect(cookies.writes.slice(writesBeforePixel).some(w => w.startsWith('pubcid_cst='))).to.be.true;
      } finally {
        cookies.restore();
        triggerPixel.restore();
        eraseCookie('pubcid_cst');
      }
    });

    it('First visit with pixelUrl and create: false: the ID the endpoint sets is adopted without being rewritten from script', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { pixelUrl: '/any/pubcid/url', create: false });
      customConfig.userSync.auctionDelay = 10;
      const cookies = recordCookieWrites();
      const triggerPixel = sinon.stub(utils, 'triggerPixel').callsFake((url, done) => {
        cookies.setFromServer('pubcid=server-generated-id; path=/');
        setTimeout(done);
      });
      try {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(customConfig);
        expect(await userIdsAfterCallbacks()).to.eql({ pubcid: 'server-generated-id' });
        expect(cookies.writes.filter(w => w.startsWith('pubcid='))).to.eql([]);
      } finally {
        cookies.restore();
        triggerPixel.restore();
        eraseCookie('pubcid_cst');
      }
    });

    it('First visit with pixelUrl: an ID the endpoint deleted is dropped', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { pixelUrl: '/any/pubcid/url' });
      customConfig.userSync.auctionDelay = 10;
      const triggerPixel = sinon.stub(utils, 'triggerPixel').callsFake((url, done) => {
        eraseCookie('pubcid');
        setTimeout(done);
      });
      try {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(customConfig);
        expect(await userIdsAfterCallbacks()).to.eql({});
        sinon.assert.calledOnce(triggerPixel);
        expect(coreStorage.getCookie('pubcid')).to.not.be.ok;
        expect(coreStorage.getCookie('pubcid_cst')).to.not.be.ok;
      } finally {
        triggerPixel.restore();
        eraseCookie('pubcid_cst');
      }
    });

    it('pixelUrl without storage: the ID getId provides is kept after the pixel', async function () {
      const triggerPixel = sinon.stub(utils, 'triggerPixel').callsFake((url, done) => setTimeout(done));
      try {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'pubCommonId', params: { pixelUrl: '/any/pubcid/url' } }]
          }
        });
        const ids = await userIdsAfterCallbacks();
        sinon.assert.calledOnce(triggerPixel);
        expect(ids.pubcid).to.be.a('string').and.not.be.empty;
        expect(triggerPixel.firstCall.args[0]).to.include(ids.pubcid);
      } finally {
        triggerPixel.restore();
      }
    });

    it('Disable auto create', async function () {
      let customConfig = getConfigMock(['pubCommonId', 'pubcid', 'cookie']);
      customConfig = addConfig(customConfig, 'params', { create: false });

      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      config.setConfig(customConfig);
      const eids = await getGlobalEids();
      expect(eids).to.not.exist;
    });

    describe('createEidsArray', () => {
      beforeEach(() => {
        init(config);
        setSubmoduleRegistry([
          createMockIdSubmodule('mockId1', null, null,
            { 'mockId1': { source: 'mock1source', atype: 1 } }),
          createMockIdSubmodule('mockId2v1', null, null,
            { 'mockId2v1': { source: 'mock2source', atype: 2, getEidExt: () => ({ v: 1 }) } }),
          createMockIdSubmodule('mockId2v2', null, null,
            { 'mockId2v2': { source: 'mock2source', atype: 2, getEidExt: () => ({ v: 2 }) } }),
          createMockIdSubmodule('mockId2v3', null, null, {
            'mockId2v3'(ids) {
              return {
                source: 'mock2source',
                inserter: 'ins',
                ext: { v: 2 },
                uids: ids.map(id => ({ id, atype: 2 }))
              };
            }
          }),
          createMockIdSubmodule('mockId2v4', null, null, {
            'mockId2v4'(ids) {
              return ids.map(id => ({
                uids: [{ id, atype: 0 }],
                source: 'mock2source',
                inserter: 'ins',
                ext: { v: 2 }
              }));
            }
          })
        ]);
      });

      it('should filter out non-string uid returned by generator functions', () => {
        const eids = createEidsArray({
          mockId2v3: [null, 'id1', 123],
        });
        expect(eids[0].uids).to.eql([
          {
            atype: 2,
            id: 'id1'
          }
        ]);
      });

      it('should not alter values returned by adapters', () => {
        let eid = {
          source: 'someid.org',
          uids: [{ id: 'id-1' }]
        };
        const config = new Map([
          ['someId', function () {
            return eid;
          }]
        ]);
        const userid = {
          someId: 'id-1',
          pubProvidedId: [{
            source: 'someid.org',
            uids: [{ id: 'id-2' }]
          }],
        };
        createEidsArray(userid, config);
        const allEids = createEidsArray(userid, config);
        expect(allEids).to.eql([
          {
            source: 'someid.org',
            uids: [{ id: 'id-1' }, { id: 'id-2' }]
          }
        ]);
        expect(eid.uids).to.eql([{ 'id': 'id-1' }]);
      });

      it('should filter out entire EID if none of the uids are strings', () => {
        const eids = createEidsArray({
          mockId2v3: [null],
        });
        expect(eids).to.eql([]);
      });

      it('should group UIDs by everything except uid', () => {
        const eids = createEidsArray({
          mockId1: ['mock-1-1', 'mock-1-2'],
          mockId2v1: ['mock-2-1', 'mock-2-2'],
          mockId2v2: ['mock-2-1', 'mock-2-2'],
          mockId2v3: ['mock-2-1', 'mock-2-2']
        });
        expect(eids).to.eql([
          {
            source: 'mock1source',
            uids: [
              {
                id: 'mock-1-1',
                atype: 1,
              },
              {
                id: 'mock-1-2',
                atype: 1,
              }
            ]
          },
          {
            source: 'mock2source',
            ext: {
              v: 1
            },
            uids: [
              {
                id: 'mock-2-1',
                atype: 2,
              },
              {
                id: 'mock-2-2',
                atype: 2,
              }
            ]
          },
          {
            source: 'mock2source',
            ext: {
              v: 2
            },
            uids: [
              {
                id: 'mock-2-1',
                atype: 2,
              },
              {
                id: 'mock-2-2',
                atype: 2,
              }
            ]
          },
          {
            source: 'mock2source',
            inserter: 'ins',
            ext: { v: 2 },
            uids: [
              {
                id: 'mock-2-1',
                atype: 2,
              },
              {
                id: 'mock-2-2',
                atype: 2,
              }
            ]
          }
        ]);
      });

      it('should group matching EIDs regardless of entry order', () => {
        const eids = createEidsArray({
          mockId2v3: ['id1', 'id2'],
          mockId2v4: ['id3']
        });
        expect(eids).to.eql([{
          source: 'mock2source',
          inserter: 'ins',
          uids: [
            {
              id: 'id1',
              atype: 2,
            },
            {
              id: 'id2',
              atype: 2
            },
            {
              id: 'id3',
              atype: 0
            }
          ],
          ext: { v: 2 }
        }]);
      });
      it('when merging with pubCommonId, should not alter its eids', () => {
        const uid = {
          pubProvidedId: [
            {
              source: 'mock1Source',
              uids: [
                { id: 'uid2' }
              ]
            }
          ],
          mockId1: 'uid1',
        };
        const eids = createEidsArray(uid);
        expect(eids).to.have.length(1);
        expect(eids[0].uids.map(u => u.id)).to.have.members(['uid1', 'uid2']);
        expect(uid.pubProvidedId[0].uids).to.eql([{ id: 'uid2' }]);
      });
    });

    it('pbjs.getUserIds', function (done) {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      const ids = { pubcid: '11111' };
      config.setConfig({
        userSync: {
          auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
          userIds: [{
            name: 'pubCommonId', value: ids
          }]
        }
      });
      getGlobal().getUserIdsAsync().then((uids) => {
        expect(uids).to.deep.equal(ids);
        expect(getGlobal().getUserIds()).to.deep.equal(ids);
        done();
      });
    });

    it('initializes submodules added after initial configuration', async function () {
      const firstSubmodule = createMockIdSubmodule('firstId', { id: { firstId: 'first' } });
      const addedSubmodule = createMockIdSubmodule('addedId', { id: { addedId: 'added' } });
      sinon.spy(firstSubmodule, 'getId');
      sinon.spy(addedSubmodule, 'getId');
      init(config);
      setSubmoduleRegistry([firstSubmodule, addedSubmodule]);

      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [{ name: 'firstId' }]
        }
      });
      await getGlobal().getUserIdsAsync();

      config.mergeConfig({
        userSync: {
          userIds: [{ name: 'addedId' }]
        }
      });

      expect(await getGlobal().getUserIdsAsync()).to.deep.equal({
        firstId: 'first',
        addedId: 'added'
      });
      sinon.assert.calledOnce(firstSubmodule.getId);
      sinon.assert.calledOnce(addedSubmodule.getId);
    });

    it('uses a stored ID when a submodule is added without autoRefresh', async function () {
      const firstSubmodule = createMockIdSubmodule('firstId', { id: { firstId: 'first' } });
      const addedSubmodule = createMockIdSubmodule('addedId', { id: { addedId: 'fetched' } });
      sinon.spy(addedSubmodule, 'getId');
      init(config);
      setSubmoduleRegistry([firstSubmodule, addedSubmodule]);
      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [{ name: 'firstId' }]
        }
      });
      await getGlobal().getUserIdsAsync();

      const expires = new Date(Date.now() + 10000).toUTCString();
      coreStorage.setCookie('addedId', JSON.stringify({ addedId: 'stored' }), expires);
      coreStorage.setCookie('addedId_cst', getConsentHash(), expires);
      config.mergeConfig({
        userSync: {
          userIds: [{ name: 'addedId', storage: { name: 'addedId', type: 'cookie' } }]
        }
      });

      expect(await getGlobal().getUserIdsAsync()).to.include({ addedId: 'stored' });
      sinon.assert.notCalled(addedSubmodule.getId);
      coreStorage.setCookie('addedId', '', EXPIRED_COOKIE_DATE);
      coreStorage.setCookie('addedId_cst', '', EXPIRED_COOKIE_DATE);
    });

    it('does not refresh submodules retained from an earlier config when a later config adds others', async function () {
      const retainedSubmodule = createMockIdSubmodule('retainedId', { id: { retainedId: 'retained' } });
      const addedSubmodule = createMockIdSubmodule('addedId', { id: { addedId: 'added' } });
      sinon.spy(retainedSubmodule, 'getId');
      sinon.spy(addedSubmodule, 'getId');
      init(config);
      setSubmoduleRegistry([retainedSubmodule, addedSubmodule]);

      config.setConfig({
        userSync: {
          autoRefresh: true,
          auctionDelay: 10,
          userIds: [{ name: 'retainedId' }]
        }
      });
      await getGlobal().getUserIdsAsync();

      // retainConfig defaults to true, so 'retainedId' is kept although this config does not list it
      config.setConfig({
        userSync: {
          autoRefresh: true,
          auctionDelay: 10,
          userIds: [{ name: 'addedId' }]
        }
      });

      expect(await getGlobal().getUserIdsAsync()).to.deep.equal({
        retainedId: 'retained',
        addedId: 'added'
      });
      sinon.assert.calledOnce(addedSubmodule.getId);
      sinon.assert.calledOnce(retainedSubmodule.getId);
    });

    it('keeps retained modules when a submodule registers after the config naming it', async function () {
      init(config);
      setSubmoduleRegistry([createMockIdSubmodule('retainedId', { id: { retainedId: 'retained' } })]);
      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [{ name: 'retainedId' }]
        }
      });
      await getGlobal().getUserIdsAsync();

      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [{ name: 'lateId' }]
        }
      });
      attachIdSystem(createMockIdSubmodule('lateId', { id: { lateId: 'late' } }));
      expect(await getGlobal().getUserIdsAsync()).to.deep.equal({ retainedId: 'retained', lateId: 'late' });
    });

    describe('with retainConfig: false', () => {
      function pendingSubmodule(name) {
        const submodule = {
          ...createMockIdSubmodule(name, undefined, undefined, createMockEid(name)),
          getId() {
            return {
              callback(done) {
                submodule.complete = done;
                submodule.resolveStarted();
              }
            };
          }
        };
        submodule.started = new Promise((resolve) => { submodule.resolveStarted = resolve; });
        return submodule;
      }

      afterEach(() => {
        coreStorage.removeDataFromLocalStorage('removedId');
      });

      it('drops the IDs of modules removed from the config', async function () {
        init(config);
        setSubmoduleRegistry([
          createMockIdSubmodule('keptId', { id: { keptId: 'kept' } }, undefined, createMockEid('keptId')),
          createMockIdSubmodule('removedId', { id: { removedId: 'removed' } }, undefined, createMockEid('removedId'))
        ]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'keptId' }, { name: 'removedId' }]
          }
        });
        expect(await getGlobal().getUserIdsAsync()).to.deep.equal({ keptId: 'kept', removedId: 'removed' });

        config.setConfig({
          userSync: {
            retainConfig: false,
            auctionDelay: 10,
            userIds: [{ name: 'keptId' }]
          }
        });
        expect(getGlobal().getUserIds()).to.deep.equal({ keptId: 'kept' });
        expect(await getGlobal().getUserIdsAsync()).to.deep.equal({ keptId: 'kept' });
        expect(getGlobal().getUserIdsAsEids().map(eid => eid.source)).to.deep.equal(['keptIdSource']);
      });

      it('ignores a callback of a removed module that completes later', async function () {
        const removedSubmodule = pendingSubmodule('removedId');
        init(config);
        setSubmoduleRegistry([
          createMockIdSubmodule('keptId', { id: { keptId: 'kept' } }, undefined, createMockEid('keptId')),
          removedSubmodule
        ]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'keptId' }, { name: 'removedId', storage: { name: 'removedId', type: 'html5' } }]
          }
        });
        await removedSubmodule.started;

        config.setConfig({
          userSync: {
            retainConfig: false,
            auctionDelay: 10,
            userIds: [{ name: 'keptId' }]
          }
        });
        removedSubmodule.complete({ removedId: 'late' });
        expect(await getGlobal().getUserIdsAsync()).to.deep.equal({ keptId: 'kept' });
        expect(getGlobal().getUserIdsAsEids().map(eid => eid.source)).to.deep.equal(['keptIdSource']);
        expect(coreStorage.getDataFromLocalStorage('removedId')).to.not.exist;
      });

      it('releases an auction waiting on a removed module only with the IDs of the config that replaced it', async function () {
        const removedSubmodule = pendingSubmodule('removedId');
        init(config);
        setSubmoduleRegistry([
          removedSubmodule,
          createMockIdSubmodule('replacementId', { id: { replacementId: 'replacement' } }, undefined, createMockEid('replacementId'))
        ]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'removedId' }]
          }
        });
        await removedSubmodule.started;

        const next = sinon.stub();
        const ortb2Fragments = { global: {}, bidder: {} };
        startAuctionHook(next, { ortb2Fragments }, { mkDelay: () => new Promise(() => null) });
        config.setConfig({
          userSync: {
            retainConfig: false,
            auctionDelay: 10,
            userIds: [{ name: 'replacementId' }]
          }
        });
        await getGlobal().getUserIdsAsync();
        await clearStack();
        sinon.assert.calledOnce(next);
        expect(ortb2Fragments.global.user?.ext?.eids?.map(eid => eid.source)).to.deep.equal(['replacementIdSource']);
      });

      it('drops every ID when the config lists no modules', async function () {
        init(config);
        setSubmoduleRegistry([createMockIdSubmodule('removedId', { id: { removedId: 'removed' } }, undefined, createMockEid('removedId'))]);
        config.setConfig({ userSync: { auctionDelay: 10, userIds: [{ name: 'removedId' }] } });
        expect(await getGlobal().getUserIdsAsync()).to.deep.equal({ removedId: 'removed' });

        config.setConfig({ userSync: { retainConfig: false, auctionDelay: 10, userIds: [] } });
        expect(getGlobal().getUserIds()).to.deep.equal({});
        expect(getGlobal().getUserIdsAsEids()).to.deep.equal([]);
      });

      it('settles a pending getUserIdsAsync when the config lists no modules', async function () {
        const removedSubmodule = pendingSubmodule('removedId');
        init(config);
        setSubmoduleRegistry([removedSubmodule]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'removedId', storage: { name: 'removedId', type: 'html5' } }]
          }
        });
        await removedSubmodule.started;
        const pending = getGlobal().getUserIdsAsync();

        config.setConfig({ userSync: { retainConfig: false, auctionDelay: 10, userIds: [] } });
        const result = await Promise.race([
          pending,
          new Promise((resolve, reject) => setTimeout(() => reject(new Error('getUserIdsAsync did not settle')), 1000))
        ]);
        expect(result).to.deep.equal({});
        removedSubmodule.complete({ removedId: 'late' });
        expect(coreStorage.getDataFromLocalStorage('removedId')).to.not.exist;
      });

      it('calls getId once for a module added back while a refresh of all modules is pending', async function () {
        const readdedSubmodule = createMockIdSubmodule('readdedId', { id: { readdedId: 'readded' } });
        sinon.spy(readdedSubmodule, 'getId');
        init(config);
        setSubmoduleRegistry([readdedSubmodule]);
        config.setConfig({ userSync: { auctionDelay: 10, userIds: [{ name: 'readdedId' }] } });
        await getGlobal().getUserIdsAsync();

        config.setConfig({ userSync: { retainConfig: false, auctionDelay: 10, userIds: [] } });
        readdedSubmodule.getId.resetHistory();
        const refreshed = getGlobal().refreshUserIds();
        config.setConfig({ userSync: { auctionDelay: 10, userIds: [{ name: 'readdedId' }] } });
        await refreshed;
        expect(await getGlobal().getUserIdsAsync()).to.deep.equal({ readdedId: 'readded' });
        sinon.assert.calledOnce(readdedSubmodule.getId);
      });
    });

    it('pbjs.getUserIds(Async) should prioritize user ids according to config available to core', () => {
      init(config);

      setSubmoduleRegistry([
        createMockIdSubmodule('mockId1Module', { id: { mockId1: 'mockId1_value' } }),
        createMockIdSubmodule('mockId2Module', { id: { mockId2: 'mockId2_value', mockId3: 'mockId3_value_from_mockId2Module' } }),
        createMockIdSubmodule('mockId3Module', { id: { mockId1: 'mockId1_value_from_mockId3Module', mockId2: 'mockId2_value_from_mockId3Module', mockId3: 'mockId3_value', mockId4: 'mockId4_value_from_mockId3Module' } }),
        createMockIdSubmodule('mockId4Module', { id: { mockId4: 'mockId4_value' } })
      ]);

      config.setConfig({
        userSync: {
          idPriority: {
            mockId1: ['mockId3Module', 'mockId1Module'],
            mockId4: ['mockId4Module', 'mockId3Module']
          },
          auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' },
            { name: 'mockId4Module' }
          ]
        }
      });

      return getGlobal().getUserIdsAsync().then((uids) => {
        expect(uids['mockId1']).to.deep.equal('mockId1_value_from_mockId3Module');
        expect(uids['mockId2']).to.deep.equal('mockId2_value');
        expect(uids['mockId3']).to.deep.equal('mockId3_value_from_mockId2Module');
        expect(uids['mockId4']).to.deep.equal('mockId4_value');
      });
    });

    it('pbjs.getUserIds(Async) should prioritize user ids according to config available to core when config uses aliases', () => {
      init(config);

      setSubmoduleRegistry([
        createMockIdSubmodule('mockId1Module', { id: { mockId1: 'mockId1_value' } }),
        createMockIdSubmodule('mockId2Module', { id: { mockId2: 'mockId2_value', mockId3: 'mockId3_value_from_mockId2Module' } }, 'mockId2Module_alias'),
        createMockIdSubmodule('mockId3Module', { id: { mockId1: 'mockId1_value_from_mockId3Module', mockId2: 'mockId2_value_from_mockId3Module', mockId3: 'mockId3_value', mockId4: 'mockId4_value_from_mockId3Module' } }, 'mockId3Module_alias'),
        createMockIdSubmodule('mockId4Module', { id: { mockId4: 'mockId4_value' } })
      ]);

      config.setConfig({
        userSync: {
          idPriority: {
            mockId1: ['mockId3Module_alias', 'mockId1Module'],
            mockId4: ['mockId4Module', 'mockId3Module']
          },
          auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' },
            { name: 'mockId4Module' }
          ]
        }
      });

      return getGlobal().getUserIdsAsync().then((uids) => {
        expect(uids['mockId1']).to.deep.equal('mockId1_value_from_mockId3Module');
        expect(uids['mockId2']).to.deep.equal('mockId2_value');
        expect(uids['mockId3']).to.deep.equal('mockId3_value_from_mockId2Module');
        expect(uids['mockId4']).to.deep.equal('mockId4_value');
      });
    });

    it('pbjs.getUserIds(Async) should prioritize user ids according to config available to core when called multiple times', () => {
      init(config);

      setSubmoduleRegistry([
        createMockIdSubmodule('mockId1Module', { id: { mockId1: 'mockId1_value', mockId2: 'mockId2_value_from_mockId1Module' } }),
        createMockIdSubmodule('mockId2Module', { id: { mockId1: 'mockId1_value_from_mockId2Module', mockId2: 'mockId2_value' } }),
      ]);

      config.setConfig({
        userSync: {
          idPriority: {
            mockId1: ['mockId2Module', 'mockId1Module'],
            mockId2: ['mockId1Module', 'mockId2Module']
          },
          auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' }
          ]
        }
      });

      return getGlobal().getUserIdsAsync().then((uidsFirstRequest) => {
        getGlobal().getUserIdsAsync().then((uidsSecondRequest) => {
          expect(uidsFirstRequest['mockId1']).to.deep.equal('mockId1_value_from_mockId2Module');
          expect(uidsFirstRequest['mockId2']).to.deep.equal('mockId2_value_from_mockId1Module');
          expect(uidsFirstRequest).to.deep.equal(uidsSecondRequest);
        });
      });
    });

    it('pbjs.getUserIds(Async) with priority config but no collision', () => {
      init(config);

      setSubmoduleRegistry([
        createMockIdSubmodule('mockId1Module', { id: { mockId1: 'mockId1_value' } }),
        createMockIdSubmodule('mockId2Module', { id: { mockId2: 'mockId2_value' } }),
        createMockIdSubmodule('mockId3Module', { id: undefined }),
        createMockIdSubmodule('mockId4Module', { id: { mockId4: 'mockId4_value' } })
      ]);

      config.setConfig({
        userSync: {
          idPriority: {
            mockId1: ['mockId3Module', 'mockId1Module'],
            mockId4: ['mockId2Module', 'mockId4Module']
          },
          auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' },
            { name: 'mockId4Module' }
          ]
        }
      });

      return getGlobal().getUserIdsAsync().then((uids) => {
        expect(uids['mockId1']).to.deep.equal('mockId1_value');
        expect(uids['mockId2']).to.deep.equal('mockId2_value');
        expect(uids['mockId3']).to.be.undefined;
        expect(uids['mockId4']).to.deep.equal('mockId4_value');
      });
    });

    it('pbjs.getUserIdsAsEids', function (done) {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      const ids = { 'pubcid': '11111' };
      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [{
            name: 'pubCommonId', value: ids
          }]
        }
      });
      getGlobal().getUserIdsAsync().then((ids) => {
        expect(getGlobal().getUserIdsAsEids()).to.deep.equal(createEidsArray(ids));
        done();
      });
    });

    it('pbjs.getUserIdsAsEids should pass config to eid function', async function () {
      const eidFn = sinon.stub();
      init(config);
      setSubmoduleRegistry([createMockIdSubmodule('mockId', null, null, {
        mockId: eidFn
      })]);
      const moduleConfig = {
        name: 'mockId',
        value: { mockId: 'mockIdValue' },
        some: 'config'
      };
      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [moduleConfig]
        }
      });
      await getGlobal().getUserIdsAsync();
      sinon.assert.calledWith(eidFn, ['mockIdValue'], moduleConfig);
    });

    it('pbjs.getUserIdsAsEids should prioritize user ids according to config available to core', () => {
      init(config);
      setSubmoduleRegistry([
        createMockIdSubmodule('mockId1Module', { id: { uid2: { id: 'uid2_value' } } }, null, createMockEid('uid2')),
        createMockIdSubmodule('mockId2Module', { id: { pubcid: 'pubcid_value', lipb: { lipbid: 'lipbid_value_from_mockId2Module' } } }, null, createMockEid('pubcid')),
        createMockIdSubmodule('mockId3Module', { id: { uid2: { id: 'uid2_value_from_mockId3Module' }, pubcid: 'pubcid_value_from_mockId3Module', lipb: { lipbid: 'lipbid_value' }, merkleId: { id: 'merkleId_value_from_mockId3Module' } } }, null, { ...createMockEid('uid2'), ...createMockEid('merkleId'), ...createMockEid('lipb') }),
        createMockIdSubmodule('mockId4Module', { id: { merkleId: { id: 'merkleId_value' } } }, null, createMockEid('merkleId'))
      ]);
      config.setConfig({
        userSync: {
          idPriority: {
            uid2: ['mockId3Module', 'mockId1Module'],
            merkleId: ['mockId4Module', 'mockId3Module']
          },
          auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' },
            { name: 'mockId4Module' }
          ]
        }
      });

      const ids = {
        'uid2': { id: 'uid2_value_from_mockId3Module' },
        'pubcid': 'pubcid_value',
        'lipb': { lipbid: 'lipbid_value_from_mockId2Module' },
        'merkleId': { id: 'merkleId_value' }
      };

      return getGlobal().getUserIdsAsync().then(() => {
        const eids = getGlobal().getUserIdsAsEids();
        const expected = createEidsArray(ids);
        expect(eids).to.deep.equal(expected);
      });
    });

    it('pbjs.getUserIdsAsEids should prioritize the uid1 according to config available to core', () => {
      init(config);
      setSubmoduleRegistry([
        createMockIdSubmodule('mockId1Module', { id: { tdid: { id: 'uid1_value' } } }, null, UID1_EIDS),
        createMockIdSubmodule('mockId2Module', { id: { tdid: { id: 'uid1Id_value_from_mockId2Module' } } }, null, UID1_EIDS),
        createMockIdSubmodule('mockId3Module', { id: { tdid: { id: 'uid1Id_value_from_mockId3Module' } } }, null, UID1_EIDS)
      ]);
      config.setConfig({
        userSync: {
          idPriority: {
            tdid: ['mockId2Module', 'mockId3Module', 'mockId1Module']
          },
          auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' }
          ]
        }
      });

      const ids = {
        'tdid': { id: 'uid1Id_value_from_mockId2Module' },
      };

      return getGlobal().getUserIdsAsync().then(() => {
        const eids = getGlobal().getUserIdsAsEids();
        const expected = createEidsArray(ids);
        expect(eids).to.deep.equal(expected);
      });
    });

    describe('EID updateConfig', () => {
      function mockSubmod(name, eids) {
        return createMockIdSubmodule(name, null, null, eids);
      }

      it('does not choke if a submod does not provide an eids map', () => {
        setSubmoduleRegistry([
          mockSubmod('mock1'),
          mockSubmod('mock2')
        ]);
        expect(EID_CONFIG.size).to.equal(0);
      });

      it('should merge together submodules\' eid configs', () => {
        setSubmoduleRegistry([
          mockSubmod('mock1', { mock1: { m: 1 } }),
          mockSubmod('mock2', { mock2: { m: 2 } })
        ]);
        expect(EID_CONFIG.get('mock1')).to.eql({ m: 1 });
        expect(EID_CONFIG.get('mock2')).to.eql({ m: 2 });
      });

      it('should respect idPriority', () => {
        config.setConfig({
          userSync: {
            idPriority: {
              m1: ['mod2', 'mod1'],
              m2: ['mod1', 'mod2']
            },
            userIds: [
              { name: 'mod1' },
              { name: 'mod2' },
            ]
          }
        });
        setSubmoduleRegistry([
          mockSubmod('mod1', { m1: { i: 1 }, m2: { i: 2 } }),
          mockSubmod('mod2', { m1: { i: 3 }, m2: { i: 4 } })
        ]);
        expect(EID_CONFIG.get('m1')).to.eql({ i: 3 });
        expect(EID_CONFIG.get('m2')).to.eql({ i: 2 });
      });
    });

    it('should set googletag ppid correctly', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      // before ppid should not be set
      expect(window.googletag._ppid).to.equal(undefined);

      config.setConfig({
        userSync: {
          ppid: 'pubcid.org',
          userIds: [
            { name: 'pubCommonId', value: { 'pubcid': 'pubCommon-id-value-pubCommon-id-value' } },
          ]
        }
      });
      return expectImmediateBidHook(() => {}, { adUnits }).then(() => {
        // ppid should have been set without dashes and stuff
        expect(window.googletag._ppid).to.equal('pubCommonidvaluepubCommonidvalue');
      });
    });

    it('should set googletag ppid correctly when prioritized according to config available to core', () => {
      init(config);
      setSubmoduleRegistry([
        // some of the ids are padded to have length >= 32 characters
        createMockIdSubmodule('mockId1Module', { id: { uid2: { id: 'uid2_value_7ac66c0f148de9519b8bd264312c4d64' } } }),
        createMockIdSubmodule('mockId2Module', { id: { pubcid: 'pubcid_value_7ac66c0f148de9519b8bd264312c4d64', lipb: { lipbid: 'lipbid_value_from_mockId2Module_7ac66c0f148de9519b8bd264312c4d64' } } }),
        createMockIdSubmodule('mockId3Module', {
          id: {
            uid2: {
              id: 'uid2_value_from_mockId3Module_7ac66c0f148de9519b8bd264312c4d64'
            },
            pubcid: 'pubcid_value_from_mockId3Module_7ac66c0f148de9519b8bd264312c4d64',
            lipb: {
              lipbid: 'lipbid_value_7ac66c0f148de9519b8bd264312c4d64'
            },
            merkleId: {
              id: 'merkleId_value_from_mockId3Module_7ac66c0f148de9519b8bd264312c4d64'
            }
          }
        }, null, {
          uid2: {
            source: 'uidapi.com',
            getValue(data) { return data.id; }
          }
        }),
        createMockIdSubmodule('mockId4Module', { id: { merkleId: { id: 'merkleId_value_7ac66c0f148de9519b8bd264312c4d64' } } })
      ]);

      // before ppid should not be set
      expect(window.googletag._ppid).to.equal(undefined);

      config.setConfig({
        userSync: {
          ppid: 'uidapi.com',
          idPriority: {
            uid2: ['mockId3Module', 'mockId1Module'],
            merkleId: ['mockId4Module', 'mockId3Module']
          },
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' },
            { name: 'mockId4Module' }
          ]
        }
      });

      return expectImmediateBidHook(() => {}, { adUnits }).then(() => {
        expect(window.googletag._ppid).to.equal('uid2valuefrommockId3Module7ac66c0f148de9519b8bd264312c4d64');
      });
    });

    describe('submodule callback', () => {
      const TEST_KEY = 'testKey';

      function setVal(val) {
        if (val) {
          coreStorage.setDataInLocalStorage(TEST_KEY, val);
          coreStorage.setDataInLocalStorage(TEST_KEY + '_exp', '');
        } else {
          coreStorage.removeDataFromLocalStorage(TEST_KEY);
          coreStorage.removeDataFromLocalStorage(TEST_KEY + '_exp');
        }
      }
      afterEach(() => {
        setVal(null);
      });

      it('should be able to re-read ID changes', (done) => {
        setVal(null);
        init(config);
        setSubmoduleRegistry([{
          name: 'mockId',
          getId: function (_1, _2, storedId, handle) {
            expect(storedId).to.not.exist;
            setVal('laterValue');
            return {
              callback() {
                expect(handle.get()).to.eql('laterValue');
                done();
              }
            };
          },
          decode(d) {
            return d;
          }
        }]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [
              {
                name: 'mockId',
                storage: {
                  type: 'html5',
                  name: TEST_KEY
                }
              }
            ]
          }
        });
      });
    });

    describe('getId / extendId handle', () => {
      const TEST_KEY = 'testStorageKey';
      const read = (suffix = '') => coreStorage.getDataFromLocalStorage(TEST_KEY + suffix);

      function reset() {
        ['', '_exp', '_cst', '_last'].forEach(suffix => coreStorage.removeDataFromLocalStorage(TEST_KEY + suffix));
      }

      beforeEach(reset);
      afterEach(reset);

      function run(getId, stored) {
        if (stored) {
          coreStorage.setDataInLocalStorage(TEST_KEY, stored);
          coreStorage.setDataInLocalStorage(TEST_KEY + '_exp', '');
        }
        init(config);
        setSubmoduleRegistry([{
          name: 'mockId',
          getId,
          decode: (value) => ({ mid: value })
        }]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'mockId', storage: { type: 'html5', name: TEST_KEY, expires: 1 } }]
          }
        });
        return getGlobal().getUserIdsAsync();
      }

      async function waitFor(condition) {
        for (let i = 0; i < 100 && !condition(); i++) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      }

      const withCallback = (fn) => (config, consent, storedId, handle) => ({
        callback: (setId) => fn(setId, handle)
      });

      describe('from the callback', () => {
        it('should keep the current ID when setId is empty and storage was not used', async () => {
          const ids = await run(withCallback((setId) => setId()), 'stored');
          expect(ids).to.eql({ mid: 'stored' });
          expect(read()).to.equal('stored');
        });

        it('should drop the ID from memory and storage on remove() and an empty setId', async () => {
          const ids = await run(withCallback((setId, handle) => {
            handle.remove();
            setId();
          }), 'stored');
          expect(ids).to.eql({});
          expect(read()).to.not.exist;
        });

        it('should not store the reported ID after touch(), but renew the bookkeeping', async () => {
          const ids = await run(withCallback((setId, handle) => {
            expect(handle.get()).to.equal('stored');
            handle.touch();
            setId('other');
          }), 'stored');
          expect(ids).to.eql({ mid: 'other' });
          expect(read()).to.equal('stored');
          expect(read('_cst')).to.exist;
          expect(new Date(read('_exp')).getTime()).to.be.greaterThan(Date.now());
        });

        it('should store the value given to set()', async () => {
          const ids = await run(withCallback((setId, handle) => {
            handle.set('newValue');
            setId('newValue');
          }));
          expect(ids).to.eql({ mid: 'newValue' });
          expect(read()).to.equal('newValue');
        });

        it('should complete even when the reported ID cannot be stored', async () => {
          sandbox.stub(utils, 'logError');
          const circular = { id: 'value' };
          circular.self = circular;
          const ids = await Promise.race([
            run(withCallback((setId) => setId(circular))),
            new Promise((resolve, reject) => setTimeout(() => reject(new Error('getUserIdsAsync did not resolve')), 1000))
          ]);
          expect(ids.mid.id).to.equal('value');
          expect(read()).to.not.exist;
          sinon.assert.called(utils.logError);
        });

        it('should ignore storage calls made after setId, but apply later IDs', async () => {
          const ids = await run(withCallback((setId, handle) => {
            setId('fresh');
            handle.remove();
            setId('late');
          }), 'stored');
          expect(ids).to.eql({ mid: 'late' });
          expect(read()).to.equal('late');
          sinon.assert.calledWith(utils.logWarn, sinon.match('ignoring storage remove()'));
        });

        it('should count a submodule that calls setId twice as done once', async () => {
          const OTHER_KEY = TEST_KEY + 'Other';
          let otherSetId;
          try {
            init(config);
            setSubmoduleRegistry([
              {
                name: 'mockId',
                getId: () => ({ callback: (setId) => { setId('first'); setId('second'); } }),
                decode: (value) => ({ mid: value })
              },
              {
                name: 'otherId',
                getId: () => ({ callback: (setId) => { otherSetId = setId; } }),
                decode: (value) => ({ oid: value })
              }
            ]);
            config.setConfig({
              userSync: {
                auctionDelay: 10,
                userIds: [
                  { name: 'mockId', storage: { type: 'html5', name: TEST_KEY, expires: 1 } },
                  { name: 'otherId', storage: { type: 'html5', name: OTHER_KEY, expires: 1 } }
                ]
              }
            });
            let resolved = false;
            const ids = getGlobal().getUserIdsAsync().then((ids) => { resolved = true; return ids; });
            await waitFor(() => otherSetId != null);
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(resolved).to.be.false;
            otherSetId('other');
            expect(await ids).to.eql({ mid: 'second', oid: 'other' });
          } finally {
            ['', '_exp', '_cst', '_last'].forEach(suffix => coreStorage.removeDataFromLocalStorage(OTHER_KEY + suffix));
          }
        });
      });

      describe('from getId itself', () => {
        it('should keep decoding the stored ID when getId returns nothing and storage was not used', async () => {
          const ids = await run(() => undefined, 'stored');
          expect(ids).to.eql({ mid: 'stored' });
        });

        it('should drop the stored ID on remove() and an empty response', async () => {
          const ids = await run((config, consent, storedId, handle) => {
            expect(storedId).to.equal('stored');
            handle.remove();
          }, 'stored');
          expect(ids).to.eql({});
          expect(read()).to.not.exist;
        });

        it('should neither store nor write anything after manage()', async () => {
          const ids = await run((config, consent, storedId, handle) => {
            handle.manage();
            return { id: 'other' };
          }, 'stored');
          expect(ids).to.eql({ mid: 'other' });
          expect(read()).to.equal('stored');
          expect(read('_cst')).to.not.exist;
        });

        it('should clear the ID on manage() and an empty response', async () => {
          const ids = await run((config, consent, storedId, handle) => {
            handle.manage();
          }, 'stored');
          expect(ids).to.eql({});
          expect(read()).to.equal('stored');
        });

        it('should not store the returned ID after touch()', async () => {
          const ids = await run((config, consent, storedId, handle) => {
            handle.touch();
            return { id: 'other' };
          }, 'stored');
          expect(ids).to.eql({ mid: 'other' });
          expect(read()).to.equal('stored');
        });

        it('should give the submodule storage access only', async () => {
          let handle;
          await run((config, consent, storedId, h) => { handle = h; });
          expect(Object.keys(handle).sort()).to.eql(['get', 'manage', 'remove', 'set', 'touch']);
        });
      });

      it('should still pass the stored value getter to the callback', async () => {
        let getter;
        coreStorage.setDataInLocalStorage(TEST_KEY + '_last', 'last-value');
        await run(() => ({ callback: (setId, getStoredValue) => { getter = getStoredValue; setId(); } }), 'stored');
        expect(getter()).to.equal('stored');
        expect(getter('last')).to.equal('last-value');
      });

      it('should not write an html5 expiry on touch() when nothing is stored', async () => {
        const ids = await run(withCallback((setId, handle) => {
          handle.touch();
          setId();
        }));
        expect(ids).to.eql({});
        expect(read('_exp')).to.not.exist;
      });

      it('should read a value-less html5 expiry as nothing stored', async () => {
        coreStorage.setDataInLocalStorage(TEST_KEY + '_exp', new Date(Date.now() + 60000).toUTCString());
        let seen;
        await run(withCallback((setId, handle) => {
          seen = handle.get();
          setId();
        }));
        expect(seen).to.be.undefined;
      });

      it('should not run a callback left by an invocation that a refresh replaced with one returning an ID', async () => {
        const leftover = sinon.stub();
        const getId = sinon.stub();
        getId.onFirstCall().returns({ callback: leftover });
        getId.returns({ id: 'fresh' });
        init(config);
        setSubmoduleRegistry([{ name: 'mockId', getId, decode: (value) => ({ mid: value }) }]);
        config.setConfig({
          userSync: {
            // callbacks wait for the end of an auction, which never comes here
            auctionDelay: 0,
            userIds: [{ name: 'mockId', storage: { type: 'html5', name: TEST_KEY, expires: 1 } }]
          }
        });
        await waitFor(() => getId.called);
        sinon.assert.calledOnce(getId);
        const ids = await Promise.race([
          getGlobal().refreshUserIds(),
          new Promise((resolve, reject) => setTimeout(() => reject(new Error('refreshUserIds did not resolve')), 1000))
        ]);
        expect(ids).to.eql({ mid: 'fresh' });
        sinon.assert.notCalled(leftover);
      });

      it('should ignore an invocation superseded by a refresh', async () => {
        const invocations = [];
        run(withCallback((setId, handle) => {
          invocations.push({ setId, handle });
          if (invocations.length > 1) setId('current');
        }), 'stored');
        await waitFor(() => invocations.length > 0);
        expect(invocations).to.have.length(1);
        expect(await getGlobal().refreshUserIds()).to.eql({ mid: 'current' });
        const [stale] = invocations;
        stale.handle.remove();
        stale.setId('stale');
        expect(read()).to.equal('current');
        expect(getGlobal().getUserIds()).to.eql({ mid: 'current' });
      });
    });

    it('should set PPID when the source needs to call out to the network', () => {
      init(config);
      const callback = sinon.stub();
      setSubmoduleRegistry([{
        name: 'sharedId',
        getId: function () {
          return { callback };
        },
        decode(d) {
          return d;
        },
        eids: {
          pubcid: {
            source: 'pubcid.org',
          }
        }
      }]);
      config.setConfig({
        userSync: {
          ppid: 'pubcid.org',
          auctionDelay: 10,
          userIds: [
            {
              name: 'sharedId',
            }
          ]
        }
      });
      return expectImmediateBidHook(() => {}, { adUnits }).then(() => {
        expect(window.googletag._ppid).to.be.undefined;
        const uid = 'thismustbelongerthan32characters';
        callback.yield({ pubcid: uid });
        expect(window.googletag._ppid).to.equal(uid);
      });
    });

    it('should log a warning if PPID too big or small', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);

      config.setConfig({
        userSync: {
          ppid: 'pubcid.org',
          userIds: [
            { name: 'pubCommonId', value: { 'pubcid': 'pubcommonIdValue' } },
          ]
        }
      });
      // before ppid should not be set
      expect(window.googletag._ppid).to.equal(undefined);
      return expectImmediateBidHook(() => {}, { adUnits }).then(() => {
        // ppid should NOT have been set
        expect(window.googletag._ppid).to.equal(undefined);
        // a warning should have been emmited
        expect(utils.logWarn.args[0][0]).to.exist.and.to.contain("User ID - Googletag Publisher Provided ID for pubcid.org doesn't match the PPID requirements - pubcommonIdValue");
      });
    });

    it('should make PPID available to core', () => {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      const id = 'thishastobelongerthan32characters';
      config.setConfig({
        userSync: {
          ppid: 'pubcid.org',
          userIds: [
            { name: 'pubCommonId', value: { 'pubcid': id } },
          ]
        }
      });
      return getGlobal().refreshUserIds().then(() => {
        expect(getPPID()).to.eql(id);
      });
    });

    it('should make PPID available to core and respect priority', () => {
      init(config);
      setSubmoduleRegistry([
        // some of the ids are padded to have length >= 32 characters
        createMockIdSubmodule('mockId1Module', { id: { uid2: { id: 'uid2_value_7ac66c0f148de9519b8bd264312c4d64' } } }),
        createMockIdSubmodule('mockId2Module', { id: { pubcid: 'pubcid_value_7ac66c0f148de9519b8bd264312c4d64', lipb: { lipbid: 'lipbid_value_from_mockId2Module_7ac66c0f148de9519b8bd264312c4d64' } } }),
        createMockIdSubmodule('mockId3Module', {
          id: {
            uid2: {
              id: 'uid2_value_from_mockId3Module_7ac66c0f148de9519b8bd264312c4d64'
            },
            pubcid: 'pubcid_value_from_mockId3Module_7ac66c0f148de9519b8bd264312c4d64',
            lipb: {
              lipbid: 'lipbid_value_7ac66c0f148de9519b8bd264312c4d64'
            },
            merkleId: {
              id: 'merkleId_value_from_mockId3Module_7ac66c0f148de9519b8bd264312c4d64'
            }
          }
        }, null, {
          uid2: {
            source: 'uidapi.com',
            getValue(data) { return data.id; }
          }
        }),
        createMockIdSubmodule('mockId4Module', { id: { merkleId: { id: 'merkleId_value_7ac66c0f148de9519b8bd264312c4d64' } } })
      ]);

      // before ppid should not be set
      expect(window.googletag._ppid).to.equal(undefined);

      config.setConfig({
        userSync: {
          ppid: 'uidapi.com',
          idPriority: {
            uid2: ['mockId3Module', 'mockId1Module'],
            merkleId: ['mockId4Module', 'mockId3Module']
          },
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' },
            { name: 'mockId4Module' }
          ]
        }
      });

      return getGlobal().refreshUserIds().then(() => {
        expect(getPPID()).to.eql('uid2valuefrommockId3Module7ac66c0f148de9519b8bd264312c4d64');
      });
    });

    describe('refreshing before init is complete', () => {
      const MOCK_ID = { 'MOCKID': '1111' };
      let mockIdCallback;
      let startInit;
      let mockIdSystem;

      beforeEach(() => {
        mockIdCallback = sinon.stub();
        coreStorage.setCookie('MOCKID', '', EXPIRED_COOKIE_DATE);
        mockIdSystem = {
          name: 'mockId',
          decode: function(value) {
            return {
              'mid': value['MOCKID']
            };
          },
          getId: sinon.stub().callsFake(() => {
            return { callback: mockIdCallback };
          })
        };
        startInit = () => {
          init(config);
          setSubmoduleRegistry([mockIdSystem]);
          config.setConfig({
            userSync: {
              auctionDelay: 10,
              userIds: [{
                name: 'mockId',
                storage: { name: 'MOCKID', type: 'cookie' }
              }]
            }
          });
        };
      });

      it('should ignore a callback that completes after a refresh started a newer one', () => {
        startInit();
        const refreshedCallback = sinon.stub();
        return clearStack().then(() => {
          sinon.assert.calledOnce(mockIdCallback); // still pending
          mockIdSystem.getId = sinon.stub().callsFake(() => ({ callback: refreshedCallback }));
          getGlobal().refreshUserIds();
          return clearStack();
        }).then(() => {
          refreshedCallback.callArg(0, { MOCKID: 'fresh' });
          // the first callback completes late, with an older id
          mockIdCallback.callArg(0, { MOCKID: 'stale' });
          return clearStack();
        }).then(() => {
          expect(getGlobal().getUserIds().mid).to.equal('fresh');
          expect(coreStorage.getCookie('MOCKID')).to.include('fresh');
        });
      });

      it('should ignore a callback that completes after a refresh returned an id without a callback', () => {
        startInit();
        return clearStack().then(() => {
          sinon.assert.calledOnce(mockIdCallback); // still pending
          mockIdSystem.getId = sinon.stub().callsFake(() => ({ id: { MOCKID: 'fresh' } }));
          return getGlobal().refreshUserIds().then(clearStack);
        }).then(() => {
          expect(getGlobal().getUserIds().mid).to.equal('fresh');
          // the first callback completes late, with an older id
          mockIdCallback.callArg(0, { MOCKID: 'stale' });
          return clearStack();
        }).then(() => {
          expect(getGlobal().getUserIds().mid).to.equal('fresh');
          expect(coreStorage.getCookie('MOCKID')).to.include('fresh');
        });
      });

      it('should keep a callback in flight when the same config is applied again', () => {
        startInit();
        return clearStack().then(() => {
          config.setConfig({
            userSync: {
              auctionDelay: 10,
              userIds: [{
                name: 'mockId',
                storage: { name: 'MOCKID', type: 'cookie' }
              }]
            }
          });
          mockIdCallback.callArg(0, { MOCKID: 'kept' });
          return clearStack();
        }).then(() => {
          expect(getGlobal().getUserIds().mid).to.equal('kept');
          expect(coreStorage.getCookie('MOCKID')).to.include('kept');
        });
      });

      it('should ignore a callback from before a config update once a refresh supersedes it', () => {
        startInit();
        return clearStack().then(() => {
          // this creates a new submodule container, but the pending callback belongs to the old one
          config.setConfig({
            userSync: {
              auctionDelay: 10,
              userIds: [{
                name: 'mockId',
                storage: { name: 'MOCKID', type: 'cookie' }
              }]
            }
          });
          mockIdSystem.getId = sinon.stub().callsFake(() => ({ id: { MOCKID: 'fresh' } }));
          return getGlobal().refreshUserIds().then(clearStack);
        }).then(() => {
          mockIdCallback.callArg(0, { MOCKID: 'stale' });
          return clearStack();
        }).then(() => {
          expect(getGlobal().getUserIds().mid).to.equal('fresh');
          expect(coreStorage.getCookie('MOCKID')).to.include('fresh');
        });
      });

      it('should not wait on the callback a filtered refresh superseded for the submodule it names', () => {
        startInit();
        const refreshedCallback = sinon.stub();
        let resolved = false;
        return clearStack().then(() => {
          // the original callback never completes
          mockIdSystem.getId = sinon.stub().callsFake(() => ({ callback: refreshedCallback }));
          getGlobal().refreshUserIds({ submoduleNames: ['mockId'] }).then(() => { resolved = true; });
          return clearStack();
        }).then(() => {
          expect(resolved).to.be.false; // the replacement is still pending
          refreshedCallback.callArg(0, { MOCKID: 'fresh' });
          return clearStack();
        }).then(() => {
          expect(resolved).to.be.true;
          expect(getGlobal().getUserIds().mid).to.equal('fresh');
        });
      });

      it('should ignore a callback that completes after the ID system was reinitialized', () => {
        startInit();
        return clearStack().then(() => {
          const lateCallback = mockIdCallback;
          mockIdCallback = sinon.stub();
          startInit();
          lateCallback.callArg(0, { MOCKID: 'stale' });
          return clearStack();
        }).then(() => {
          expect(coreStorage.getCookie('MOCKID')).to.not.be.ok;
        });
      });

      it('should complete the batch when handling an asynchronous callback result throws', () => {
        const logError = sinon.stub(utils, 'logError');
        mockIdSystem.decode = () => { throw new Error('decode failed'); };
        startInit();
        let resolved = false;
        return clearStack().then(() => {
          getGlobal().getUserIdsAsync().then(() => { resolved = true; });
          mockIdCallback.callArg(0, MOCK_ID);
          return clearStack();
        }).then(() => {
          expect(resolved).to.be.true;
          sinon.assert.called(logError);
        }).finally(() => logError.restore());
      });

      ['refreshUserIds', 'getUserIdsAsync'].forEach(method => {
        it(`should still resolve promises returned by ${method}`, () => {
          startInit();
          let result = null;
          getGlobal()[method]().then((val) => { result = val; });
          return clearStack().then(() => {
            expect(result).to.equal(null); // auction has not ended, callback should not have been called
            mockIdCallback.callsFake((cb) => cb(MOCK_ID));
            return getGlobal().refreshUserIds().then(clearStack);
          }).then(() => {
            expect(result).to.deep.equal(getGlobal().getUserIds()); // auction still not over, but refresh was explicitly forced
          });
        });
      });

      describe('consent changes', () => {
        beforeEach(() => {
          consentSandbox.restore();
          allConsent.reset();
          gdprDataHandler.enable();
        });
        it('finishes pending ID initialization with the replacement consent', async () => {
          mockIdCallback.callsFake(cb => cb(MOCK_ID));
          startInit();
          const ids = getGlobal().getUserIdsAsync();
          await clearStack();
          sinon.assert.notCalled(mockIdSystem.getId);
          gdprDataHandler.reset();
          gdprDataHandler.enable();
          gdprDataHandler.setConsentData({ consentString: 'replacement' });
          expect(await ids).to.deep.equal(getGlobal().getUserIds());
          sinon.assert.calledWith(mockIdSystem.getId, sinon.match.any, sinon.match({
            gdpr: { consentString: 'replacement' }
          }));
        });

        it('should not trigger if consent changes before first init', async () => {
          gdprDataHandler.setConsentData({ 'consentString': 'first' });
          startInit();
          gdprDataHandler.setConsentData({ 'consentString': 'second' });
          await clearStack();
          sinon.assert.calledWith(mockIdSystem.getId, sinon.match.any, sinon.match({
            gdpr: {
              consentString: 'second'
            }
          }));
          sinon.assert.calledOnce(mockIdSystem.getId);
        });

        it('should trigger if consent changes after first init', async () => {
          startInit();
          mockIdCallback.callsFake((cb) => cb({ 'MOCKID': gdprDataHandler.getConsentData().consentString }));
          gdprDataHandler.setConsentData({ 'consentString': 'first' });
          await clearStack();
          sinon.assert.calledWith(mockIdSystem.getId, sinon.match.any, sinon.match({
            gdpr: {
              consentString: 'first'
            }
          }));
          const userIds = getGlobal().getUserIdsAsync();
          gdprDataHandler.setConsentData({ 'consentString': 'second' });
          await clearStack();
          sinon.assert.calledWith(mockIdSystem.getId, sinon.match.any, sinon.match({
            gdpr: {
              consentString: 'second'
            }
          }));
          const resolvedUserIds = await userIds;
          expect(resolvedUserIds).to.eql({
            mid: 'second'
          });
        });
      });

      describe('when storage access changes after init', () => {
        let allowStorage, unregisterRule;
        beforeEach(() => {
          unregisterRule = registerActivityControl(ACTIVITY_ACCESS_DEVICE, 'testStorageAccess', (params) => {
            if (params[ACTIVITY_PARAM_COMPONENT_TYPE] === MODULE_TYPE_UID && !allowStorage) {
              return { allow: false };
            }
          });
          mockIdCallback.callsFake((cb) => cb(MOCK_ID));
        });
        afterEach(() => {
          unregisterRule();
        });

        function expectNoId() {
          sinon.assert.notCalled(mockIdSystem.getId);
          expect(getGlobal().getUserIds()).to.eql({});
        }

        function expectId() {
          sinon.assert.calledOnce(mockIdSystem.getId);
          expect(mockIdSystem.getId.getCall(0).args[0].enabledStorageTypes).to.eql(['cookie']);
          expect(getGlobal().getUserIds()).to.eql({ mid: '1111' });
          expect(coreStorage.getCookie('MOCKID')).to.include('1111');
        }

        it('should fetch IDs on refreshUserIds once access is granted', async () => {
          allowStorage = false;
          startInit();
          await clearStack();
          expectNoId();
          allowStorage = true;
          await getGlobal().refreshUserIds();
          expectId();
        });

        it('should fetch IDs on a consent change that grants access', async () => {
          consentSandbox.restore();
          allConsent.reset();
          gdprDataHandler.enable();
          allowStorage = false;
          gdprDataHandler.setConsentData({ consentString: 'denied' });
          startInit();
          await clearStack();
          expectNoId();
          allowStorage = true;
          gdprDataHandler.setConsentData({ consentString: 'granted' });
          await clearStack();
          expectId();
        });

        it('should drop IDs, and leave storage alone, on a refresh after access is revoked', async () => {
          allowStorage = true;
          startInit();
          await clearStack();
          expectId();
          allowStorage = false;
          await getGlobal().refreshUserIds();
          sinon.assert.calledOnce(mockIdSystem.getId);
          expect(getGlobal().getUserIds()).to.eql({});
          allowStorage = true;
          expect(coreStorage.getCookie('MOCKID')).to.include('1111');
        });

        it('should still delete stored IDs on requestDataDeletion after access is revoked', async () => {
          allowStorage = true;
          startInit();
          await clearStack();
          expectId();
          allowStorage = false;
          await getGlobal().refreshUserIds();
          requestDataDeletion(sinon.stub());
          expect(coreStorage.getCookie('MOCKID')).to.not.exist;
        });

        it('should ignore a callback that completes after access is revoked', async () => {
          allowStorage = true;
          mockIdCallback.reset();
          startInit();
          await clearStack();
          sinon.assert.calledOnce(mockIdCallback);
          allowStorage = false;
          await getGlobal().refreshUserIds();
          mockIdCallback.callArg(0, MOCK_ID);
          await clearStack();
          expect(getGlobal().getUserIds()).to.eql({});
        });
      });

      it('should not stop auctions', (done) => {
        // simulate an infinite `auctionDelay`; refreshing should still allow the auction to continue
        // as soon as ID submodules have completed init
        startInit();
        startAuctionHook(() => {
          done();
        }, { adUnits: [getAdUnitMock()] }, { mkDelay: delay() }); // the auction delay never times out, so only the IDs can start the auction
        getGlobal().refreshUserIds();
        clearStack().then(() => {
          // simulate init complete
          mockIdCallback.callArg(0, { id: { MOCKID: '1111' } });
        });
      });

      it('should not release the auction when a filtered refresh cancels a pending submodule', () => {
        // A refresh filtered by `submoduleNames` cancels the in-flight init and replaces
        // it with a chain scoped to the named submodules. Submodules it did not name may
        // still be fetching, and the auction must keep waiting for them.
        startInit();
        let auctionStarted = false;
        // `mkDelay`, not `delay`: with the real one the 10ms `auctionDelay` timer wins
        // the race on a slow browser and releases the auction before the assertion.
        startAuctionHook(() => {
          auctionStarted = true;
        }, { adUnits: [getAdUnitMock()] }, { mkDelay: delay() });
        return clearStack().then(() => {
          // init has passed consent by now, so `initialized` is set and the refresh
          // takes the cancel path; mockId's callback is still outstanding.
          getGlobal().refreshUserIds({ submoduleNames: ['someOtherModule'] });
          return clearStack();
        }).then(() => {
          expect(auctionStarted).to.be.false;
          mockIdCallback.callArg(0, { id: { MOCKID: '1111' } });
          return clearStack();
        }).then(() => {
          expect(auctionStarted).to.be.true;
        });
      });

      it('should not keep waiting on a callback the refresh superseded without a new one', () => {
        // mockId's first init leaves a callback outstanding that never fires. An
        // unfiltered refresh whose getId returns an id and no callback supersedes
        // that work, so `getUserIdsAsync` must stop waiting on the abandoned one:
        // this is the escape from a stuck initialization that a forced refresh has
        // always provided.
        startInit();
        let resolved = false;
        return clearStack().then(() => {
          mockIdSystem.getId = sinon.stub().callsFake(() => ({ id: { MOCKID: '2222' } }));
          getGlobal().getUserIdsAsync().then(() => { resolved = true; });
          return getGlobal().refreshUserIds().then(clearStack);
        }).then(() => {
          expect(resolved).to.be.true;
          expect(getGlobal().getUserIds()).to.deep.equal({ mid: '2222' });
        });
      });

      it('should still escape a stuck initialization through an unfiltered refresh', () => {
        // mockId's callback never fires. An unfiltered refresh supersedes everything,
        // so it must not inherit that wait: this is the escape hatch a forced refresh
        // has always provided, and only the filtered path is being changed here.
        startInit();
        let resolved = false;
        return clearStack().then(() => {
          mockIdSystem.getId = sinon.stub().callsFake(() => ({ id: { MOCKID: '2222' } }));
          getGlobal().getUserIdsAsync().then(() => { resolved = true; });
          return getGlobal().refreshUserIds().then(clearStack);
        }).then(() => {
          expect(resolved).to.be.true;
          expect(getGlobal().getUserIds()).to.deep.equal({ mid: '2222' });
        });
      });

      describe('with a second submodule', () => {
        let otherIdCallback;
        let otherIdSystem;
        let startBoth;

        beforeEach(() => {
          otherIdCallback = sinon.stub();
          coreStorage.setCookie('OTHERID', '', EXPIRED_COOKIE_DATE);
          otherIdSystem = {
            name: 'otherId',
            decode: (value) => ({ 'oid': value['OTHERID'] }),
            getId: sinon.stub().callsFake(() => ({ callback: otherIdCallback }))
          };
          startBoth = () => {
            init(config);
            setSubmoduleRegistry([mockIdSystem, otherIdSystem]);
            config.setConfig({
              userSync: {
                auctionDelay: 10,
                userIds: [
                  { name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' } },
                  { name: 'otherId', storage: { name: 'OTHERID', type: 'cookie' } }
                ]
              }
            });
          };
        });

        it('should wait for a batch started by an earlier filtered refresh', () => {
          // Two filtered refreshes back to back. The second must not resolve while the
          // callback the first one started is still outstanding, so the batch has to be
          // registered when the refresh is issued rather than when its chain runs.
          startBoth();
          const refreshedMockCallback = sinon.stub();
          let resolved = false;
          return clearStack().then(() => {
            mockIdCallback.callArg(0, { MOCKID: 'first' });
            otherIdCallback.callArg(0, { OTHERID: 'first' });
            return clearStack();
          }).then(() => {
            mockIdSystem.getId = sinon.stub().callsFake(() => ({ callback: refreshedMockCallback }));
            otherIdSystem.getId = sinon.stub().callsFake(() => ({ id: { OTHERID: 'other' } }));
            getGlobal().refreshUserIds({ submoduleNames: ['mockId'] });
            getGlobal().refreshUserIds({ submoduleNames: ['otherId'] });
            getGlobal().getUserIdsAsync().then(() => { resolved = true; });
            return clearStack();
          }).then(() => {
            expect(resolved).to.be.false; // mockId's refreshed callback is still pending
            refreshedMockCallback.callArg(0, { MOCKID: '2222' });
            return clearStack();
          }).then(() => {
            expect(resolved).to.be.true;
          });
        });

        it('should wait for the other submodules of a batch, but not for the one a filtered refresh superseded', () => {
          // mockId and otherId start in the same batch; mockId's original callback never completes
          startBoth();
          const refreshedMockCallback = sinon.stub();
          let resolved = false;
          return clearStack().then(() => {
            mockIdSystem.getId = sinon.stub().callsFake(() => ({ callback: refreshedMockCallback }));
            getGlobal().refreshUserIds({ submoduleNames: ['mockId'] }).then(() => { resolved = true; });
            return clearStack();
          }).then(() => {
            refreshedMockCallback.callArg(0, { MOCKID: 'fresh' });
            return clearStack();
          }).then(() => {
            expect(resolved).to.be.false; // otherId is still fetching
            otherIdCallback.callArg(0, { OTHERID: 'other' });
            return clearStack();
          }).then(() => {
            expect(resolved).to.be.true;
            expect(getGlobal().getUserIds()).to.deep.equal({ mid: 'fresh', oid: 'other' });
          });
        });

        it('should not let a superseded refresh register work for a submodule added before it ran', () => {
          // Before the first refresh runs, otherId is configured and a second refresh is requested.
          // The first refresh still runs, and gets a callback from otherId that never completes. The second
          // refresh replaces that callback, so a later refresh of mockId alone must not wait for it.
          const callbacks = { mockId: [], otherId: [] };
          const recordCallback = (name) => sinon.stub().callsFake(() => {
            const cb = sinon.stub();
            callbacks[name].push(cb);
            return { callback: cb };
          });
          init(config);
          setSubmoduleRegistry([mockIdSystem, otherIdSystem]);
          const mockIdConfig = { name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' } };
          config.setConfig({ userSync: { auctionDelay: 10, userIds: [mockIdConfig] } });
          let resolved = false;
          return clearStack().then(() => {
            mockIdCallback.callArg(0, { MOCKID: 'first' });
            return clearStack();
          }).then(() => {
            mockIdSystem.getId = recordCallback('mockId');
            otherIdSystem.getId = recordCallback('otherId');
            getGlobal().refreshUserIds();
            config.setConfig({
              userSync: {
                auctionDelay: 10,
                userIds: [mockIdConfig, { name: 'otherId', storage: { name: 'OTHERID', type: 'cookie' } }]
              }
            });
            getGlobal().refreshUserIds();
            return clearStack();
          }).then(() => {
            // only the latest callback of each submodule ever completes
            callbacks.mockId[callbacks.mockId.length - 1].callArg(0, { MOCKID: 'second' });
            callbacks.otherId[callbacks.otherId.length - 1].callArg(0, { OTHERID: 'second' });
            return clearStack();
          }).then(() => {
            mockIdSystem.getId = sinon.stub().callsFake(() => ({ id: { MOCKID: 'third' } }));
            getGlobal().refreshUserIds({ submoduleNames: ['mockId'] }).then(() => { resolved = true; });
            return clearStack();
          }).then(() => {
            expect(resolved).to.be.true;
          });
        });

        it('should not inherit a stuck batch that an unfiltered refresh superseded', () => {
          // mockId never calls back. An unfiltered refresh escapes it, and a filtered
          // refresh afterwards must not pick the abandoned batch back up.
          startBoth();
          let resolved = false;
          return clearStack().then(() => {
            otherIdCallback.callArg(0, { OTHERID: 'first' });
            mockIdSystem.getId = sinon.stub().callsFake(() => ({ id: { MOCKID: '2222' } }));
            otherIdSystem.getId = sinon.stub().callsFake(() => ({ id: { OTHERID: 'other' } }));
            return getGlobal().refreshUserIds().then(clearStack);
          }).then(() => {
            getGlobal().refreshUserIds({ submoduleNames: ['otherId'] });
            getGlobal().getUserIdsAsync().then(() => { resolved = true; });
            return clearStack();
          }).then(() => {
            expect(resolved).to.be.true;
          });
        });
      });

      it('should continue the auction when init fails', (done) => {
        startInit();
        startAuctionHook(() => {
          done();
        },
        { adUnits: [getAdUnitMock()] },
        {
          mkDelay: delay(), // the auction delay never times out, so only the failed init can start the auction
          getIds: () => Promise.reject(new Error())
        }
        );
      });

      it('should not get stuck when init fails', () => {
        const err = new Error();
        mockIdCallback.callsFake(() => { throw err; });
        startInit();
        return getGlobal().getUserIdsAsync().catch((e) =>
          expect(e).to.equal(err)
        );
      });
    });

    describe('when ID systems throw errors', () => {
      function mockIdSystem(name) {
        return {
          name,
          decode: function(value) {
            return {
              [name]: value
            };
          },
          getId: sinon.stub().callsFake(() => ({ id: name }))
        };
      }
      let id1, id2;
      beforeEach(() => {
        id1 = mockIdSystem('mock1');
        id2 = mockIdSystem('mock2');
        init(config);
        setSubmoduleRegistry([id1, id2]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{
              name: 'mock1',
              storage: { name: 'mock1', type: 'cookie' }
            }, {
              name: 'mock2',
              storage: { name: 'mock2', type: 'cookie' }
            }]
          }
        });
      });
      afterEach(() => {
        config.resetConfig();
      });
      Object.entries({
        'in init': () => id1.getId.callsFake(() => { throw new Error(); }),
        'in callback': () => {
          const mockCallback = sinon.stub().callsFake(() => { throw new Error(); });
          id1.getId.callsFake(() => ({ callback: mockCallback }));
        }
      }).forEach(([t, setup]) => {
        describe(`${t}`, () => {
          beforeEach(setup);
          it('should still retrieve IDs that do not throw', () => {
            return getGlobal().getUserIdsAsync().then((uid) => {
              expect(uid.mock2).to.not.be.undefined;
            });
          });
        });
      });
    });
    it('pbjs.refreshUserIds updates submodules', function(done) {
      const sandbox = sinon.createSandbox();
      const mockIdCallback = sandbox.stub().returns({ id: { 'MOCKID': '1111' } });
      const mockIdSystem = {
        name: 'mockId',
        decode: function(value) {
          return {
            'mid': value['MOCKID']
          };
        },
        getId: mockIdCallback
      };
      init(config);
      setSubmoduleRegistry([mockIdSystem]);

      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [{
            name: 'mockId',
            value: { id: { mockId: '1111' } }
          }]
        }
      });

      getGlobal().getUserIdsAsync().then((uids) => {
        expect(uids.id.mockId).to.equal('1111');
        // update to new config value
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{
              name: 'mockId',
              value: { id: { mockId: '1212' } }
            }]
          }
        });
        getGlobal().refreshUserIds({ submoduleNames: ['mockId'] }).then(() => {
          expect(getGlobal().getUserIds().id.mockId).to.equal('1212');
          done();
        });
      });
    });

    it('pbjs.refreshUserIds updates priority config', () => {
      init(config);

      setSubmoduleRegistry([
        createMockIdSubmodule('mockId1Module', { id: { mockId1: 'mockId1_value' } }),
        createMockIdSubmodule('mockId2Module', { id: { mockId2: 'mockId2_value', mockId3: 'mockId3_value_from_mockId2Module' } }),
        createMockIdSubmodule('mockId3Module', { id: { mockId1: 'mockId1_value_from_mockId3Module', mockId2: 'mockId2_value_from_mockId3Module', mockId3: 'mockId3_value', mockId4: 'mockId4_value_from_mockId3Module' } }),
        createMockIdSubmodule('mockId4Module', { id: { mockId4: 'mockId4_value' } })
      ]);

      config.setConfig({
        userSync: {
          idPriority: {
            mockId1: ['mockId3Module', 'mockId1Module'],
            mockId4: ['mockId4Module', 'mockId3Module']
          },
          auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' },
            { name: 'mockId4Module' }
          ]
        }
      });

      return getGlobal().getUserIdsAsync().then((uids) => {
        expect(uids['mockId1']).to.deep.equal('mockId1_value_from_mockId3Module');
        expect(uids['mockId2']).to.deep.equal('mockId2_value');
        expect(uids['mockId3']).to.deep.equal('mockId3_value_from_mockId2Module');
        expect(uids['mockId4']).to.deep.equal('mockId4_value');

        config.setConfig({
          userSync: {
            idPriority: {
              mockId1: ['mockId1Module', 'mockId3Module'],
              mockId4: ['mockId3Module', 'mockId4Module']
            },
            auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
            userIds: [
              { name: 'mockId1Module' },
              { name: 'mockId2Module' },
              { name: 'mockId3Module' },
              { name: 'mockId4Module' }
            ]
          }
        });

        return getGlobal().getUserIdsAsync().then((uids) => {
          expect(uids['mockId1']).to.deep.equal('mockId1_value');
          expect(uids['mockId2']).to.deep.equal('mockId2_value');
          expect(uids['mockId3']).to.deep.equal('mockId3_value_from_mockId2Module');
          expect(uids['mockId4']).to.deep.equal('mockId4_value_from_mockId3Module');
        });
      });
    });

    it('pbjs.refreshUserIds refreshes single', async function () {
      coreStorage.setCookie('MOCKID', '', EXPIRED_COOKIE_DATE);
      coreStorage.setCookie('refreshedid', '', EXPIRED_COOKIE_DATE);

      const sandbox = sinon.createSandbox();
      const mockIdCallback = sandbox.stub().returns({ id: { 'MOCKID': '1111' } });
      const refreshUserIdsCallback = sandbox.stub();

      const mockIdSystem = {
        name: 'mockId',
        decode: function (value) {
          return {
            'mid': value['MOCKID']
          };
        },
        getId: mockIdCallback
      };

      const refreshedIdCallback = sandbox.stub().returns({ id: { 'REFRESH': '1111' } });

      const refreshedIdSystem = {
        name: 'refreshedId',
        decode: function (value) {
          return {
            'refresh': value['REFRESH']
          };
        },
        getId: refreshedIdCallback
      };

      init(config);
      setSubmoduleRegistry([refreshedIdSystem, mockIdSystem]);

      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [
            {
              name: 'mockId',
              storage: { name: 'MOCKID', type: 'cookie' },
            },
            {
              name: 'refreshedId',
              storage: { name: 'refreshedid', type: 'cookie' },
            }
          ]
        }
      });

      await clearStack();

      return getGlobal().refreshUserIds({ submoduleNames: 'refreshedId' }, refreshUserIdsCallback).then(() => {
        expect(refreshedIdCallback.callCount).to.equal(2);
        expect(mockIdCallback.callCount).to.equal(1);
        expect(refreshUserIdsCallback.callCount).to.equal(1);
      });
    });
  });

  describe('Opt out', function () {
    let mockIdSystem, cfg;
    beforeEach(() => {
      mockIdSystem = {
        name: 'mockId',
        decode: sinon.stub().callsFake(function (value) {
          return {
            'mid': value.mock
          };
        }),
        getId: sinon.stub().callsFake(function () {
          return { id: { mock: 'id' } };
        })
      };
      init(config);
      setSubmoduleRegistry([mockIdSystem]);
      cfg = {
        userSync: {
          syncDelay: 0,
          auctionDelay: 1, // to let init complete without an auction
          userIds: [{
            name: 'mockId'
          }]
        }
      };
    });
    Object.entries({
      'cookies': {
        setup() {
          coreStorage.setCookie(PBJS_USER_ID_OPTOUT_NAME, '1', (new Date(Date.now() + 5000).toUTCString()));
        },
        teardown() {
          coreStorage.setCookie(PBJS_USER_ID_OPTOUT_NAME, '', EXPIRED_COOKIE_DATE);
        }
      },
      'localStorage': {
        setup() {
          coreStorage.setDataInLocalStorage(PBJS_USER_ID_OPTOUT_NAME, '1');
        },
        teardown() {
          coreStorage.removeDataFromLocalStorage(PBJS_USER_ID_OPTOUT_NAME);
        }
      }
    }).forEach(([t, { setup, teardown }]) => {
      describe(`via ${t}`, () => {
        afterEach(teardown);

        it('does not fetch ids if opt out flag is set', function () {
          setup();
          config.setConfig(cfg);
          return getGlobal().getUserIdsAsync().then((uid) => {
            sinon.assert.notCalled(mockIdSystem.getId);
            expect(uid).to.eql({});
          });
        });

        it('initializes if opt out flag is not set', async function () {
          config.setConfig(cfg);
          return getGlobal().getUserIdsAsync().then((uid) => {
            sinon.assert.called(mockIdSystem.getId);
            expect(uid).to.eql({ mid: 'id' });
          });
        });

        it('should opt out on refresh', () => {
          config.setConfig(cfg);
          return getGlobal().getUserIdsAsync().then((uid) => {
            expect(uid).to.eql({ mid: 'id' });
            sinon.assert.calledOnce(mockIdSystem.getId);
            setup();
            return getGlobal().refreshUserIds().then((uid) => {
              sinon.assert.calledOnce(mockIdSystem.getId);
              expect(uid).to.eql({});
            });
          });
        });

        it('should opt back in on refresh', () => {
          setup();
          config.setConfig(cfg);
          return getGlobal().getUserIdsAsync().then((uid) => {
            expect(uid).to.eql({});
            sinon.assert.notCalled(mockIdSystem.getId);
            teardown();
            return getGlobal().refreshUserIds().then((uid) => {
              sinon.assert.calledOnce(mockIdSystem.getId);
              expect(uid).to.eql({ mid: 'id' });
            });
          });
        });
      });
    });
  });

  describe('Handle variations of config values', function () {
    beforeEach(function () {
      sinon.stub(utils, 'logInfo');
    });

    afterEach(function () {
      requestBids.removeAll();
      utils.logInfo.restore();
    });

    it('handles config with no usersync object', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig({});
      // usersync is undefined, and no logInfo message for 'User ID - usersync config updated'
      expect(typeof utils.logInfo.args[0]).to.equal('undefined');
    });

    it('handles config with empty usersync object', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig({ userSync: {} });
      expect(typeof utils.logInfo.args[0]).to.equal('undefined');
    });

    it('handles config with usersync and userIds that are empty objs', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig({
        userSync: {
          userIds: [{}]
        }
      });
      expect(typeof utils.logInfo.args[0]).to.equal('undefined');
    });

    it('handles config with usersync and userIds with empty names or that dont match a submodule.name', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig({
        userSync: {
          userIds: [{
            name: '',
            value: { test: '1' }
          }, {
            name: 'foo',
            value: { test: '1' }
          }]
        }
      });
      expect(typeof utils.logInfo.args[0]).to.equal('undefined');
    });

    it('config with 1 configurations should create 1 submodules', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule, pubProvidedIdSubmodule]);
      config.setConfig(getConfigMock(['pubCommonId', 'pubCommonId', 'cookie']));

      expect(utils.logInfo.args[0][0]).to.exist.and.to.contain('User ID - usersync config updated for 1 submodules');
    });

    it('handles config with name in different case', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig({
        userSync: {
          userIds: [{
            name: 'SharedId'
          }]
        }
      });

      expect(utils.logInfo.args[0][0]).to.exist.and.to.contain('User ID - usersync config updated for 1 submodules');
    });

    it('config with 2 configurations should result in 2 submodules add', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule, pubProvidedIdSubmodule]);
      config.setConfig({
        userSync: {
          syncDelay: 0,
          userIds: [{
            name: 'pubCommonId', value: { 'pubcid': '11111' }
          }, {
            name: 'pubProvidedId',
            storage: { name: 'pubProvidedId', type: 'cookie' }
          }]
        }
      });
      expect(utils.logInfo.args[0][0]).to.exist.and.to.contain('User ID - usersync config updated for 2 submodules');
    });

    it('config syncDelay updates module correctly', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig({
        userSync: {
          syncDelay: 99,
          userIds: [{
            name: 'pubCommonId',
            storage: { name: 'pubCommonId', type: 'cookie' }
          }]
        }
      });
      expect(syncDelay).to.equal(99);
    });

    it('config auctionDelay updates module correctly', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig({
        userSync: {
          auctionDelay: 100,
          userIds: [{
            name: 'pubCommonId',
            storage: { name: 'pubCommonId', type: 'cookie' }
          }]
        }
      });
      expect(auctionDelay).to.equal(100);
    });

    it('config auctionDelay defaults to 500 if not a number', function () {
      init(config);
      setSubmoduleRegistry([sharedIdSystemSubmodule]);
      config.setConfig({
        userSync: {
          auctionDelay: '',
          userIds: [{
            name: 'pubCommonId',
            storage: { name: 'pubCommonId', type: 'cookie' }
          }]
        }
      });
      expect(auctionDelay).to.equal(500);
    });

    describe('auction and user sync delays', function () {
      let sandbox;
      let mockIdCallback;
      let auctionSpy;

      beforeEach(function () {
        sandbox = sinon.createSandbox();
        sandbox.stub(events, 'on');
        sandbox.stub(coreStorage, 'getCookie');

        // remove cookie
        coreStorage.setCookie('MOCKID', '', EXPIRED_COOKIE_DATE);

        auctionSpy = sandbox.spy();
        mockIdCallback = sandbox.stub();
        const mockIdSystem = {
          name: 'mockId',
          decode: function (value) {
            return {
              'mid': value['MOCKID']
            };
          },
          getId: function () {
            const storedId = coreStorage.getCookie('MOCKID');
            if (storedId) {
              return { id: { 'MOCKID': storedId } };
            }
            return { callback: mockIdCallback };
          }
        };
        initModule(config);
        attachIdSystem(mockIdSystem, true);
      });

      afterEach(function () {
        requestBids.removeAll();
        config.resetConfig();
        sandbox.restore();
        coreStorage.setCookie('MOCKID', '', EXPIRED_COOKIE_DATE);
      });

      it('delays auction if auctionDelay is set, timing out at auction delay', function () {
        config.setConfig({
          userSync: {
            auctionDelay: 33,
            syncDelay: 77,
            userIds: [{
              name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' }
            }]
          }
        });

        return runBidsHook(auctionSpy, { adUnits }).then(() => {
          // check auction was delayed
          sinon.assert.calledWith(startDelay, 33);
          auctionSpy.calledOnce.should.equal(false);

          // check ids were fetched
          mockIdCallback.calledOnce.should.equal(true);

          // mock timeout
          return startDelay.resolve();
        }).then(() => {
          auctionSpy.calledOnce.should.equal(true);

          // does not call auction again once ids are synced
          mockIdCallback.callArgWith(0, { 'MOCKID': '1234' });
          auctionSpy.calledOnce.should.equal(true);

          // no sync after auction ends
          events.on.called.should.equal(false);
        });
      });

      [
        ['by default', {}, 'delay'],
        ['with timer scheduling', { auctionDelayScheduling: 'timer' }, 'delay'],
        ['with urgent scheduling', { auctionDelayScheduling: 'urgent' }, 'urgentDelay']
      ].forEach(([scenario, settings, expected]) => {
        it(`uses ${expected} for auctionDelay ${scenario}`, async function () {
          config.setConfig({
            userSync: {
              ...settings,
              auctionDelay: 33,
              userIds: [{
                name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' }
              }]
            }
          });
          const timer = sandbox.stub(promises, 'delay').resolves();
          const urgent = sandbox.stub(promises, 'urgentDelay').resolves();

          startAuctionHook(auctionSpy, { adUnits }, { getIds: () => new Promise(() => {}) });
          await clearStack();

          sinon.assert.calledOnceWithExactly(promises[expected], 33);
          sinon.assert.notCalled(expected === 'delay' ? urgent : timer);
          sinon.assert.calledOnce(auctionSpy);
        });
      });

      it('delays auction if auctionDelay is set, continuing auction if ids are fetched before timing out', function () {
        config.setConfig({
          userSync: {
            auctionDelay: 33,
            syncDelay: 77,
            userIds: [{
              name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' }
            }]
          }
        });

        return runBidsHook(auctionSpy, { adUnits }).then(() => {
          // check auction was delayed
          sinon.assert.calledWith(startDelay, 33);
          auctionSpy.calledOnce.should.equal(false);

          // check ids were fetched
          mockIdCallback.calledOnce.should.equal(true);

          // if ids returned, should continue auction
          mockIdCallback.callArgWith(0, { 'MOCKID': '1234' });
          return clearStack();
        }).then(() => {
          auctionSpy.calledOnce.should.equal(true);

          // check ids were copied to bids
          adUnits.forEach(unit => {
            unit.bids.forEach(bid => {
              expect(bid.userIdAsEids).to.not.exist;// "mid" is an un-known submodule for USER_IDS_CONFIG in eids.js
            });
          });

          // no sync after auction ends
          events.on.called.should.equal(false);
        });
      });

      it('does not delay auction if set to 0, delays id fetch after auction ends with syncDelay', function () {
        config.setConfig({
          userSync: {
            auctionDelay: 0,
            syncDelay: 77,
            userIds: [{
              name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' }
            }]
          }
        });

        return expectImmediateBidHook(auctionSpy, { adUnits })
          .then(() => {
            // should not delay auction
            auctionSpy.calledOnce.should.equal(true);

            // check user sync is delayed after auction is ended
            mockIdCallback.calledOnce.should.equal(false);
            events.on.calledOnce.should.equal(true);
            sinon.assert.calledWith(events.on, EVENTS.AUCTION_END, sinon.match.func);

            // once auction is ended, sync user ids after delay
            events.on.callArg(1);
            sinon.assert.calledWith(callbackDelay, 77);
            mockIdCallback.calledOnce.should.equal(false);

            return callbackDelay.resolve();
          }).then(() => {
            // once sync delay is over, ids should be fetched
            mockIdCallback.calledOnce.should.equal(true);
          });
      });

      it('does not delay user id sync after auction ends if set to 0', function () {
        config.setConfig({
          userSync: {
            auctionDelay: 0,
            syncDelay: 0,
            userIds: [{
              name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' }
            }]
          }
        });

        return expectImmediateBidHook(auctionSpy, { adUnits })
          .then(() => {
            // auction should not be delayed
            auctionSpy.calledOnce.should.equal(true);

            // sync delay after auction is ended
            mockIdCallback.calledOnce.should.equal(false);
            events.on.calledOnce.should.equal(true);
            sinon.assert.calledWith(events.on, EVENTS.AUCTION_END, sinon.match.func);

            // once auction is ended, if no sync delay, fetch ids
            events.on.callArg(1);
            sinon.assert.calledWith(callbackDelay, 0);
            return callbackDelay.resolve();
          }).then(() => {
            mockIdCallback.calledOnce.should.equal(true);
          });
      });

      it('does not delay auction if there are no ids to fetch', function () {
        coreStorage.getCookie.withArgs('MOCKID').returns('123456778');
        config.setConfig({
          userSync: {
            auctionDelay: 33,
            syncDelay: 77,
            userIds: [{
              name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' }
            }]
          }
        });

        return runBidsHook(auctionSpy, { adUnits }).then(() => {
          auctionSpy.calledOnce.should.equal(true);
          mockIdCallback.calledOnce.should.equal(false);

          // no sync after auction ends
          events.on.called.should.equal(false);
        });
      });
    });

    describe('Start auction hook appends userId to first party data', function () {
      beforeEach(function () {
      });

      function getGlobalEids() {
        return new Promise((resolve) => {
          startAuctionHook(function ({ ortb2Fragments }) {
            resolve(ortb2Fragments.global.user?.ext?.eids);
          }, { ortb2Fragments: { global: {} } });
        });
      }

      it('test hook from pubcommonid cookie', async function () {
        coreStorage.setCookie('pubcid', 'testpubcid', (new Date(Date.now() + 100000).toUTCString()));

        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(getConfigMock(['pubCommonId', 'pubcid', 'cookie']));
        try {
          const eids = await getGlobalEids();
          expect(eids).to.eql([{
            source: 'pubcid.org',
            uids: [{ id: 'testpubcid', atype: 1 }]
          }]);
        } finally {
          eraseCookie('pubcid');
        }
      });

      it('test hook from pubcommonid html5', async function () {
        // simulate existing browser local storage values
        localStorage.setItem('pubcid', 'testpubcid');
        localStorage.setItem('pubcid_exp', new Date(Date.now() + 100000).toUTCString());

        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(getConfigMock(['pubCommonId', 'pubcid', 'html5']));

        try {
          const eids = await getGlobalEids();
          expect(eids).to.eql([{
            source: 'pubcid.org',
            uids: [{ id: 'testpubcid', atype: 1 }]
          }]);
        } finally {
          localStorage.removeItem('pubcid');
          localStorage.removeItem('pubcid_exp');
        }
      });

      it('test hook from pubcommonid cookie&html5', async function () {
        const expiration = new Date(Date.now() + 100000).toUTCString();
        coreStorage.setCookie('pubcid', 'testpubcid', expiration);
        localStorage.setItem('pubcid', 'testpubcid');
        localStorage.setItem('pubcid_exp', expiration);

        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(getConfigMock(['pubCommonId', 'pubcid', 'cookie&html5']));

        try {
          const eids = await getGlobalEids();
          expect(eids).to.eql([{
            source: 'pubcid.org',
            uids: [{ id: 'testpubcid', atype: 1 }]
          }]);
        } finally {
          eraseCookie('pubcid');
          localStorage.removeItem('pubcid');
          localStorage.removeItem('pubcid_exp');
        }
      });

      it('test hook from pubcommonid cookie&html5, no cookie present', async function () {
        localStorage.setItem('pubcid', 'testpubcid');
        localStorage.setItem('pubcid_exp', new Date(Date.now() + 100000).toUTCString());

        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(getConfigMock(['pubCommonId', 'pubcid', 'cookie&html5']));

        try {
          const eids = await getGlobalEids();
          expect(eids).to.eql([{
            source: 'pubcid.org',
            uids: [{ id: 'testpubcid', atype: 1 }]
          }]);
        } finally {
          localStorage.removeItem('pubcid');
          localStorage.removeItem('pubcid_exp');
        }
      });

      it('test hook from pubcommonid cookie&html5, no local storage entry', async function () {
        coreStorage.setCookie('pubcid', 'testpubcid', (new Date(Date.now() + 100000).toUTCString()));

        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(getConfigMock(['pubCommonId', 'pubcid', 'cookie&html5']));

        try {
          const eids = await getGlobalEids();
          expect(eids).to.eql([{
            source: 'pubcid.org',
            uids: [{ id: 'testpubcid', atype: 1 }]
          }]);
        } finally {
          eraseCookie('pubcid');
        }
      });

      it('test hook from pubcommonid config value object', async function () {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig(getConfigValueMock('pubCommonId', { 'pubcidvalue': 'testpubcidvalue' }));
        expect(await getGlobalEids()).to.not.exist; // "pubcidvalue" is an un-known submodule for USER_IDS_CONFIG in eids.js
      });

      it('test hook from pubProvidedId config params', async function () {
        init(config);
        setSubmoduleRegistry([pubProvidedIdSubmodule]);
        config.setConfig({
          userSync: {
            syncDelay: 0,
            userIds: [{
              name: 'pubProvidedId',
              params: {
                eids: [{
                  source: 'example.com',
                  uids: [{
                    id: 'value read from cookie or local storage',
                    ext: {
                      stype: 'ppuid'
                    }
                  }]
                }, {
                  source: 'id-partner.com',
                  uids: [{
                    id: 'value read from cookie or local storage',
                    ext: {
                      stype: 'dmp'
                    }
                  }]
                }],
                eidsFunction: function () {
                  return [{
                    source: 'provider.com',
                    uids: [{
                      id: 'value read from cookie or local storage',
                      ext: {
                        stype: 'sha256email'
                      }
                    }]
                  }];
                }
              }
            }
            ]
          }
        });

        const eids = await getGlobalEids();
        expect(eids).to.deep.contain(
          {
            source: 'example.com',
            uids: [{
              id: 'value read from cookie or local storage',
              ext: {
                stype: 'ppuid'
              }
            }]
          });
        expect(eids).to.deep.contain({
          source: 'provider.com',
          uids: [{
            id: 'value read from cookie or local storage',
            ext: {
              stype: 'sha256email'
            }
          }]
        });
      });

      it('should add new id system ', async function () {
        coreStorage.setCookie('pubcid', 'testpubcid', (new Date(Date.now() + 5000).toUTCString()));

        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);

        config.setConfig({
          userSync: {
            syncDelay: 0,
            userIds: [{
              name: 'pubCommonId', storage: { name: 'pubcid', type: 'cookie' }
            }, {
              name: 'mockId', storage: { name: 'MOCKID', type: 'cookie' }
            }]
          }
        });

        // Add new submodule named 'mockId'
        attachIdSystem({
          name: 'mockId',
          decode: function (value) {
            return {
              'mid': value['MOCKID']
            };
          },
          getId: function (config, consentData, storedId) {
            if (storedId) return {};
            return { id: { 'MOCKID': '1234' } };
          },
          eids: {
            mid: {
              source: 'mockid'
            }
          }
        });

        const eids = await getGlobalEids();
        expect(eids.find(eid => eid.source === 'mockid')).to.exist;
      });

      describe('storage disclosure', () => {
        let disclose;
        function discloseStorageHook(next, ...args) {
          disclose(...args);
          next(...args);
        }
        before(() => {
          discloseStorageUse.before(discloseStorageHook);
        });
        after(() => {
          discloseStorageUse.getHooks({ hook: discloseStorageHook }).remove();
        });
        beforeEach(() => {
          disclose = sinon.stub();
          setSubmoduleRegistry([
            {
              name: 'mockId',
            }
          ]);
        });

        function setStorage(storage) {
          config.setConfig({
            userSync: {
              userIds: [{
                name: 'mockId',
                storage
              }]
            }
          });
        }

        function expectDisclosure(storageType, name, maxAgeSeconds) {
          const suffixes = storageType === STORAGE_TYPE_COOKIES ? COOKIE_SUFFIXES : HTML5_SUFFIXES;
          suffixes.forEach(suffix => {
            const expectation = {
              identifier: name + suffix,
              type: storageType === STORAGE_TYPE_COOKIES ? 'cookie' : 'web',
              purposes: [1, 2, 3, 4, 7],
            };
            if (storageType === STORAGE_TYPE_COOKIES) {
              Object.assign(expectation, {
                maxAgeSeconds: maxAgeSeconds,
                cookieRefresh: true
              });
            }
            sinon.assert.calledWith(disclose, 'userId', expectation);
          });
        }

        it('should disclose cookie storage', async () => {
          setStorage({
            name: 'mid_cookie',
            type: STORAGE_TYPE_COOKIES,
            expires: 1
          });
          await getGlobal().refreshUserIds();
          expectDisclosure(STORAGE_TYPE_COOKIES, 'mid_cookie', 1 * 24 * 60 * 60);
        });

        it('should disclose html5 storage', async () => {
          setStorage({
            name: 'mid_localStorage',
            type: STORAGE_TYPE_LOCALSTORAGE,
            expires: 1
          });
          await getGlobal().refreshUserIds();
          expectDisclosure(STORAGE_TYPE_LOCALSTORAGE, 'mid_localStorage');
        });

        it('should disclose both', async () => {
          setStorage({
            name: 'both',
            type: `${STORAGE_TYPE_COOKIES}&${STORAGE_TYPE_LOCALSTORAGE}`,
            expires: 1
          });
          await getGlobal().refreshUserIds();
          expectDisclosure(STORAGE_TYPE_COOKIES, 'both', 1 * 24 * 60 * 60);
          expectDisclosure(STORAGE_TYPE_LOCALSTORAGE, 'both');
        });

        it('should handle cookies with no expires', async () => {
          setStorage({
            name: 'cookie',
            type: STORAGE_TYPE_COOKIES
          });
          await getGlobal().refreshUserIds();
          expectDisclosure(STORAGE_TYPE_COOKIES, 'cookie', 0);
        });
      });

      describe('activity controls', () => {
        let isAllowed;
        const MOCK_IDS = ['mockId1', 'mockId2'];
        beforeEach(() => {
          isAllowed = sinon.stub(dep, 'isAllowed');
          init(config);
          setSubmoduleRegistry([]);
          const mods = MOCK_IDS.map((name) => ({
            name,
            decode: function (value) {
              return {
                [name]: value
              };
            },
            getId: function () {
              return { id: `${name}Value` };
            },
            eids: {
              [name]: {
                source: name
              }
            }
          }));
          mods.forEach(attachIdSystem);
        });
        afterEach(() => {
          isAllowed.restore();
        });

        it('should check for enrichEids activity permissions', async () => {
          isAllowed.callsFake((activity, params) => {
            return !(activity === ACTIVITY_ENRICH_EIDS &&
              params[ACTIVITY_PARAM_COMPONENT_TYPE] === MODULE_TYPE_UID &&
              params[ACTIVITY_PARAM_COMPONENT_NAME] === MOCK_IDS[0]);
          });

          config.setConfig({
            userSync: {
              syncDelay: 0,
              userIds: MOCK_IDS.map(name => ({
                name, storage: { name, type: 'cookie' }
              }))
            }
          });
          const eids = await getGlobalEids();
          const activeSources = eids.map(({ source }) => source);
          expect(Array.from(new Set(activeSources))).to.have.members([MOCK_IDS[1]]);
        });
      });
    });

    describe('callbacks at the end of auction', function () {
      beforeEach(function () {
        config.setConfig({
          // callbacks run after auction end only when auctionDelay is 0
          userSync: {
            auctionDelay: 0,
          }
        });
        sinon.stub(events, 'getEvents').returns([]);
        sinon.stub(utils, 'triggerPixel');
        eraseCookie('pubcid');
      });

      afterEach(function () {
        events.getEvents.restore();
        utils.triggerPixel.restore();
        eraseCookie('pubcid');
        resetConsentData();
        delete window.__tcfapi;
      });

      function endAuction() {
        events.emit(EVENTS.AUCTION_END, {});
        return new Promise((resolve) => setTimeout(resolve));
      }

      it('pubcid callback with url', function () {
        let customCfg = getConfigMock(['pubCommonId', 'pubcid', 'cookie']);
        customCfg = addConfig(customCfg, 'params', { pixelUrl: '/any/pubcid/url' });

        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.mergeConfig(customCfg);
        return runBidsHook(sinon.stub(), {}).then(() => {
          expect(utils.triggerPixel.called).to.be.false;
          return endAuction();
        }).then(() => {
          expect(utils.triggerPixel.getCall(0).args[0]).to.include('/any/pubcid/url');
        });
      });
    });

    describe('Submodule ID storage', () => {
      let submodule;
      beforeEach(() => {
        submodule = {
          submodule: {},
          config: {
            name: 'mockId',
          },
          storageMgr: {
            setCookie: sinon.stub(),
            setDataInLocalStorage: sinon.stub()
          },
          enabledStorageTypes: ['cookie', 'html5']
        };
      });

      describe('Set cookie behavior', function () {
        beforeEach(() => {
          submodule.config.storage = {
            type: 'cookie'
          };
        });
        it('should allow submodules to override the domain', function () {
          submodule.submodule.domainOverride = function() {
            return 'foo.com';
          };
          setStoredValue(submodule, 'bar');
          expect(submodule.storageMgr.setCookie.getCall(0).args[4]).to.equal('foo.com');
        });

        it('should pass no domain if submodule does not override the domain', function () {
          setStoredValue(submodule, 'bar');
          expect(submodule.storageMgr.setCookie.getCall(0).args[4]).to.equal(null);
        });
      });
    });

    describe('Consent changes determine getId refreshes', function () {
      let expStr;
      let mockGetId;
      let mockDecode;
      let mockExtendId;
      let mockIdSystem;
      let userIdConfig;

      const mockIdCookieName = 'MOCKID';

      beforeEach(function () {
        mockGetId = sinon.stub();
        mockDecode = sinon.stub();
        mockExtendId = sinon.stub();
        mockIdSystem = {
          name: 'mockId',
          getId: mockGetId,
          decode: mockDecode,
          extendId: mockExtendId
        };
        userIdConfig = {
          userSync: {
            userIds: [{
              name: 'mockId',
              storage: {
                name: 'MOCKID',
                type: 'cookie',
                refreshInSeconds: 30
              }
            }],
            auctionDelay: 5
          }
        };

        // clear cookies
        expStr = (new Date(Date.now() + 25000).toUTCString());
        coreStorage.setCookie(mockIdCookieName, '', EXPIRED_COOKIE_DATE);
        coreStorage.setCookie(`${mockIdCookieName}_last`, '', EXPIRED_COOKIE_DATE);
        coreStorage.setCookie(`${mockIdCookieName}_cst`, '', EXPIRED_COOKIE_DATE);
        allConsent.reset();

        // init
        init(config);

        // init id system
        attachIdSystem(mockIdSystem);
      });

      afterEach(function () {
        config.resetConfig();
      });

      function setStorage({
        val = JSON.stringify({ id: '1234' }),
        lastDelta = 60 * 1000,
        cst = null
      } = {}) {
        coreStorage.setCookie(mockIdCookieName, val, expStr);
        coreStorage.setCookie(`${mockIdCookieName}_last`, (new Date(Date.now() - lastDelta).toUTCString()), expStr);
        if (cst != null) {
          coreStorage.setCookie(`${mockIdCookieName}_cst`, cst, expStr);
        }
      }

      it('calls getId if no stored consent data and refresh is not needed', function () {
        setStorage({ lastDelta: 1000 });
        config.setConfig(userIdConfig);

        return runBidsHook((config) => {
        }, { adUnits }).then(() => {
          sinon.assert.calledOnce(mockGetId);
          sinon.assert.calledOnce(mockDecode);
          sinon.assert.notCalled(mockExtendId);
        });
      });

      it('calls getId if no stored consent data but refresh is needed', function () {
        setStorage();
        config.setConfig(userIdConfig);

        return runBidsHook((config) => {
        }, { adUnits }).then(() => {
          sinon.assert.calledOnce(mockGetId);
          sinon.assert.calledOnce(mockDecode);
          sinon.assert.notCalled(mockExtendId);
        });
      });

      it('calls getId if empty stored consent and refresh not needed', function () {
        setStorage({ cst: '' });
        config.setConfig(userIdConfig);

        return runBidsHook((config) => {
        }, { adUnits }).then(() => {
          sinon.assert.calledOnce(mockGetId);
          sinon.assert.calledOnce(mockDecode);
          sinon.assert.notCalled(mockExtendId);
        });
      });

      it('calls getId if stored consent does not match current consent and refresh not needed', function () {
        setStorage({ cst: getConsentHash() });
        gdprDataHandler.setConsentData({
          consentString: 'different'
        });

        config.setConfig(userIdConfig);

        return runBidsHook((config) => {
        }, { adUnits }).then(() => {
          sinon.assert.calledOnce(mockGetId);
          sinon.assert.calledOnce(mockDecode);
          sinon.assert.notCalled(mockExtendId);
        });
      });

      it('does not call getId if stored consent matches current consent and refresh not needed', function () {
        setStorage({ lastDelta: 1000, cst: getConsentHash() });

        config.setConfig(userIdConfig);

        return runBidsHook((config) => {
        }, { adUnits }).then(() => {
          sinon.assert.notCalled(mockGetId);
          sinon.assert.calledOnce(mockDecode);
          sinon.assert.calledOnce(mockExtendId);
        });
      });

      it('calls getId with the list of enabled storage types', function() {
        setStorage({ lastDelta: 1000 });
        config.setConfig(userIdConfig);

        return runBidsHook((config) => {
        }, { adUnits }).then(() => {
          sinon.assert.calledOnce(mockGetId);

          expect(mockGetId.getCall(0).args[0].enabledStorageTypes).to.deep.equal([userIdConfig.userSync.userIds[0].storage.type]);
        });
      });
    });

    describe('refreshInSeconds with html5 storage and no previously stored "last" timestamp', function () {
      let mockGetId;
      let mockDecode;
      let mockIdSystem;
      const mockIdKey = 'MOCKID_HTML5';

      beforeEach(function () {
        mockGetId = sinon.stub();
        mockDecode = sinon.stub();
        mockIdSystem = {
          name: 'mockIdHtml5',
          getId: mockGetId,
          decode: mockDecode
        };

        coreStorage.removeDataFromLocalStorage(mockIdKey);
        coreStorage.removeDataFromLocalStorage(`${mockIdKey}_exp`);
        coreStorage.removeDataFromLocalStorage(`${mockIdKey}_last`);
        coreStorage.removeDataFromLocalStorage(`${mockIdKey}_cst`);
        allConsent.reset();

        init(config);
        attachIdSystem(mockIdSystem);
      });

      afterEach(function () {
        config.resetConfig();
        coreStorage.removeDataFromLocalStorage(mockIdKey);
        coreStorage.removeDataFromLocalStorage(`${mockIdKey}_exp`);
        coreStorage.removeDataFromLocalStorage(`${mockIdKey}_last`);
        coreStorage.removeDataFromLocalStorage(`${mockIdKey}_cst`);
      });

      it('treats a stored id with no "_last" entry as due for refresh, not as never-refreshable', function () {
        // simulates an id that was stored before `refreshInSeconds` was configured (or otherwise
        // never recorded a last-refresh time): the id and its expiry exist, but "_last" does not.
        coreStorage.setDataInLocalStorage(mockIdKey, JSON.stringify({ id: '1234' }));
        coreStorage.setDataInLocalStorage(`${mockIdKey}_exp`, new Date(Date.now() + 60000).toUTCString());
        coreStorage.setDataInLocalStorage(`${mockIdKey}_cst`, getConsentHash());

        config.setConfig({
          userSync: {
            userIds: [{
              name: 'mockIdHtml5',
              storage: {
                name: mockIdKey,
                type: 'html5',
                refreshInSeconds: 30
              }
            }],
            auctionDelay: 5
          }
        });

        return runBidsHook((config) => {
        }, { adUnits }).then(() => {
          sinon.assert.calledOnce(mockGetId);
        });
      });
    });

    describe('when getId returns the stored ID', () => {
      const NAME = 'MOCKID_UNCHANGED';
      const SUFFIXES = ['', '_exp', '_cst', '_last'];
      let cookieWrites, mockIdSystem;

      function clear() {
        SUFFIXES.forEach(suffix => {
          coreStorage.setCookie(NAME + suffix, '', EXPIRED_COOKIE_DATE);
          coreStorage.removeDataFromLocalStorage(NAME + suffix);
        });
      }

      beforeEach(() => {
        clear();
        allConsent.reset();
        const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
        cookieWrites = [];
        Object.defineProperty(document, 'cookie', {
          configurable: true,
          get: () => cookie.get.call(document),
          set: (value) => {
            cookieWrites.push(value);
            cookie.set.call(document, value);
          }
        });
        sandbox.spy(Storage.prototype, 'setItem');
        mockIdSystem = {
          name: 'mockId',
          getId: sinon.stub(),
          extendId: sinon.stub(),
          decode: (value) => ({ mid: value })
        };
        init(config);
        attachIdSystem(mockIdSystem);
      });

      afterEach(() => {
        delete document.cookie;
        config.resetConfig();
        clear();
      });

      const writesOf = (suffix) => cookieWrites.filter(write => write.startsWith(`${NAME}${suffix}=`));
      const html5WritesOf = (suffix) => Storage.prototype.setItem.getCalls().filter(call => call.args[0] === NAME + suffix);

      function storeCookies(value, cst) {
        const expires = new Date(Date.now() + 60000).toUTCString();
        coreStorage.setCookie(NAME, value, expires);
        if (cst != null) coreStorage.setCookie(`${NAME}_cst`, cst, expires);
        cookieWrites.length = 0;
      }

      function storeHtml5(value) {
        coreStorage.setDataInLocalStorage(NAME, encodeURIComponent(value));
        coreStorage.setDataInLocalStorage(`${NAME}_exp`, new Date(Date.now() + 60000).toUTCString());
        Storage.prototype.setItem.resetHistory();
      }

      function run(storage) {
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'mockId', storage: { name: NAME, expires: 30, ...storage } }]
          }
        });
        return getGlobal().getUserIdsAsync();
      }

      describe('with storage.serverSet', () => {
        it('does not rewrite the cookie, but renews its consent hash and refresh time', async () => {
          storeCookies('stored-id');
          mockIdSystem.getId.returns({ id: 'stored-id' });
          const ids = await run({ type: 'cookie', refreshInSeconds: 3600, serverSet: true });
          sinon.assert.calledOnce(mockIdSystem.getId);
          expect(ids).to.eql({ mid: 'stored-id' });
          expect(writesOf('')).to.eql([]);
          expect(writesOf('_cst')).to.have.length(1);
          expect(writesOf('_last')).to.have.length(1);
          expect(coreStorage.getCookie(`${NAME}_cst`)).to.equal(getConsentHash());
          expect(coreStorage.getCookie(NAME)).to.equal('stored-id');
        });

        it('does not rewrite a stored object that serialises the same', async () => {
          storeCookies(JSON.stringify({ id: 'stored-id', ext: { a: 1 } }));
          mockIdSystem.getId.returns({ id: { id: 'stored-id', ext: { a: 1 } } });
          await run({ type: 'cookie', serverSet: true });
          expect(writesOf('')).to.eql([]);
          expect(writesOf('_cst')).to.have.length(1);
        });

        it('does not rewrite the cookie when consent changed and the callback returns the same ID', async () => {
          storeCookies('stored-id', 'other-consent');
          mockIdSystem.getId.returns({ callback: (setId) => setId('stored-id') });
          const ids = await run({ type: 'cookie', serverSet: true });
          sinon.assert.calledOnce(mockIdSystem.getId);
          expect(ids).to.eql({ mid: 'stored-id' });
          expect(writesOf('')).to.eql([]);
          expect(coreStorage.getCookie(`${NAME}_cst`)).to.equal(getConsentHash());
        });

        it('writes a changed ID', async () => {
          storeCookies('stored-id');
          mockIdSystem.getId.returns({ id: 'new-id' });
          const ids = await run({ type: 'cookie', serverSet: true });
          expect(ids).to.eql({ mid: 'new-id' });
          expect(writesOf('')).to.have.length(1);
          expect(writesOf('')[0]).to.include('expires=');
          expect(coreStorage.getCookie(NAME)).to.equal('new-id');
        });

        it('writes a changed ID from the callback', async () => {
          storeCookies('stored-id', 'other-consent');
          mockIdSystem.getId.returns({ callback: (setId) => setId('new-id') });
          await run({ type: 'cookie', serverSet: true });
          expect(writesOf('')).to.have.length(1);
          expect(coreStorage.getCookie(NAME)).to.equal('new-id');
        });

        it('writes an ID when none is stored', async () => {
          mockIdSystem.getId.returns({ id: 'new-id' });
          await run({ type: 'cookie', serverSet: true });
          expect(writesOf('')).to.have.length(1);
          expect(coreStorage.getCookie(NAME)).to.equal('new-id');
        });

        it('replaces a stored cookie that cannot be decoded', async () => {
          sandbox.stub(utils, 'logError');
          document.cookie = `${NAME}=abc%xyz; path=/`;
          cookieWrites.length = 0;
          mockIdSystem.getId.returns({ id: 'new-id' });
          const ids = await run({ type: 'cookie&html5', serverSet: true });
          expect(ids).to.eql({ mid: 'new-id' });
          expect(writesOf('')).to.have.length(1);
          expect(coreStorage.getCookie(NAME)).to.equal('new-id');
          expect(coreStorage.getDataFromLocalStorage(NAME)).to.equal('new-id');
        });

        it('does not rewrite the cookie when extendId returns the stored ID', async () => {
          storeCookies('stored-id', getConsentHash());
          mockIdSystem.extendId.returns({ id: 'stored-id' });
          await run({ type: 'cookie', serverSet: true });
          sinon.assert.notCalled(mockIdSystem.getId);
          sinon.assert.calledOnce(mockIdSystem.extendId);
          expect(writesOf('')).to.eql([]);
          expect(coreStorage.getCookie(NAME)).to.equal('stored-id');
        });

        it('writes a changed ID that extendId returns', async () => {
          storeCookies('stored-id', getConsentHash());
          mockIdSystem.extendId.returns({ id: 'new-id' });
          await run({ type: 'cookie', serverSet: true });
          sinon.assert.calledOnce(mockIdSystem.extendId);
          expect(writesOf('')).to.have.length(1);
          expect(coreStorage.getCookie(NAME)).to.equal('new-id');
        });

        it('leaves html5 storage as without it', async () => {
          storeHtml5('stored id');
          mockIdSystem.getId.returns({ id: 'stored id' });
          await run({ type: 'html5', serverSet: true });
          expect(html5WritesOf('')).to.have.length(1);
          expect(html5WritesOf('_exp')).to.have.length(1);
          expect(coreStorage.getDataFromLocalStorage(NAME)).to.equal(encodeURIComponent('stored id'));
        });

        it('applies only to the cookie when both storage types are used', async () => {
          storeCookies('stored-id');
          storeHtml5('stored-id');
          mockIdSystem.getId.returns({ id: 'stored-id' });
          await run({ type: 'cookie&html5', serverSet: true });
          expect(writesOf('')).to.eql([]);
          expect(html5WritesOf('')).to.have.length(1);
        });
      });

      describe('without storage.serverSet', () => {
        [undefined, false].forEach(serverSet => {
          it(`rewrites the cookie with the same ID (serverSet: ${serverSet})`, async () => {
            storeCookies('stored-id');
            mockIdSystem.getId.returns({ id: 'stored-id' });
            await run({ type: 'cookie', serverSet });
            expect(writesOf('')).to.have.length(1);
            expect(writesOf('')[0]).to.include('expires=');
            expect(writesOf('_cst')).to.have.length(1);
          });
        });

        it('rewrites the cookie when consent changed and the callback returns the same ID', async () => {
          storeCookies('stored-id', 'other-consent');
          mockIdSystem.getId.returns({ callback: (setId) => setId('stored-id') });
          await run({ type: 'cookie' });
          expect(writesOf('')).to.have.length(1);
        });

        it('rewrites the html5 value with the same ID', async () => {
          storeHtml5('stored id');
          mockIdSystem.getId.returns({ id: 'stored id' });
          await run({ type: 'html5' });
          expect(html5WritesOf('')).to.have.length(1);
          expect(new Date(coreStorage.getDataFromLocalStorage(`${NAME}_exp`)).getTime()).to.be.greaterThan(Date.now() + 29 * 24 * 3600 * 1000);
        });
      });
    });

    describe('requestDataDeletion', () => {
      function idMod(name, value) {
        return {
          name,
          getId() {
            return { id: value };
          },
          decode(d) {
            return { [name]: d };
          },
          onDataDeletionRequest: sinon.stub()
        };
      }
      let mod1, mod2, mod3, mod4, cfg1, cfg2, cfg3, cfg4;

      beforeEach(() => {
        init(config);
        mod1 = idMod('id1', 'val1');
        mod2 = idMod('id2', 'val2');
        mod3 = idMod('id3', 'val3');
        mod4 = idMod('id4', 'val4');
        cfg1 = getStorageMock('id1', 'id1', 'cookie');
        cfg2 = getStorageMock('id2', 'id2', 'html5');
        cfg3 = getStorageMock('id3', 'id3', 'cookie&html5');
        cfg4 = { name: 'id4', value: { id4: 'val4' } };
        setSubmoduleRegistry([mod1, mod2, mod3, mod4]);
        config.setConfig({
          auctionDelay: 1,
          userSync: {
            userIds: [cfg1, cfg2, cfg3, cfg4]
          }
        });
        return getGlobal().refreshUserIds();
      });

      it('deletes stored IDs', () => {
        expect(coreStorage.getCookie('id1')).to.exist;
        expect(coreStorage.getDataFromLocalStorage('id2')).to.exist;
        expect(coreStorage.getCookie('id3')).to.exist;
        expect(coreStorage.getDataFromLocalStorage('id3')).to.exist;
        requestDataDeletion(sinon.stub());
        expect(coreStorage.getCookie('id1')).to.not.exist;
        expect(coreStorage.getDataFromLocalStorage('id2')).to.not.exist;
        expect(coreStorage.getCookie('id3')).to.not.exist;
        expect(coreStorage.getDataFromLocalStorage('id3')).to.not.exist;
      });

      it('invokes onDataDeletionRequest', () => {
        requestDataDeletion(sinon.stub());
        sinon.assert.calledWith(mod1.onDataDeletionRequest, cfg1, { id1: 'val1' });
        sinon.assert.calledWith(mod2.onDataDeletionRequest, cfg2, { id2: 'val2' });
        sinon.assert.calledWith(mod3.onDataDeletionRequest, cfg3, { id3: 'val3' });
        sinon.assert.calledWith(mod4.onDataDeletionRequest, cfg4, { id4: 'val4' });
      });

      describe('does not choke when onDataDeletionRequest', () => {
        Object.entries({
          'is missing': () => { delete mod1.onDataDeletionRequest; },
          'throws': () => { mod1.onDataDeletionRequest.throws(new Error()); }
        }).forEach(([t, setup]) => {
          it(t, () => {
            setup();
            const next = sinon.stub();
            const arg = { random: 'value' };
            requestDataDeletion(next, arg);
            sinon.assert.calledOnce(mod2.onDataDeletionRequest);
            sinon.assert.calledOnce(mod3.onDataDeletionRequest);
            sinon.assert.calledOnce(mod4.onDataDeletionRequest);
            sinon.assert.calledWith(next, arg);
          });
        });
      });

      it('passes the latest IDs of submodules retained from an earlier config', async function () {
        let completeCallback, callbackStarted;
        const started = new Promise((resolve) => { callbackStarted = resolve; });
        const retainedSubmodule = {
          ...createMockIdSubmodule('retainedId'),
          getId() {
            return {
              callback(done) {
                completeCallback = done;
                callbackStarted();
              }
            };
          },
          onDataDeletionRequest: sinon.stub()
        };
        init(config);
        setSubmoduleRegistry([retainedSubmodule, createMockIdSubmodule('addedId', { id: { addedId: 'added' } })]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'retainedId' }]
          }
        });
        await started;

        // retainConfig defaults to true, so 'retainedId' is kept while its callback is still pending
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'addedId' }]
          }
        });
        completeCallback({ retainedId: 'retained' });
        expect(await getGlobal().getUserIdsAsync()).to.include({ retainedId: 'retained' });

        requestDataDeletion(sinon.stub());
        sinon.assert.calledWith(retainedSubmodule.onDataDeletionRequest, sinon.match({ name: 'retainedId' }), { retainedId: 'retained' });
      });

      it('passes the current IDs after the same config is set again', async function () {
        const userIds = () => [{ name: 'id1', storage: { name: 'id1', type: 'cookie', expires: 30 } }, { name: 'id4', value: { id4: 'val4' } }];
        init(config);
        setSubmoduleRegistry([mod1, mod4]);
        config.setConfig({ userSync: { auctionDelay: 1, userIds: userIds() } });
        await getGlobal().getUserIdsAsync();
        config.setConfig({ userSync: { auctionDelay: 1, userIds: userIds() } });
        expect(await getGlobal().getUserIdsAsync()).to.include({ id1: 'val1', id4: 'val4' });
        requestDataDeletion(sinon.stub());
        sinon.assert.calledWith(mod1.onDataDeletionRequest, sinon.match({ name: 'id1' }), { id1: 'val1' });
        sinon.assert.calledWith(mod4.onDataDeletionRequest, sinon.match({ name: 'id4' }), { id4: 'val4' });
      });

      describe('with a getId callback still pending', () => {
        let pendingSubmodule, completeCallback, started;
        beforeEach(() => {
          let callbackStarted;
          started = new Promise((resolve) => { callbackStarted = resolve; });
          pendingSubmodule = {
            name: 'pendingId',
            getId() {
              return {
                callback(done) {
                  completeCallback = done;
                  callbackStarted();
                }
              };
            },
            decode(d) {
              return { pendingId: d };
            },
            onDataDeletionRequest: sinon.stub()
          };
          init(config);
          setSubmoduleRegistry([pendingSubmodule]);
          config.setConfig({
            userSync: {
              auctionDelay: 10,
              userIds: [{ name: 'pendingId', storage: { name: 'pendingId', type: 'cookie&html5', expires: 30 } }]
            }
          });
          return started;
        });

        afterEach(() => {
          eraseCookie('pendingId');
          COOKIE_SUFFIXES.forEach(suffix => eraseCookie('pendingId' + suffix));
          HTML5_SUFFIXES.forEach(suffix => coreStorage.removeDataFromLocalStorage('pendingId' + suffix));
        });

        it('does not let the callback store or set the deleted ID', async () => {
          requestDataDeletion(sinon.stub());
          completeCallback('late');
          expect(await getGlobal().getUserIdsAsync()).to.not.have.property('pendingId');
          expect(coreStorage.getCookie('pendingId')).to.not.exist;
          expect(coreStorage.getDataFromLocalStorage('pendingId')).to.not.exist;
          sinon.assert.calledOnce(pendingSubmodule.onDataDeletionRequest);
        });

        it('releases an auction waiting on the callback only after the other deletion handlers', async () => {
          const auctionNext = sinon.stub();
          startAuctionHook(auctionNext, { ortb2Fragments: { global: {}, bidder: {} } }, { mkDelay: () => new Promise(() => null) });
          const deletionNext = sinon.stub().callsFake(() => {
            sinon.assert.notCalled(auctionNext);
          });
          requestDataDeletion(deletionNext);
          sinon.assert.calledOnce(deletionNext);
          await getGlobal().getUserIdsAsync();
          await clearStack();
          sinon.assert.calledOnce(auctionNext);
        });

        it('does not wait for the callback', async () => {
          requestDataDeletion(sinon.stub());
          expect(await getGlobal().getUserIdsAsync()).to.deep.equal({});
        });
      });

      it('drops IDs whose callback is still pending', async () => {
        let completeCallback, callbackStarted;
        const started = new Promise((resolve) => { callbackStarted = resolve; });
        const exposingSubmodule = {
          name: 'exposedId',
          getId() {
            return {
              id: 'first',
              callback(done) {
                completeCallback = done;
                callbackStarted();
              }
            };
          },
          decode(d) {
            return { exposedId: d };
          },
          onDataDeletionRequest: sinon.stub()
        };
        init(config);
        setSubmoduleRegistry([exposingSubmodule]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{ name: 'exposedId', storage: { name: 'exposedId', type: 'html5' } }]
          }
        });
        try {
          await started;
          expect(getGlobal().getUserIds()).to.deep.equal({ exposedId: 'first' });
          requestDataDeletion(sinon.stub());
          sinon.assert.calledWith(exposingSubmodule.onDataDeletionRequest, sinon.match({ name: 'exposedId' }), { exposedId: 'first' });
          expect(getGlobal().getUserIds()).to.deep.equal({});
          completeCallback();
          expect(await getGlobal().getUserIdsAsync()).to.deep.equal({});
          expect(coreStorage.getDataFromLocalStorage('exposedId')).to.not.exist;
        } finally {
          HTML5_SUFFIXES.forEach(suffix => coreStorage.removeDataFromLocalStorage('exposedId' + suffix));
        }
      });

      it('drops a callback deferred to the end of the auction, also when its config changed in the meantime', async () => {
        let getIdCalled;
        const callback = sinon.stub();
        const getIdPromise = new Promise((resolve) => { getIdCalled = resolve; });
        const deferredSubmodule = {
          name: 'deferredId',
          getId() {
            getIdCalled();
            return { callback };
          },
          decode(d) {
            return { deferredId: d };
          }
        };
        const userSync = (params) => ({ auctionDelay: 0, syncDelay: 0, userIds: [{ name: 'deferredId', params }] });
        init(config);
        setSubmoduleRegistry([deferredSubmodule]);
        config.setConfig({ userSync: userSync({ version: 1 }) });
        await getIdPromise;
        // with autoRefresh: false, the changed config is not fetched again
        config.setConfig({ userSync: userSync({ version: 2 }) });
        requestDataDeletion(sinon.stub());
        events.emit(EVENTS.AUCTION_END, {});
        expect(await getGlobal().getUserIdsAsync()).to.deep.equal({});
        sinon.assert.notCalled(callback);
      });
    });
  });

  describe('handles config with ESP configuration in user sync object', function() {
    before(() => {
      mockGpt.reset();
    });
    beforeEach(() => {
      window.googletag.secureSignalProviders = {
        push: sinon.stub()
      };
    });

    afterEach(() => {
      mockGpt.reset();
    });

    describe('Call registerSignalSources to register signal sources with gtag', function () {
      it('pbjs.registerSignalSources should be defined', () => {
        expect(typeof (getGlobal()).registerSignalSources).to.equal('function');
      });

      it('passes encrypted signal sources to GPT', function () {
        const clock = sandbox.useFakeTimers();
        init(config);
        config.setConfig({
          userSync: {
            encryptedSignalSources: {
              registerDelay: 0,
              sources: [{ source: ['pubcid.org'], encrypt: false }]
            }
          }
        });
        getGlobal().registerSignalSources();
        clock.tick(1);
        sinon.assert.calledWith(window.googletag.secureSignalProviders.push, sinon.match({
          id: 'pubcid.org'
        }));
      });
    });

    describe('Call getEncryptedEidsForSource to get encrypted Eids for source', function() {
      const signalSources = ['pubcid.org'];

      it('pbjs.getEncryptedEidsForSource should be defined', () => {
        expect(typeof (getGlobal()).getEncryptedEidsForSource).to.equal('function');
      });

      it('pbjs.getEncryptedEidsForSource should return the string without encryption if encryption is false', () => {
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [
              {
                'name': 'sharedId',
                'storage': {
                  'type': 'cookie',
                  'name': '_pubcid',
                  'expires': 365
                }
              },
              {
                'name': 'pubcid.org'
              }
            ]
          },
        });
        const encrypt = false;
        return (getGlobal()).getEncryptedEidsForSource(signalSources[0], encrypt).then((data) => {
          const users = (getGlobal()).getUserIdsAsEids();
          expect(data).to.equal(users[0].uids[0].id);
        });
      });

      it('pbjs.getEncryptedEidsForSource should return prioritized id as non-encrypted string', (done) => {
        init(config);
        const EIDS = {
          uid2: {
            source: 'uidapi.com',
            getValue(data) {
              return data.id;
            }
          },
          pubcid: {
            source: 'pubcid.org',
          },
          lipb: {
            source: 'liveintent.com',
            getValue(data) {
              return data.lipbid;
            }
          },
          merkleId: {
            source: 'merkleinc.com',
            getValue(data) {
              return data.id;
            }
          }
        };
        setSubmoduleRegistry([
          createMockIdSubmodule('mockId1Module', { id: { uid2: { id: 'uid2_value' } } }, null, EIDS),
          createMockIdSubmodule('mockId2Module', { id: { pubcid: 'pubcid_value', lipb: { lipbid: 'lipbid_value_from_mockId2Module' } } }, null, EIDS),
          createMockIdSubmodule('mockId3Module', { id: { uid2: { id: 'uid2_value_from_mockId3Module' }, pubcid: 'pubcid_value_from_mockId3Module', lipb: { lipbid: 'lipbid_value' }, merkleId: { id: 'merkleId_value_from_mockId3Module' } } }, null, EIDS),
          createMockIdSubmodule('mockId4Module', { id: { merkleId: { id: 'merkleId_value' } } }, null, EIDS)
        ]);
        config.setConfig({
          userSync: {
            idPriority: {
              uid2: ['mockId3Module', 'mockId1Module'],
              merkleId: ['mockId4Module', 'mockId3Module']
            },
            auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
            userIds: [
              { name: 'mockId1Module' },
              { name: 'mockId2Module' },
              { name: 'mockId3Module' },
              { name: 'mockId4Module' }
            ]
          }
        });

        const expctedIds = [
          'pubcid_value',
          'uid2_value_from_mockId3Module',
          'merkleId_value',
          'lipbid_value_from_mockId2Module'
        ];

        const encrypt = false;

        Promise.all([
          getGlobal().getEncryptedEidsForSource('pubcid.org', encrypt),
          getGlobal().getEncryptedEidsForSource('uidapi.com', encrypt),
          getGlobal().getEncryptedEidsForSource('merkleinc.com', encrypt),
          getGlobal().getEncryptedEidsForSource('liveintent.com', encrypt)
        ]).then((result) => {
          expect(result).to.deep.equal(expctedIds);
          done();
        });
      });

      describe('pbjs.getEncryptedEidsForSource', () => {
        beforeEach(() => {
          init(config);
          setSubmoduleRegistry([sharedIdSystemSubmodule]);
          config.setConfig({
            userSync: {
              auctionDelay: 10,
              userIds: [{
                name: 'pubCommonId', value: { 'pubcid': '11111' }
              }]
            }
          });
        });

        it('should return the string base64 encryption if encryption is true', (done) => {
          const encrypt = true;
          (getGlobal()).getEncryptedEidsForSource(signalSources[0], encrypt).then((result) => {
            expect(result.startsWith('1||')).to.true;
            done();
          }).catch(done);
        });

        it('pbjs.getEncryptedEidsForSource should return string if custom function is defined', () => {
          const getCustomSignal = () => {
            return '{"keywords":["tech","auto"]}';
          };
          const expectedString = '1||eyJrZXl3b3JkcyI6WyJ0ZWNoIiwiYXV0byJdfQ==';
          const encrypt = false;
          const source = 'pubmatic.com';
          return (getGlobal()).getEncryptedEidsForSource(source, encrypt, getCustomSignal).then((result) => {
            expect(result).to.equal(expectedString);
          });
        });
      });

      it('pbjs.getUserIdsAsEidBySource', (done) => {
        const users = {
          'source': 'pubcid.org',
          'uids': [
            {
              'id': '11111',
              'atype': 1
            }
          ]
        };
        init(config);
        setSubmoduleRegistry([sharedIdSystemSubmodule]);
        config.setConfig({
          userSync: {
            auctionDelay: 10,
            userIds: [{
              name: 'pubCommonId', value: { 'pubcid': '11111' }
            }]
          }
        });
        expect(typeof (getGlobal()).getUserIdsAsEidBySource).to.equal('function');
        (getGlobal()).getUserIdsAsync().then(() => {
          expect(getGlobal().getUserIdsAsEidBySource(signalSources[0])).to.deep.equal(users);
          done();
        });
      });

      it('pbjs.getUserIdsAsEidBySource with priority config available to core', () => {
        init(config);
        const uid2Eids = createMockEid('uid2', 'uidapi.com');
        const pubcEids = createMockEid('pubcid', 'pubcid.org');
        const liveIntentEids = createMockEid('lipb', 'liveintent.com');
        const merkleEids = createMockEid('merkleId', 'merkleinc.com');

        setSubmoduleRegistry([
          createMockIdSubmodule('mockId1Module', { id: { uid2: { id: 'uid2_value' } } }, null, uid2Eids),
          createMockIdSubmodule('mockId2Module', { id: { pubcid: 'pubcid_value', lipb: { lipbid: 'lipbid_value_from_mockId2Module' } } }, null, { ...pubcEids, ...liveIntentEids }),
          createMockIdSubmodule('mockId3Module', { id: { uid2: { id: 'uid2_value_from_mockId3Module' }, pubcid: 'pubcid_value_from_mockId3Module', lipb: { lipbid: 'lipbid_value' }, merkleId: { id: 'merkleId_value_from_mockId3Module' } } }, null, { ...uid2Eids, ...pubcEids, ...liveIntentEids }),
          createMockIdSubmodule('mockId4Module', { id: { merkleId: { id: 'merkleId_value' } } }, null, merkleEids)
        ]);
        config.setConfig({
          userSync: {
            idPriority: {
              uid2: ['mockId3Module', 'mockId1Module'],
              merkleId: ['mockId4Module', 'mockId3Module']
            },
            auctionDelay: 10, // with auctionDelay > 0, no auction is needed to complete init
            userIds: [
              { name: 'mockId1Module' },
              { name: 'mockId2Module' },
              { name: 'mockId3Module' },
              { name: 'mockId4Module' }
            ]
          }
        });

        const ids = {
          'uidapi.com': { 'uid2': { id: 'uid2_value_from_mockId3Module' } },
          'pubcid.org': { 'pubcid': 'pubcid_value' },
          'liveintent.com': { 'lipb': { lipbid: 'lipbid_value_from_mockId2Module' } },
          'merkleinc.com': { 'merkleId': { id: 'merkleId_value' } }
        };

        return getGlobal().getUserIdsAsync().then(() => {
          expect(getGlobal().getUserIdsAsEidBySource('pubcid.org')).to.deep.equal(createEidsArray(ids['pubcid.org'])[0]);
          expect(getGlobal().getUserIdsAsEidBySource('uidapi.com')).to.deep.equal(createEidsArray(ids['uidapi.com'])[0]);
          expect(getGlobal().getUserIdsAsEidBySource('merkleinc.com')).to.deep.equal(createEidsArray(ids['merkleinc.com'])[0]);
          expect(getGlobal().getUserIdsAsEidBySource('liveintent.com')).to.deep.equal(createEidsArray(ids['liveintent.com'])[0]);
        });
      });
    });
  });

  describe('enrichEids', () => {
    let idValues;

    function mockIdSubmodule(key, ...extraKeys) {
      return {
        name: `${key}Module`,
        decode(v) { return v; },
        getId() {
          return {
            id: Object.fromEntries(
              idValues[key]?.map(mod => [mod, key === mod ? `${key}_value` : `${mod}_value_from_${key}Module`])
            )
          };
        },
        primaryIds: [key],
        eids: {
          [key]: {
            source: `${key}.com`,
            atype: 1,
          },
          ...Object.fromEntries(extraKeys.map(extraKey => [extraKey, {
            source: `${extraKey}.com`,
            atype: 1,
            getUidExt() {
              return { provider: `${key}Module` };
            }
          }]))
        }
      };
    }

    beforeEach(() => {
      idValues = {
        mockId1: ['mockId1'],
        mockId2: ['mockId2', 'mockId3'],
        mockId3: ['mockId1', 'mockId2', 'mockId3', 'mockId4'],
        mockId4: ['mockId4']
      };
      init(config);

      setSubmoduleRegistry([
        mockIdSubmodule('mockId1'),
        mockIdSubmodule('mockId2', 'mockId3'),
        mockIdSubmodule('mockId3', 'mockId1', 'mockId2', 'mockId4'),
        mockIdSubmodule('mockId4')
      ]);
    });

    function enrich({ global = {}, bidder = {} } = {}) {
      return getGlobal().getUserIdsAsync().then(() => {
        enrichEids({ global, bidder });
        return { global, bidder };
      });
    }

    function eidsFrom(nameFromModuleMapping) {
      return Object.entries(nameFromModuleMapping).map(([key, module]) => {
        const owner = `${key}Module` === module;
        const uid = {
          id: owner ? `${key}_value` : `${key}_value_from_${module}`,
          atype: 1,
        };
        if (!owner) {
          uid.ext = { provider: module };
        }
        return {
          source: `${key}.com`,
          uids: [uid]
        };
      });
    }

    function bidderEids(bidderMappings) {
      return Object.fromEntries(
        Object.entries(bidderMappings).map(([bidder, mapping]) => [bidder, { user: { ext: { eids: eidsFrom(mapping) } } }])
      );
    }

    it('should use lower-priority module if higher priority module cannot provide an id', () => {
      idValues.mockId3 = [];
      config.setConfig({
        userSync: {
          idPriority: {
            mockId1: ['mockId3Module', 'mockId1Module']
          },
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId3Module' },
          ]
        }
      });
      return enrich().then(({ global }) => {
        expect(global.user.ext.eids).to.eql(eidsFrom({
          mockId1: 'mockId1Module'
        }));
      });
    });

    it('should log, not throw, when a module with several IDs does not declare primaryIds', () => {
      // a distinct name: the registry keeps the first module registered under a name
      const withoutPrimaryIds = { ...mockIdSubmodule('mockId2', 'mockId3'), name: 'noPrimaryIdsModule' };
      delete withoutPrimaryIds.primaryIds;
      // logError emits AUCTION_DEBUG; listening there works whichever module calls it
      const errors = [];
      const onDebug = (event) => { if (event.type === 'ERROR') errors.push(event.arguments.join(' ')); };
      events.on(EVENTS.AUCTION_DEBUG, onDebug);
      setSubmoduleRegistry([mockIdSubmodule('mockId1'), withoutPrimaryIds]);
      config.setConfig({
        userSync: {
          userIds: [
            { name: 'mockId1Module' },
            { name: 'noPrimaryIdsModule' },
          ]
        }
      });
      return enrich()
        .then(({ global }) => {
          expect(global.user.ext.eids.map(eid => eid.source)).to.have.members(['mockId1.com', 'mockId2.com', 'mockId3.com']);
          return getGlobal().refreshUserIds();
        })
        .then(() => {
          const reports = errors.filter(message => message.includes("does not specify 'primaryIds'"));
          expect(reports).to.have.length(1);
          expect(reports[0]).to.include('noPrimaryIdsModule');
        })
        .finally(() => events.off(EVENTS.AUCTION_DEBUG, onDebug));
    });

    it('should not choke if no id is available for a module', () => {
      idValues.mockId1 = [];
      config.setConfig({
        userSync: {
          userIds: [
            { name: 'mockId1Module' },
          ]
        }
      });
      return enrich().then(({ global }) => {
        expect(global.user?.ext?.eids).to.not.exist;
      });
    });

    it('should add EIDs that are not bidder-restricted', () => {
      config.setConfig({
        userSync: {
          idPriority: {
            mockId1: ['mockId3Module', 'mockId1Module'],
            mockId4: ['mockId4Module', 'mockId3Module']
          },
          userIds: [
            { name: 'mockId1Module' },
            { name: 'mockId2Module' },
            { name: 'mockId3Module' },
            { name: 'mockId4Module' },
          ]
        }
      });
      return enrich().then(({ global }) => {
        expect(global.user.ext.eids).to.eql(eidsFrom({
          mockId1: 'mockId3Module',
          mockId2: 'mockId2Module',
          mockId3: 'mockId3Module',
          mockId4: 'mockId4Module'
        }));
      });
    });

    it('should separate bidder-restricted eids', () => {
      config.setConfig({
        userSync: {
          userIds: [
            { name: 'mockId1Module', bidders: ['bidderA', 'bidderB'] },
            { name: 'mockId4Module' },
          ]
        }
      });
      return enrich().then(({ global, bidder }) => {
        expect(global.user.ext.eids).to.eql(eidsFrom({
          mockId4: 'mockId4Module'
        }));
        [bidder.bidderA, bidder.bidderB].forEach(bidderCfg => {
          expect(bidderCfg.user.ext.eids).to.eql(eidsFrom({
            mockId1: 'mockId1Module'
          }));
        });
      });
    });

    describe('conflicting bidder filters', () => {
      beforeEach(() => {
        idValues.mockId2 = ['mockId1'];
        idValues.mockId3 = ['mockId1'];
        idValues.mockId4 = ['mockId1'];
        setSubmoduleRegistry([
          mockIdSubmodule('mockId1'),
          mockIdSubmodule('mockId2', 'mockId1'),
          mockIdSubmodule('mockId3', 'mockId1'),
          mockIdSubmodule('mockId4', 'mockId1')
        ]);
      });

      function bidderEids(bidderEidMap) {
        return Object.fromEntries(
          Object.entries(bidderEidMap).map(([bidder, eidMap]) => [bidder, {
            user: {
              ext: {
                eids: eidsFrom(eidMap)
              }
            }
          }])
        );
      }
      describe('primary provider is restricted', () => {
        function setup() {
          config.setConfig({
            userSync: {
              idPriority: {
                mockId1: ['mockId1Module', 'mockId2Module', 'mockId3Module', 'mockId4Module'],
              },
              userIds: [
                { name: 'mockId1Module', bidders: ['bidderA'] },
                { name: 'mockId2Module', bidders: ['bidderA', 'bidderB'] },
                { name: 'mockId3Module', bidders: ['bidderC'] },
                { name: 'mockId4Module' }
              ]
            }
          });
        }

        it('should restrict ID if it comes from restricted modules', async () => {
          setup();
          const { global, bidder } = await enrich();
          expect(global).to.eql({});
          expect(bidder).to.eql(bidderEids({
            bidderA: {
              mockId1: 'mockId1Module'
            },
            bidderB: {
              mockId1: 'mockId2Module'
            },
            bidderC: {
              mockId1: 'mockId3Module'
            }
          }));
        });
        it('should use secondary module restrictions if ID comes from it', async () => {
          idValues.mockId1 = [];
          setup();
          const { global, bidder } = await enrich();
          expect(global).to.eql({});
          expect(bidder).to.eql(bidderEids({
            bidderA: {
              mockId1: 'mockId2Module'
            },
            bidderB: {
              mockId1: 'mockId2Module'
            },
            bidderC: {
              mockId1: 'mockId3Module'
            }
          }));
        });
        it('should not restrict if ID comes from unrestricted module', async () => {
          idValues.mockId1 = [];
          idValues.mockId2 = [];
          idValues.mockId3 = [];
          setup();
          const { global, bidder } = await enrich();
          expect(global.user.ext.eids).to.eql(eidsFrom({
            mockId1: 'mockId4Module'
          }));
          expect(bidder).to.eql({});
        });
      });
      describe('secondary provider is restricted', () => {
        function setup() {
          config.setConfig({
            userSync: {
              idPriority: {
                mockId1: ['mockId1Module', 'mockId2Module', 'mockId3Module', 'mockId4Module'],
              },
              userIds: [
                { name: 'mockId1Module' },
                { name: 'mockId2Module', bidders: ['bidderA'] },
                { name: 'mockId3Module', bidders: ['bidderA', 'bidderB'] },
                { name: 'mockId4Module', bidders: ['bidderC'] },
              ]
            }
          });
        }
        it('should not restrict if primary id is available', async () => {
          setup();
          const { global, bidder } = await enrich();
          expect(global.user.ext.eids).to.eql(eidsFrom({
            mockId1: 'mockId1Module'
          }));
          expect(bidder).to.eql({});
        });
        it('should use secondary modules\' restrictions if they provide the ID', async () => {
          idValues.mockId1 = [];
          setup();
          const { global, bidder } = await enrich();
          expect(global).to.eql({});
          expect(bidder).to.eql(bidderEids({
            bidderA: {
              mockId1: 'mockId2Module'
            },
            bidderB: {
              mockId1: 'mockId3Module'
            },
            bidderC: {
              mockId1: 'mockId4Module'
            }
          }));
        });
      });
    });

    it('should provide bidder-specific IDs, even when they conflict across bidders', () => {
      config.setConfig({
        userSync: {
          idPriority: {
            mockId1: ['mockId1Module', 'mockId3Module'],
          },
          userIds: [
            { name: 'mockId1Module', bidders: ['bidderA'] },
            { name: 'mockId3Module', bidders: ['bidderB'] },
          ]
        }
      });
      return enrich().then(({ global, bidder }) => {
        expect(global.user?.ext?.eids).to.not.exist;
        expect(bidder).to.eql(bidderEids({
          bidderA: {
            mockId1: 'mockId1Module'
          },
          bidderB: {
            mockId1: 'mockId3Module',
            mockId2: 'mockId3Module',
            mockId3: 'mockId3Module',
            mockId4: 'mockId3Module'
          }
        }));
      });
    });

    it('should not override pub-provided EIDS', () => {
      config.setConfig({
        userSync: {
          auctionDelay: 10,
          userIds: [
            { name: 'mockId1Module', bidders: ['bidderA', 'bidderB'] },
            { name: 'mockId4Module' },
          ]
        }
      });
      const globalEids = [{ pub: 'provided' }];
      const bidderAEids = [{ bidder: 'A' }];
      const fpd = {
        global: { user: { ext: { eids: globalEids } } },
        bidder: {
          bidderA: {
            user: { ext: { eids: bidderAEids } }
          }
        }
      };
      return enrich(fpd).then(({ global, bidder }) => {
        expect(global.user.ext.eids).to.eql(globalEids.concat(eidsFrom({
          mockId4: 'mockId4Module'
        })));
        expect(bidder.bidderA.user.ext.eids).to.eql(bidderAEids.concat(eidsFrom({
          mockId1: 'mockId1Module'
        })));
        expect(bidder.bidderB.user.ext.eids).to.eql(eidsFrom({
          mockId1: 'mockId1Module'
        }));
      });
    });

    it('adUnits and ortbFragments should not contain ids from a submodule that was disabled by activityControls', () => {
      const UNALLOWED_MODULE = 'mockId3';
      const ALLOWED_MODULE = 'mockId1';
      const UNALLOWED_MODULE_FULLNAME = UNALLOWED_MODULE + 'Module';
      const ALLOWED_MODULE_FULLNAME = ALLOWED_MODULE + 'Module';
      const bidders = ['bidderA', 'bidderB'];

      idValues = {
        [ALLOWED_MODULE]: [ALLOWED_MODULE],
        [UNALLOWED_MODULE]: [UNALLOWED_MODULE],
      };
      init(config);

      setSubmoduleRegistry([
        mockIdSubmodule(ALLOWED_MODULE),
        mockIdSubmodule(UNALLOWED_MODULE),
      ]);

      const unregisterRule = registerActivityControl(ACTIVITY_ENRICH_EIDS, 'ruleName', ({ componentName, init }) => {
        if (componentName === 'mockId3Module' && init === false) { return ({ allow: false, reason: "disabled" }); }
      });

      config.setConfig({
        userSync: {
          userIds: [
            { name: ALLOWED_MODULE_FULLNAME, bidders },
            { name: UNALLOWED_MODULE_FULLNAME, bidders },
          ]
        }
      });

      return getGlobal().getUserIdsAsync().then(() => {
        const ortb2Fragments = {
          global: {
            user: {}
          },
          bidder: {
            bidderA: {
              user: {}
            },
            bidderB: {
              user: {}
            }
          }
        };
        addIdData({ ortb2Fragments });

        bidders.forEach((bidderName) => {
          const userIdModules = ortb2Fragments.bidder[bidderName].user.ext.eids.map(eid => eid.source);
          expect(userIdModules).to.include(ALLOWED_MODULE + '.com');
          expect(userIdModules).to.not.include(UNALLOWED_MODULE + '.com');
        });

        unregisterRule();
      });
    });
  });
  describe('adUnitEidsHook', () => {
    let next, auction, ortb2Fragments;
    beforeEach(() => {
      next = sinon.stub();
      ortb2Fragments = {};
      adUnits = [{
        ...getAdUnitMock(),
        bids: [{ bidder: 'bidderA' }, { bidder: 'bidderB' }]
      }];
      auction = {
        getAdUnits: () => adUnits,
        getFPD: () => ortb2Fragments
      };
    });
    it('should not set userIdAsEids when no eids are provided', () => {
      adUnitEidsHook(next, auction);
      auction.getAdUnits().flatMap(au => au.bids).forEach(bid => {
        expect(bid.userIdAsEids).to.not.exist;
      });
    });
    it('should add global eids', () => {
      ortb2Fragments.global = {
        user: {
          ext: {
            eids: ['some-eid']
          }
        }
      };
      adUnitEidsHook(next, auction);
      auction.getAdUnits().flatMap(au => au.bids).forEach(bid => {
        expect(bid.userIdAsEids).to.eql(['some-eid']);
      });
    });
    it('should add bidder-specific eids', () => {
      ortb2Fragments.global = {
        user: {
          ext: {
            eids: ['global']
          }
        }
      };
      ortb2Fragments.bidder = {
        bidderA: {
          user: {
            ext: {
              eids: ['bidder']
            }
          }
        }
      };
      adUnitEidsHook(next, auction);
      auction.getAdUnits().flatMap(au => au.bids).forEach(bid => {
        const expected = bid.bidder === 'bidderA' ? ['global', 'bidder'] : ['global'];
        expect(bid.userIdAsEids).to.eql(expected);
      });
    });
    it('should add global eids to bidderless bids', () => {
      ortb2Fragments.global = {
        user: {
          ext: {
            eids: ['global']
          }
        }
      };
      delete adUnits[0].bids[0].bidder;
      adUnitEidsHook(next, auction);
      expect(adUnits[0].bids[0].userIdAsEids).to.eql(['global']);
    });
  });

  describe('generateSubmoduleContainers', () => {
    it('should properly map registry to submodule containers for empty previous submodule containers', () => {
      const previousSubmoduleContainers = [];
      const submoduleRegistry = [
        sharedIdSystemSubmodule,
        createMockIdSubmodule('mockId1Module', { id: { uid2: { id: 'uid2_value' } } }, null, null),
        createMockIdSubmodule('mockId2Module', { id: { uid2: { id: 'uid2_value' } } }, null, null),
      ];
      const configRegistry = [{ name: 'sharedId' }];
      const result = generateSubmoduleContainers({}, configRegistry, previousSubmoduleContainers, submoduleRegistry);
      expect(result).to.have.lengthOf(1);
      expect(result[0].submodule.name).to.eql('sharedId');
      expect(result[0].new).to.be.true;
      expect(result[0].dirty).to.be.true;
    });

    it('should properly map registry to submodule containers for non-empty previous submodule containers', () => {
      const previousSubmoduleContainers = [
        { submodule: { name: 'notSharedId' }, config: { name: 'notSharedId' } },
        { submodule: { name: 'notSharedId2' }, config: { name: 'notSharedId2' } },
      ];
      const submoduleRegistry = [
        sharedIdSystemSubmodule,
        createMockIdSubmodule('mockId1Module', { id: { uid2: { id: 'uid2_value' } } }, null, null),
        createMockIdSubmodule('mockId2Module', { id: { uid2: { id: 'uid2_value' } } }, null, null),
      ];
      const configRegistry = [{ name: 'sharedId' }];
      const result = generateSubmoduleContainers({}, configRegistry, previousSubmoduleContainers, submoduleRegistry);
      expect(result).to.have.lengthOf(1);
      expect(result[0].submodule.name).to.eql('sharedId');
      expect(result[0].new).to.be.true;
      expect(result[0].dirty).to.be.true;
    });

    it('should properly map registry to submodule containers for retainConfig flag', () => {
      const previousSubmoduleContainers = [
        { submodule: { name: 'shouldBeKept' }, config: { name: 'shouldBeKept' } },
      ];
      const submoduleRegistry = [
        sharedIdSystemSubmodule,
        createMockIdSubmodule('shouldBeKept', { id: { uid2: { id: 'uid2_value' } } }, null, null),
      ];
      const configRegistry = [{ name: 'sharedId' }];
      const result = generateSubmoduleContainers({ retainConfig: true }, configRegistry, previousSubmoduleContainers, submoduleRegistry);
      expect(result).to.have.lengthOf(2);
      expect(result[0].submodule.name).to.eql('sharedId');
      expect(result[0].new).to.be.true;
      expect(result[0].dirty).to.be.true;
      expect(result[1].submodule.name).to.eql('shouldBeKept');
      expect(result[1].new).to.be.false;
      expect(result[1].dirty).to.be.false;
    });

    it('should mark modules whose configuration has changed', () => {
      const previousSubmoduleContainers = [
        { submodule: { name: 'modified' }, config: { name: 'modified', auctionDelay: 300 } },
        { submodule: { name: 'unchanged' }, config: { name: 'unchanged', auctionDelay: 300 } },
      ];
      const submoduleRegistry = [
        createMockIdSubmodule('modified', { id: { uid2: { id: 'uid2_value' } } }, null, null),
        createMockIdSubmodule('new', { id: { uid2: { id: 'uid2_value' } } }, null, null),
        createMockIdSubmodule('unchanged', { id: { uid2: { id: 'uid2_value' } } }, null, null),
      ];
      const configRegistry = [
        { name: 'modified', auctionDelay: 200 },
        { name: 'new' },
        { name: 'unchanged', auctionDelay: 300 },
      ];
      const result = Object.fromEntries(
        generateSubmoduleContainers({ autoRefresh: true }, configRegistry, previousSubmoduleContainers, submoduleRegistry)
          .map(item => [item.submodule.name, item])
      );
      sinon.assert.match(result.modified, {
        dirty: true,
        new: false,
      });
      sinon.assert.match(result.new, {
        new: true,
        dirty: true,
      });
      sinon.assert.match(result.unchanged, {
        dirty: false,
        new: false,
      });
    });
  });
  describe('user id modules - enforceStorageType', () => {
    let warnLogSpy;
    const UID_MODULE_NAME = 'userIdModule';
    const cookieName = 'testCookie';
    const localStorageKey = 'testLocalStorageKey';
    const userSync = {
      userIds: [
        {
          name: UID_MODULE_NAME,
          storage: {
            type: STORAGE_TYPE_LOCALSTORAGE,
            name: 'storageName'
          }
        }
      ]
    };

    before(() => {
      setSubmoduleRegistry([
        createMockIdSubmodule(UID_MODULE_NAME, { id: { uid2: { id: 'uid2_value' } } }, null, []),
      ]);
    });

    beforeEach(() => {
      warnLogSpy = sinon.spy(utils, 'logWarn');
    });

    afterEach(() => {
      warnLogSpy.restore();
      getCoreStorageManager('test').setCookie(cookieName, '', EXPIRED_COOKIE_DATE);
      getCoreStorageManager('test').removeDataFromLocalStorage(localStorageKey);
    });

    it('should not warn when reading', () => {
      config.setConfig({ userSync });
      const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: UID_MODULE_NAME });
      storage.cookiesAreEnabled();
      sinon.assert.notCalled(warnLogSpy);
    });

    it('should warn and allow userId module to store data for enforceStorageType unset', () => {
      config.setConfig({ userSync });
      const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: UID_MODULE_NAME });
      storage.setCookie(cookieName, 'value', 20000);
      sinon.assert.calledWith(warnLogSpy, `${UID_MODULE_NAME} attempts to store data in ${STORAGE_TYPE_COOKIES} while configuration allows ${STORAGE_TYPE_LOCALSTORAGE}.`);
      expect(storage.getCookie(cookieName)).to.eql('value');
    });

    it('should not allow userId module to store data for enforceStorageType set to true', () => {
      config.setConfig({
        userSync: {
          enforceStorageType: true,
          ...userSync,
        }
      });
      const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: UID_MODULE_NAME });
      storage.setCookie(cookieName, 'value', 20000);
      expect(storage.getCookie(cookieName)).to.not.exist;
    });

    [
      `${STORAGE_TYPE_COOKIES}&${STORAGE_TYPE_LOCALSTORAGE}`,
      `${STORAGE_TYPE_LOCALSTORAGE}&${STORAGE_TYPE_COOKIES}`
    ].forEach(storageType => {
      describe(`with storage type '${storageType}'`, () => {
        const userIds = [
          {
            name: UID_MODULE_NAME,
            storage: {
              type: storageType,
              name: 'storageName'
            }
          }
        ];

        Object.entries({
          'unset': {},
          'set to true': { enforceStorageType: true }
        }).forEach(([desc, enforceConfig]) => {
          it(`should allow userId module to store data in cookies and local storage without warning for enforceStorageType ${desc}`, () => {
            config.setConfig({ userSync: { ...enforceConfig, userIds } });
            const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: UID_MODULE_NAME });
            storage.setCookie(cookieName, 'value', 20000);
            storage.setDataInLocalStorage(localStorageKey, 'value');
            expect(storage.getCookie(cookieName)).to.eql('value');
            expect(storage.getDataFromLocalStorage(localStorageKey)).to.eql('value');
            sinon.assert.notCalled(warnLogSpy);
          });
        });

        it('should not allow userId module to store data in a storage type that is not listed for enforceStorageType set to true', () => {
          config.setConfig({ userSync: { enforceStorageType: true, userIds } });
          expect(isActivityAllowed(ACTIVITY_ACCESS_DEVICE, activityParams(MODULE_TYPE_UID, UID_MODULE_NAME, {
            [ACTIVITY_PARAM_STORAGE_TYPE]: 'unlisted',
            [ACTIVITY_PARAM_STORAGE_WRITE]: true
          }))).to.be.false;
        });
      });
    });
  });
});
