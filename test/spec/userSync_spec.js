import { expect } from 'chai';
import { config } from 'src/config.js';
import { registerActivityControl, ruleRegistry } from '../../src/activities/rules.js';
import { ACTIVITY_SYNC_USER, ACTIVITY_TRANSMIT_PAGE_DETAIL } from '../../src/activities/activities.js';
import {
  ACTIVITY_PARAM_COMPONENT,
  ACTIVITY_PARAM_SYNC_TYPE,
  ACTIVITY_PARAM_SYNC_URL
} from '../../src/activities/params.js';
import { MODULE_TYPE_BIDDER } from '../../src/activities/modules.js';
// Use require since we need to be able to write to these vars
const utils = require('../../src/utils.js');
const pixels = require('../../src/utils/pixels.js');
const { newUserSync, USERSYNC_DEFAULT_CONFIG, internal } = require('../../src/userSync.js');

describe('user sync', function () {
  let triggerPixelStub;
  let logWarnStub;

  let shuffleStub;
  let getUniqueIdentifierStrStub;
  let insertUserSyncIframeStub;
  let politeTriggerPixelStub;
  let politeInsertUserSyncIframeStub;
  const idPrefix = 'test-generated-id-';
  let lastId = 0;
  const defaultUserSyncConfig = config.getConfig('userSync');
  let regRule, isAllowed;

  function mkUserSync(deps) {
    [regRule, isAllowed] = ruleRegistry();
    return newUserSync(Object.assign({
      regRule, isAllowed
    }, deps));
  }

  function newTestUserSync(configOverrides, disableBrowserCookies) {
    const thisConfig = Object.assign({}, defaultUserSyncConfig, configOverrides);
    return mkUserSync({
      config: thisConfig,
      browserSupportsCookies: !disableBrowserCookies,
    });
  }
  let clock;
  before(function () {
    clock = sinon.useFakeTimers();
  });

  after(function () {
    clock.restore();
  });

  beforeEach(function () {
    config.setConfig({ userSync: USERSYNC_DEFAULT_CONFIG });
    triggerPixelStub = sinon.stub(pixels, 'sendPixel');
    logWarnStub = sinon.stub(utils, 'logWarn');
    shuffleStub = sinon.stub(utils, 'shuffle').callsFake((array) => array.reverse());
    getUniqueIdentifierStrStub = sinon.stub(utils, 'getUniqueIdentifierStr').callsFake(() => idPrefix + (lastId += 1));
    insertUserSyncIframeStub = sinon.stub(internal, 'insertUserSyncIframe');
    politeTriggerPixelStub = sinon.stub(pixels, 'sendPolitePixel').callsFake((url) => {
      pixels.sendPixel(url);
    });
    politeInsertUserSyncIframeStub = sinon.stub(internal, 'politeInsertUserSyncIframe').callsFake((...args) => {
      internal.insertUserSyncIframe(...args);
    });
  });

  afterEach(function () {
    triggerPixelStub.restore();
    logWarnStub.restore();
    shuffleStub.restore();
    getUniqueIdentifierStrStub.restore();
    insertUserSyncIframeStub.restore();
    politeTriggerPixelStub.restore();
    politeInsertUserSyncIframeStub.restore();
    config.resetConfig();
  });

  it('should register and fire a pixel URL', function () {
    const userSync = newTestUserSync();
    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com');
  });

  it('should use polite pixels for image syncs', function () {
    const userSync = newTestUserSync({ usePoliteSync: true });

    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.syncUsers();

    expect(politeTriggerPixelStub.calledOnce).to.equal(true);
    expect(politeTriggerPixelStub.getCall(0).args[0]).to.equal('http://example.com');
  });

  it('should use politeInsertUserSyncIframe for iframe syncs', function () {
    const userSync = newTestUserSync({
      usePoliteSync: true,
      filterSettings: {
        iframe: {
          bidders: '*',
          filter: 'include'
        }
      }
    });

    const onCleanup = sinon.spy();
    userSync.registerSync('iframe', 'testBidder', 'http://example.com/iframe', onCleanup);
    userSync.syncUsers();

    expect(politeInsertUserSyncIframeStub.calledOnce).to.equal(true);
    expect(politeInsertUserSyncIframeStub.getCall(0).args[0]).to.equal('http://example.com/iframe');
    expect(politeInsertUserSyncIframeStub.getCall(0).args[3]).to.equal(onCleanup);
  });

  describe('removeUserSyncs', function () {
    const iframeConfig = {
      filterSettings: {
        iframe: {
          bidders: '*',
          filter: 'include'
        }
      }
    };

    it('should remove the sync iframes and return how many were removed', function () {
      const removeStub = sinon.stub(internal, 'removeUserSyncIframes').returns(2);
      try {
        const userSync = newTestUserSync(iframeConfig);
        expect(userSync.removeUserSyncs()).to.equal(2);
        expect(removeStub.calledOnce).to.equal(true);
      } finally {
        removeStub.restore();
      }
    });

    it('should pass the withChildFrames option through', function () {
      const removeStub = sinon.stub(internal, 'removeUserSyncIframes').returns(1);
      try {
        const userSync = newTestUserSync(iframeConfig);
        expect(userSync.removeUserSyncs({ withChildFrames: true })).to.equal(1);
        sinon.assert.calledWith(removeStub, { withChildFrames: true });
      } finally {
        removeStub.restore();
      }
    });

    it('should not prevent later syncs from inserting new iframes', function () {
      const userSync = newTestUserSync(iframeConfig);
      const removeStub = sinon.stub(internal, 'removeUserSyncIframes').returns(1);
      try {
        userSync.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
        userSync.syncUsers();
        expect(insertUserSyncIframeStub.calledOnce).to.equal(true);

        userSync.removeUserSyncs();

        userSync.registerSync('iframe', 'testBidder', 'http://example.com/iframe2');
        userSync.syncUsers();
        expect(insertUserSyncIframeStub.calledTwice).to.equal(true);
        expect(insertUserSyncIframeStub.getCall(1).args[0]).to.equal('http://example.com/iframe2');
      } finally {
        removeStub.restore();
      }
    });
  });

  it('should NOT fire a sync if a rule blocks syncUser', () => {
    const userSync = newTestUserSync();
    regRule(ACTIVITY_SYNC_USER, 'testRule', (params) => {
      if (
        params[ACTIVITY_PARAM_COMPONENT] === `${MODULE_TYPE_BIDDER}.testBidder` &&
        params[ACTIVITY_PARAM_SYNC_TYPE] === 'image' &&
        params[ACTIVITY_PARAM_SYNC_URL] === 'http://example.com'
      ) {
        return { allow: false };
      }
    });
    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.syncUsers();
    expect(triggerPixelStub.called).to.be.false;
  });

  it('should clear queue after sync', function () {
    const userSync = newTestUserSync();
    userSync.syncUsers();
    expect(triggerPixelStub.callCount).to.equal(0);
  });

  it('should delay firing a pixel by the expected amount', function () {
    const userSync = newTestUserSync();
    userSync.registerSync('image', 'testBidder', 'http://example.com');
    // This implicitly tests cookie and browser support
    userSync.syncUsers(999);
    clock.tick(1000);
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
  });

  it('should register and fires multiple pixel URLs', function () {
    const userSync = newTestUserSync();
    userSync.registerSync('image', 'testBidder', 'http://example.com/1');
    userSync.registerSync('image', 'testBidder', 'http://example.com/2');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.include('http://example.com/');
    expect(triggerPixelStub.getCall(1)).to.not.be.null;
    expect(triggerPixelStub.getCall(1).args[0]).to.exist.and.to.include('http://example.com/');
    expect(triggerPixelStub.getCall(2)).to.be.null;
  });

  it('should not register pixel URL since it is not supported', function () {
    const userSync = newTestUserSync({
      filterSettings: {
        image: {
          bidders: '*',
          filter: 'exclude'
        }
      }
    });
    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.be.null;
  });

  it('should register and load an iframe', function () {
    const userSync = newTestUserSync({
      filterSettings: {
        iframe: {
          bidders: '*',
          filter: 'include'
        }
      }
    });
    const onCleanup = sinon.spy();
    userSync.registerSync('iframe', 'testBidder', 'http://example.com/iframe', onCleanup);
    userSync.syncUsers();
    expect(insertUserSyncIframeStub.getCall(0).args[0]).to.equal('http://example.com/iframe');
    expect(insertUserSyncIframeStub.getCall(0).args[3]).to.equal(onCleanup);
  });

  describe('referrer policy', () => {
    let resetRule;
    beforeEach(() => {
      resetRule = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', (params) => {
        if (params.component === 'bidder.deniedBidder') return { allow: false };
      });
    });
    afterEach(() => {
      resetRule();
    });

    function fireSyncs(type, usePoliteSync) {
      const userSync = newTestUserSync({
        usePoliteSync,
        filterSettings: { [type]: { bidders: '*', filter: 'include' } }
      });
      userSync.registerSync(type, 'allowedBidder', 'http://example.com/allowed');
      userSync.registerSync(type, 'deniedBidder', 'http://example.com/denied');
      userSync.syncUsers();
    }

    function policiesByUrl(stub, getPolicy) {
      return Object.fromEntries(stub.getCalls().map(call => [call.args[0], getPolicy(call.args)]));
    }

    [false, true].forEach(usePoliteSync => {
      describe(`with usePoliteSync = ${usePoliteSync}`, () => {
        it('should restrict the referrer of image syncs only for bidders denied transmitPageDetail', () => {
          fireSyncs('image', usePoliteSync);
          const stub = usePoliteSync ? politeTriggerPixelStub : triggerPixelStub;
          expect(policiesByUrl(stub, args => args[1].referrerPolicy)).to.eql({
            'http://example.com/allowed': undefined,
            'http://example.com/denied': 'no-referrer'
          });
        });

        it('should restrict the referrer of iframe syncs only for bidders denied transmitPageDetail', () => {
          fireSyncs('iframe', usePoliteSync);
          const stub = usePoliteSync ? politeInsertUserSyncIframeStub : insertUserSyncIframeStub;
          expect(policiesByUrl(stub, args => args[4])).to.eql({
            'http://example.com/allowed': undefined,
            'http://example.com/denied': 'no-referrer'
          });
        });
      });
    });

    it('should restrict the referrer of all syncs when pageDetail.reduce is set', () => {
      config.setConfig({ pageDetail: { reduce: true } });
      fireSyncs('image', false);
      expect(Object.values(policiesByUrl(triggerPixelStub, args => args[1].referrerPolicy))).to.eql(['no-referrer', 'no-referrer']);
    });
  });

  it('should stop triggering user syncs after bidderDone', function () {
    const userSync = newTestUserSync({ pixelEnabled: true });
    userSync.registerSync('image', 'testBidder', 'http://example.com/1');
    userSync.bidderDone('testBidder');
    userSync.syncUsers();
    userSync.registerSync('image', 'testBidder', 'http://example.com/2');
    userSync.registerSync('image', 'testBidder2', 'http://example.com/3');
    userSync.syncUsers();
    expect(triggerPixelStub.callCount).to.equal(2);
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(triggerPixelStub.getCall(1)).to.not.be.null;
    expect(triggerPixelStub.getCall(1).args[0]).to.exist.and.to.equal('http://example.com/3');
  });

  it('should not fire syncs if cookies are not supported', function () {
    const userSync = newTestUserSync({ pixelEnabled: true }, true);
    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.be.null;
  });

  it('should prevent registering invalid type', function () {
    const userSync = newTestUserSync();
    userSync.registerSync('invalid', 'testBidder', 'http://example.com');
    expect(logWarnStub.getCall(0).args[0]).to.exist;
  });

  it('should expose the syncUsers method for the publisher to manually trigger syncs', function () {
    // triggerUserSyncs should do nothing by default
    let userSync = newTestUserSync();
    let syncUsersSpy = sinon.spy(userSync, 'syncUsers');
    userSync.triggerUserSyncs();
    expect(syncUsersSpy.notCalled).to.be.true;
    // triggerUserSyncs should trigger syncUsers if enableOverride is on
    userSync = newTestUserSync({ enableOverride: true });
    syncUsersSpy = sinon.spy(userSync, 'syncUsers');
    userSync.triggerUserSyncs();
    expect(syncUsersSpy.called).to.be.true;
  });

  it('should limit the number of syncs per bidder', function () {
    const userSync = newTestUserSync({ syncsPerBidder: 2 });
    userSync.registerSync('image', 'testBidder', 'http://example.com/1');
    userSync.registerSync('image', 'testBidder', 'http://example.com/2');
    userSync.registerSync('image', 'testBidder', 'http://example.com/3');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.match(/^http:\/\/example\.com\/[12]/);
    expect(triggerPixelStub.getCall(1)).to.not.be.null;
    expect(triggerPixelStub.getCall(1).args[0]).to.exist.and.to.match(/^http:\/\/example\.com\/[12]/);
    expect(triggerPixelStub.getCall(2)).to.be.null;
  });

  it('should not limit the number of syncs per bidder when set to 0', function () {
    const userSync = newTestUserSync({ syncsPerBidder: 0 });
    userSync.registerSync('image', 'testBidder', 'http://example.com/1');
    userSync.registerSync('image', 'testBidder', 'http://example.com/2');
    userSync.registerSync('image', 'testBidder', 'http://example.com/3');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.match(/^http:\/\/example\.com\/[123]/);
    expect(triggerPixelStub.getCall(1)).to.not.be.null;
    expect(triggerPixelStub.getCall(1).args[0]).to.exist.and.to.match(/^http:\/\/example\.com\/[123]/);
    expect(triggerPixelStub.getCall(2)).to.not.be.null;
    expect(triggerPixelStub.getCall(2).args[0]).to.exist.and.to.match(/^http:\/\/example\.com\/[123]/);
  });

  it('should balance out bidder requests', function () {
    const userSync = newTestUserSync();
    userSync.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync.registerSync('image', 'atestBidder', 'http://example.com/3');
    userSync.registerSync('image', 'btestBidder', 'http://example.com/2');
    userSync.syncUsers();
    // The stubbed shuffle function should just reverse the order
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com/2');
    expect(triggerPixelStub.getCall(1)).to.not.be.null;
    expect(triggerPixelStub.getCall(1).args[0]).to.exist.and.to.equal('http://example.com/3');
    expect(triggerPixelStub.getCall(2)).to.not.be.null;
    expect(triggerPixelStub.getCall(2).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(triggerPixelStub.getCall(3)).to.be.null;
  });

  it('should disable user sync', function () {
    const userSync = newTestUserSync({ syncEnabled: false });
    userSync.registerSync('pixel', 'testBidder', 'http://example.com');
    expect(logWarnStub.getCall(0).args[0]).to.exist;
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.be.null;
  });

  it('should only sync enabled bidders', function () {
    const userSync = newTestUserSync({
      filterSettings: {
        image: {
          bidders: ['testBidderA'],
          filter: 'include'
        }
      }
    });
    userSync.registerSync('image', 'testBidderA', 'http://example.com/1');
    userSync.registerSync('image', 'testBidderB', 'http://example.com/2');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.include('http://example.com/');
    expect(triggerPixelStub.getCall(1)).to.be.null;
  });

  it('should register config set after instantiation', function () {
    // start with userSync off
    const userSync = newTestUserSync({ syncEnabled: false });
    // turn it on with setConfig()
    config.setConfig({ userSync: { syncEnabled: true } });
    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com');
  });

  it('should register both image and iframe pixels with filterSettings.all config', function () {
    const userSync = newTestUserSync({
      filterSettings: {
        all: {
          bidders: ['atestBidder', 'testBidder'],
          filter: 'include'
        },
      }
    });
    userSync.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(insertUserSyncIframeStub.getCall(0)).to.not.be.null;
    expect(insertUserSyncIframeStub.getCall(0).args[0]).to.equal('http://example.com/iframe');
  });

  it('should register iframe and not register image pixels based on filterSettings config', function () {
    const userSync = newTestUserSync({
      filterSettings: {
        image: {
          bidders: '*',
          filter: 'exclude'
        },
        iframe: {
          bidders: ['testBidder']
        }
      }
    });
    userSync.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.be.null;
    expect(insertUserSyncIframeStub.getCall(0)).to.not.be.null;
    expect(insertUserSyncIframeStub.getCall(0).args[0]).to.equal('http://example.com/iframe');
  });

  it('should throw a warning and default to basic resgistration rules when filterSettings config is invalid', function () {
    // invalid config - passed invalid filter option
    const userSync1 = newTestUserSync({
      filterSettings: {
        iframe: {
          bidders: ['testBidder'],
          filter: 'includes'
        }
      }
    });
    userSync1.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync1.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync1.syncUsers();
    expect(logWarnStub.getCall(0).args[0]).to.exist;
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(insertUserSyncIframeStub.getCall(0)).to.be.null;

    // invalid config - bidders is not an array of strings
    const userSync2 = newTestUserSync({
      filterSettings: {
        iframe: {
          bidders: ['testBidder', 0],
          filter: 'include'
        }
      }
    });
    userSync2.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync2.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync2.syncUsers();
    expect(logWarnStub.getCall(1).args[0]).to.exist;
    expect(triggerPixelStub.getCall(1)).to.not.be.null;
    expect(triggerPixelStub.getCall(1).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(insertUserSyncIframeStub.getCall(0)).to.be.null;

    // invalid config - bidders list includes wildcard
    const userSync3 = newTestUserSync({
      filterSettings: {
        iframe: {
          bidders: ['testBidder', '*'],
          filter: 'include'
        }
      }
    });
    userSync3.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync3.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync3.syncUsers();
    expect(logWarnStub.getCall(2).args[0]).to.exist;
    expect(triggerPixelStub.getCall(2)).to.not.be.null;
    expect(triggerPixelStub.getCall(2).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(insertUserSyncIframeStub.getCall(0)).to.be.null;

    // invalid config - incorrect wildcard
    const userSync4 = newTestUserSync({
      filterSettings: {
        iframe: {
          bidders: '***',
          filter: 'include'
        }
      }
    });
    userSync4.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync4.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync4.syncUsers();
    expect(logWarnStub.getCall(3).args[0]).to.exist;
    expect(triggerPixelStub.getCall(3)).to.not.be.null;
    expect(triggerPixelStub.getCall(3).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(insertUserSyncIframeStub.getCall(0)).to.be.null;

    // invalid config - missing bidders field
    const userSync5 = newTestUserSync({
      filterSettings: {
        iframe: {
          filter: 'include'
        }
      }
    });
    userSync5.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync5.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync5.syncUsers();
    expect(logWarnStub.getCall(4).args[0]).to.exist;
    expect(triggerPixelStub.getCall(4)).to.not.be.null;
    expect(triggerPixelStub.getCall(4).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(insertUserSyncIframeStub.getCall(0)).to.be.null;
  });

  it('should overwrite logic of deprecated fields when filterSettings is defined', function () {
    const userSync = newTestUserSync({
      pixelsEnabled: false,
      iframeEnabled: true,
      enabledBidders: ['ctestBidder'],
      filterSettings: {
        image: {
          bidders: '*',
          filter: 'include'
        },
        iframe: {
          bidders: ['testBidder'],
          filter: 'exclude'
        }
      }
    });
    userSync.registerSync('image', 'atestBidder', 'http://example.com/1');
    userSync.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com/1');
    expect(insertUserSyncIframeStub.getCall(0)).to.be.null;
  });

  it('should still allow default image syncs if setConfig only defined iframe', function () {
    const userSync = mkUserSync({
      config: config.getConfig('userSync'),
      browserSupportsCookies: true
    });

    config.setConfig({
      userSync: {
        filterSettings: {
          iframe: {
            bidders: ['bidderXYZ'],
            filter: 'include'
          }
        }
      }
    });

    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.registerSync('iframe', 'bidderXYZ', 'http://example.com/iframe');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com');
    expect(insertUserSyncIframeStub.getCall(0).args[0]).to.equal('http://example.com/iframe');
  });

  it('should not fire image pixel for a bidder if iframe pixel is fired for same bidder', function() {
    const userSync = mkUserSync({
      config: config.getConfig('userSync'),
      browserSupportsCookies: true
    });

    config.setConfig({
      userSync: {
        filterSettings: {
          iframe: {
            bidders: ['bidderXYZ'],
            filter: 'include'
          }
        }
      }
    });
    // we are registering iframe and image sync for bidderXYZ and we expect image sync not to execute.
    userSync.registerSync('image', 'testBidder', 'http://testBidder.example.com/image');
    userSync.registerSync('iframe', 'bidderXYZ', 'http://bidderXYZ.example.com/iframe');
    userSync.registerSync('image', 'bidderXYZ', 'http://bidderXYZ.example.com/image');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://testBidder.example.com/image');
    expect(triggerPixelStub.callCount).to.equal(1); // should not be 2 for 2 registered image syncs
    expect(insertUserSyncIframeStub.getCall(0).args[0]).to.equal('http://bidderXYZ.example.com/iframe');
  });

  it('should override default image syncs if setConfig used image filter', function () {
    const userSync = mkUserSync({
      config: config.getConfig('userSync'),
      browserSupportsCookies: true
    });

    config.setConfig({
      userSync: {
        filterSettings: {
          image: {
            bidders: ['bidderXYZ'],
            filter: 'exclude'
          }
        }
      }
    });

    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.registerSync('image', 'bidderXYZ', 'http://example.com/image-blocked');
    userSync.syncUsers();
    expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com');
    expect(triggerPixelStub.getCall(1)).to.be.null;
  });

  it('should override default image syncs if setConfig used all filter', function() {
    const userSync = mkUserSync({
      config: config.getConfig('userSync'),
      browserSupportsCookies: true
    });

    config.setConfig({
      userSync: {
        filterSettings: {
          all: {
            bidders: ['bidderXYZ'],
            filter: 'exclude'
          }
        }
      }
    });

    userSync.registerSync('image', 'testBidder', 'http://example.com');
    userSync.registerSync('image', 'bidderXYZ', 'http://example.com/image-blocked');
    userSync.registerSync('iframe', 'testBidder', 'http://example.com/iframe');
    userSync.registerSync('iframe', 'bidderXYZ', 'http://example.com/iframe-blocked');
    userSync.syncUsers();
    // expect(triggerPixelStub.getCall(0)).to.not.be.null;
    expect(triggerPixelStub.getCall(0)).to.be.null;// image sync will not execute as iframe sync has executed for same bidder
    // expect(triggerPixelStub.getCall(0).args[0]).to.exist.and.to.equal('http://example.com');
    expect(triggerPixelStub.getCall(1)).to.be.null;
    expect(insertUserSyncIframeStub.getCall(0).args[0]).to.equal('http://example.com/iframe');
    expect(insertUserSyncIframeStub.getCall(1)).to.be.null;
  });

  describe('publicAPI', function () {
    describe('canBidderRegisterSync', function () {
      describe('with filterSettings', function () {
        it('should return false if filter settings does not allow it', function () {
          const userSync = mkUserSync({
            config: {
              filterSettings: {
                image: {
                  bidders: '*',
                  filter: 'include'
                },
                iframe: {
                  bidders: ['testBidder'],
                  filter: 'include'
                }
              }
            }
          });
          expect(userSync.canBidderRegisterSync('iframe', 'otherTestBidder')).to.equal(false);
        });
        it('should return false for iframe if there is no iframe filterSettings', function () {
          const userSync = mkUserSync({
            config: {
              syncEnabled: true,
              filterSettings: {
                image: {
                  bidders: '*',
                  filter: 'include'
                }
              },
              syncsPerBidder: 5,
              syncDelay: 3000,
              auctionDelay: 0
            }
          });

          expect(userSync.canBidderRegisterSync('iframe', 'otherTestBidder')).to.equal(false);
        });
        it('should return true if filter settings does allow it', function () {
          const userSync = mkUserSync({
            config: {
              filterSettings: {
                image: {
                  bidders: '*',
                  filter: 'include'
                },
                iframe: {
                  bidders: ['testBidder'],
                  filter: 'include'
                }
              }
            }
          });
          expect(userSync.canBidderRegisterSync('iframe', 'testBidder')).to.equal(true);
        });
      });
      describe('almost deprecated - without filterSettings', function () {
        describe('enabledBidders contains testBidder', function () {
          it('should return false if type is iframe and iframeEnabled is false', function () {
            const userSync = mkUserSync({
              config: {
                filterSettings: {
                  iframe: {
                    bidders: ['testBidder'],
                    filter: 'exclude'
                  }
                }
              }
            });
            expect(userSync.canBidderRegisterSync('iframe', 'testBidder')).to.equal(false);
          });

          it('should return true if type is iframe and iframeEnabled is true', function () {
            const userSync = mkUserSync({
              config: {
                pixelEnabled: true,
                iframeEnabled: true,
                enabledBidders: ['testBidder'],
              }
            });
            expect(userSync.canBidderRegisterSync('iframe', 'testBidder')).to.equal(true);
          });

          it('should return false if type is image and pixelEnabled is false', function () {
            const userSync = mkUserSync({
              config: {
                filterSettings: {
                  image: {
                    bidders: ['testBidder'],
                    filter: 'exclude'
                  }
                }
              }
            });
            expect(userSync.canBidderRegisterSync('image', 'testBidder')).to.equal(false);
          });

          it('should return true if type is image and pixelEnabled is true', function () {
            const userSync = mkUserSync({
              config: {
                pixelEnabled: true,
                iframeEnabled: true,
                enabledBidders: ['testBidder'],
              }
            });
            expect(userSync.canBidderRegisterSync('image', 'testBidder')).to.equal(true);
          });
        });

        describe('enabledBidders does not container testBidder', function () {
          it('should return false since testBidder is not in enabledBidders', function () {
            const userSync = mkUserSync({
              config: {
                filterSettings: {
                  image: {
                    bidders: ['otherTestBidder'],
                    filter: 'include'
                  },
                  iframe: {
                    bidders: ['otherTestBidder'],
                    filter: 'include'
                  }
                }
              }
            });
            expect(userSync.canBidderRegisterSync('iframe', 'testBidder')).to.equal(false);
          });
        });
      });
    });
  });
});

describe('user sync iframes', () => {
  const { insertUserSyncIframe, politeInsertUserSyncIframe, removeUserSyncIframes } = require('../../src/userSync.js');
  let preexisting;
  const newIframes = () => Array.from(document.querySelectorAll('iframe')).filter(f => !preexisting.has(f));

  function addChildFrame(iframe) {
    const doc = iframe.contentDocument;
    (doc.body ?? doc.documentElement).appendChild(doc.createElement('iframe'));
  }

  beforeEach(() => {
    removeUserSyncIframes();
    preexisting = new Set(document.querySelectorAll('iframe'));
  });
  afterEach(() => removeUserSyncIframes());

  it('inserts the iframe into the document', () => {
    insertUserSyncIframe('about:blank');
    expect(newIframes().length).to.equal(1);
    expect(newIframes()[0].parentNode).to.equal(document.documentElement);
  });

  it('does not set a referrer policy on the iframe by default', () => {
    insertUserSyncIframe('about:blank');
    expect(newIframes()[0].hasAttribute('referrerpolicy')).to.be.false;
  });

  it('sets the referrer policy it is given on the iframe', () => {
    insertUserSyncIframe('about:blank', undefined, undefined, undefined, 'no-referrer');
    expect(newIframes()[0].getAttribute('referrerpolicy')).to.eql('no-referrer');
  });

  it('uses background scheduling for politeInsertUserSyncIframe', () => {
    const originalScheduler = window.scheduler;
    window.scheduler = {
      postTask: sinon.stub().callsFake((task) => {
        task();
        return Promise.resolve();
      })
    };
    try {
      politeInsertUserSyncIframe('about:blank');
      expect(window.scheduler.postTask.calledOnce).to.equal(true);
      expect(newIframes().length).to.equal(1);
    } finally {
      window.scheduler = originalScheduler;
    }
  });

  it('removes every sync iframe of this instance and returns how many were removed', () => {
    [1, 2, 3].forEach(() => insertUserSyncIframe('about:blank'));
    const iframes = newIframes();
    expect(iframes.length).to.equal(3);
    expect(removeUserSyncIframes()).to.equal(3);
    iframes.forEach(iframe => expect(iframe.parentNode).to.equal(null));
    expect(newIframes().length).to.equal(0);
  });

  it('notifies a sync iframe consumer before removing its iframe', () => {
    let wasAttachedDuringCleanup;
    let iframe;
    const onCleanup = sinon.spy(() => {
      wasAttachedDuringCleanup = iframe.parentNode != null;
    });
    insertUserSyncIframe('about:blank', undefined, undefined, onCleanup);
    iframe = newIframes()[0];

    expect(removeUserSyncIframes()).to.equal(1);

    expect(onCleanup.calledOnce).to.equal(true);
    expect(wasAttachedDuringCleanup).to.equal(true);
    expect(iframe.parentNode).to.equal(null);
  });

  it('leaves iframes it did not insert alone', () => {
    const foreign = document.createElement('iframe');
    document.body.appendChild(foreign);
    try {
      insertUserSyncIframe('about:blank');
      expect(newIframes().length).to.equal(2);
      expect(removeUserSyncIframes()).to.equal(1);
      expect(foreign.parentNode).to.equal(document.body);
      expect(newIframes()).to.eql([foreign]);
    } finally {
      foreign.parentNode.removeChild(foreign);
    }
  });

  it('calls done once when the iframe is removed, even if it loads too', async () => {
    const done = sinon.spy();
    insertUserSyncIframe('about:blank', done);
    removeUserSyncIframes();
    sinon.assert.calledOnce(done);
    await new Promise(resolve => setTimeout(resolve, 0));
    sinon.assert.calledOnce(done);
  });

  it('does nothing when there is no sync iframe', () => {
    expect(removeUserSyncIframes()).to.equal(0);
  });

  it('does not stop later syncs from inserting new iframes', () => {
    insertUserSyncIframe('about:blank');
    removeUserSyncIframes();
    insertUserSyncIframe('about:blank');
    expect(newIframes().length).to.equal(1);
    expect(newIframes()[0].parentNode).to.equal(document.documentElement);
  });

  describe('withChildFrames', () => {
    it('removes only the sync iframes that have created frames of their own', () => {
      [1, 2, 3].forEach(() => insertUserSyncIframe('about:blank'));
      const [fanOut, simple, otherFanOut] = newIframes();
      addChildFrame(fanOut);
      addChildFrame(otherFanOut);

      expect(removeUserSyncIframes({ withChildFrames: true })).to.equal(2);

      expect(fanOut.parentNode).to.equal(null);
      expect(otherFanOut.parentNode).to.equal(null);
      expect(newIframes()).to.eql([simple]);
    });

    it('notifies the consumer of a removed sync iframe', () => {
      const onCleanup = sinon.spy();
      insertUserSyncIframe('about:blank', undefined, undefined, onCleanup);
      addChildFrame(newIframes()[0]);
      removeUserSyncIframes({ withChildFrames: true });
      expect(onCleanup.calledOnce).to.equal(true);
    });

    it('leaves sync iframes without child frames, so a later call can still remove them', () => {
      insertUserSyncIframe('about:blank');
      expect(removeUserSyncIframes({ withChildFrames: true })).to.equal(0);
      expect(newIframes().length).to.equal(1);
      expect(removeUserSyncIframes()).to.equal(1);
    });
  });

  describe('automatic removal', () => {
    let clock, logWarnStub;

    function insert(onCleanup) {
      insertUserSyncIframe('about:blank', undefined, undefined, onCleanup);
      return newIframes().pop();
    }

    function setRemoval(removeIframes) {
      config.setConfig({ userSync: { removeIframes } });
    }

    beforeEach(() => {
      clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      logWarnStub = sinon.stub(utils, 'logWarn');
    });

    afterEach(() => {
      removeUserSyncIframes();
      clock.restore();
      logWarnStub.restore();
      config.resetConfig();
    });

    it('is on by default, removing every sync iframe 15s after it is inserted', () => {
      const onCleanup = sinon.spy();
      const iframe = insert(onCleanup);
      clock.tick(14999);
      expect(iframe.parentNode).to.not.equal(null);
      clock.tick(1);
      expect(iframe.parentNode).to.equal(null);
      expect(onCleanup.calledOnce).to.equal(true);
      sinon.assert.notCalled(logWarnStub);
    });

    it('warns when it removes a sync iframe that created frames', () => {
      const iframe = insert();
      addChildFrame(iframe);
      clock.tick(15000);
      expect(iframe.parentNode).to.equal(null);
      sinon.assert.calledWith(logWarnStub, sinon.match('created 1 frame(s)'));
    });

    it('removes sync iframes with child frames earlier when withChildFrames < all', () => {
      setRemoval({ withChildFrames: 1000, all: 5000 });
      const fanOut = insert();
      const simple = insert();
      addChildFrame(fanOut);
      clock.tick(1000);
      expect(fanOut.parentNode).to.equal(null);
      expect(simple.parentNode).to.not.equal(null);
      clock.tick(3999);
      expect(simple.parentNode).to.not.equal(null);
      clock.tick(1);
      expect(simple.parentNode).to.equal(null);
    });

    it('can skip a step', () => {
      setRemoval({ withChildFrames: false, all: 1000 });
      const iframe = insert();
      addChildFrame(iframe);
      clock.tick(999);
      expect(iframe.parentNode).to.not.equal(null);
      clock.tick(1);
      expect(iframe.parentNode).to.equal(null);
    });

    it('can be turned off', () => {
      setRemoval(false);
      const iframe = insert();
      addChildFrame(iframe);
      clock.tick(60000);
      expect(iframe.parentNode).to.not.equal(null);
    });

    it('follows the current config', () => {
      setRemoval(false);
      setRemoval({ all: 1000 });
      const iframe = insert();
      clock.tick(1000);
      expect(iframe.parentNode).to.equal(null);
    });

    it('goes back to the defaults after resetConfig', () => {
      setRemoval(false);
      config.resetConfig();
      const iframe = insert();
      clock.tick(15000);
      expect(iframe.parentNode).to.equal(null);
    });

    [['5000'], [-1], [Infinity], [NaN]].forEach(([delay]) => {
      it(`warns and uses the default for an invalid delay: ${delay}`, () => {
        setRemoval({ all: delay });
        const iframe = insert();
        sinon.assert.calledWith(logWarnStub, sinon.match('userSync.removeIframes.all'));
        logWarnStub.resetHistory();
        insert();
        sinon.assert.notCalled(logWarnStub);
        clock.tick(14999);
        expect(iframe.parentNode).to.not.equal(null);
        clock.tick(1);
        expect(iframe.parentNode).to.equal(null);
      });
    });

    it('cancels its timer when the iframe is removed manually', () => {
      insert();
      expect(clock.countTimers()).to.equal(1);
      removeUserSyncIframes();
      expect(clock.countTimers()).to.equal(0);
    });
  });
});

describe('browserSupportsUserSyncCookies', () => {
  const { browserSupportsUserSyncCookies } = require('../../src/userSync.js');
  const DETECTORS = {
    safari: 'isSafariBrowser',
    firefox: 'isFirefoxBrowser',
    chromeIOS: 'isChromeIOSBrowser'
  };
  let sandbox;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    Object.values(DETECTORS).forEach(detector => sandbox.stub(utils, detector).returns(false));
    config.resetConfig();
  });

  afterEach(() => {
    sandbox.restore();
    config.resetConfig();
  });

  it('returns true on a browser that is not restricted', () => {
    expect(browserSupportsUserSyncCookies()).to.be.true;
  });

  Object.entries(DETECTORS).forEach(([browser, detector]) => {
    describe(`on ${browser}`, () => {
      beforeEach(() => {
        utils[detector].returns(true);
      });

      it('returns false by default', () => {
        expect(browserSupportsUserSyncCookies()).to.be.false;
      });

      it(`returns true when allowRestrictedBrowsers includes '${browser}'`, () => {
        config.setConfig({ userSync: { allowRestrictedBrowsers: [browser] } });
        expect(browserSupportsUserSyncCookies()).to.be.true;
      });

      it(`returns false when allowRestrictedBrowsers only lists other browsers`, () => {
        const others = Object.keys(DETECTORS).filter(b => b !== browser);
        config.setConfig({ userSync: { allowRestrictedBrowsers: others } });
        expect(browserSupportsUserSyncCookies()).to.be.false;
      });

      it('returns false when the browser is allowed but device access is off', () => {
        config.setConfig({ deviceAccess: false, userSync: { allowRestrictedBrowsers: [browser] } });
        expect(browserSupportsUserSyncCookies()).to.be.false;
      });
    });
  });

  it('ignores an allowRestrictedBrowsers value that is not an array', () => {
    utils.isFirefoxBrowser.returns(true);
    config.setConfig({ userSync: { allowRestrictedBrowsers: 'firefox' } });
    expect(browserSupportsUserSyncCookies()).to.be.false;
  });

  it('checks the config on every call, so a publisher can enable it after consent', () => {
    utils.isFirefoxBrowser.returns(true);
    expect(browserSupportsUserSyncCookies()).to.be.false;
    config.setConfig({ userSync: { allowRestrictedBrowsers: ['firefox'] } });
    expect(browserSupportsUserSyncCookies()).to.be.true;
  });
});
