import sinon from 'sinon';
import {
  mobkoiIdSubmodule,
  storage,
  PROD_PREBID_JS_INTEGRATION_BASE_URL,
  EQUATIV_NETWORK_ID,
  EQUATIV_SAS_ID_TIMEOUT_MS,
  utils as mobkoiUtils
} from 'modules/mobkoiIdSystem';
import * as prebidUtils from 'src/utils';
import { registerActivityControl } from 'src/activities/rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from 'src/activities/activities.js';

const TEST_SAS_ID = 'test-sas-id';
const TEST_INTEGRATION_ENDPOINT = 'https://mocha.test.integration.com';
const TEST_CONSENT_STRING = 'test-consent-string';

function decodeFullUrl(url) {
  return decodeURIComponent(url);
}

describe('mobkoiIdSystem', function () {
  let sandbox,
    getCookieStub,
    setCookieStub,
    cookiesAreEnabledStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    sandbox.stub(prebidUtils, 'logInfo');
    sandbox.stub(prebidUtils, 'logError');

    getCookieStub = sandbox.stub(storage, 'getCookie');
    setCookieStub = sandbox.stub(storage, 'setCookie');
    cookiesAreEnabledStub = sandbox.stub(storage, 'cookiesAreEnabled');
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('decode', function () {
    it('should return undefined if value is empty', function () {
      expect(mobkoiIdSubmodule.decode()).to.be.undefined;
    });

    it('should return an object with the module name as key if value is provided', function () {
      const value = 'test-value';
      expect(mobkoiIdSubmodule.decode(value)).to.deep.equal({ mobkoiId: value });
    });
  });

  describe('getId', function () {
    const userSyncOptions = {
      storage: {
        type: 'cookie',
        name: '_mobkoi_Id',
        expires: 30, // days
      }
    };

    it('should return null id if cookies are not enabled', function () {
      cookiesAreEnabledStub.returns(false);
      const result = mobkoiIdSubmodule.getId(userSyncOptions);
      expect(result).to.deep.equal({ id: null });
    });

    it('should return existing id from cookie if available in cookie', function () {
      const testId = 'existing-id';
      cookiesAreEnabledStub.returns(true);
      getCookieStub.returns(testId);
      const result = mobkoiIdSubmodule.getId(userSyncOptions);

      expect(result).to.deep.equal({ id: testId });
    });

    it('should return a callback function if id is not available in cookie', function () {
      cookiesAreEnabledStub.returns(true);
      getCookieStub.returns(null);
      const result = mobkoiIdSubmodule.getId(userSyncOptions);

      expect(result).to.have.property('callback').that.is.a('function');
    });

    function runCallbackWith(sasId) {
      cookiesAreEnabledStub.returns(true);
      getCookieStub.returns(null);
      sandbox.stub(mobkoiUtils, 'requestEquativSasId')
        .callsFake((_syncUserOptions, _consentObject, onCompleteCallback) => onCompleteCallback(sasId));
      const done = sinon.spy();
      mobkoiIdSubmodule.getId(userSyncOptions).callback(done);
      return done;
    }

    it('should pass the fetched SAS ID to the callback and store it', function () {
      const done = runCallbackWith(TEST_SAS_ID);
      expect(done.calledOnceWithExactly(TEST_SAS_ID)).to.be.true;
      expect(setCookieStub.calledOnceWith(userSyncOptions.storage.name, TEST_SAS_ID)).to.be.true;
    });

    [null, undefined, ''].forEach(sasId => {
      it(`should call the callback once with no ID when the SAS ID is ${JSON.stringify(sasId)}`, function () {
        const done = runCallbackWith(sasId);
        expect(done.calledOnce).to.be.true;
        expect(done.firstCall.args[0]).to.be.undefined;
        expect(setCookieStub.called).to.be.false;
      });
    });
  });

  describe('utils.requestEquativSasId', function () {
    let buildEquativPixelUrlStub;

    beforeEach(function () {
      buildEquativPixelUrlStub = sandbox.stub(mobkoiUtils, 'buildEquativPixelUrl');
    });

    let insertElementStub, onCompleteCallback, clock;

    beforeEach(function () {
      clock = sandbox.useFakeTimers();
      buildEquativPixelUrlStub.returns('https://equativ.test.pixel.url?uid=[sas_uid]');
      // swap in about:blank so the frame gets a contentWindow without hitting the network
      insertElementStub = sandbox.stub(prebidUtils, 'insertElement').callsFake((iframe) => {
        iframe.src = 'about:blank';
        document.body.appendChild(iframe);
      });
      onCompleteCallback = sinon.spy();
      mobkoiUtils.requestEquativSasId({}, {}, onCompleteCallback);
    });

    function getIframe() {
      return insertElementStub.firstCall.args[0];
    }

    // `source` is set on the event rather than passed to the constructor: Safari's MessageEvent constructor throws
    // a TypeError for the window of an iframe that has been removed from the page.
    function postFromFrame(data, source = getIframe().contentWindow) {
      const event = new MessageEvent('message', { data });
      Object.defineProperty(event, 'source', { value: source });
      window.dispatchEvent(event);
    }

    afterEach(function () {
      getIframe().remove();
    });

    it('should leave the page referrer policy by default', function () {
      expect(getIframe().hasAttribute('referrerpolicy')).to.be.false;
    });

    it('should send no Referer when transmitPageDetail is denied', function () {
      const unregister = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test',
        ({ component }) => component === 'userId.mobkoiId' ? { allow: false } : undefined);
      try {
        mobkoiUtils.requestEquativSasId({}, {}, sinon.spy());
        const iframe = insertElementStub.secondCall.args[0];
        iframe.remove();
        expect(iframe.getAttribute('referrerpolicy')).to.equal('no-referrer');
      } finally {
        unregister();
      }
    });

    it('should return the URL containing the encoded pixel URL', function () {
      const url = mobkoiUtils.requestEquativSasId({}, {}, sinon.spy());
      expect(url).to.include('pixelUrl=' + encodeURIComponent('https://equativ.test.pixel.url?uid=[sas_uid]'));
      insertElementStub.secondCall.args[0].remove();
    });

    it('should complete with the SAS ID and remove the iframe on sync complete', function () {
      const iframe = getIframe();
      postFromFrame({ type: 'MOBKOI_PIXEL_SYNC_COMPLETE', syncData: TEST_SAS_ID });
      expect(onCompleteCallback.calledOnceWithExactly(TEST_SAS_ID)).to.be.true;
      expect(iframe.parentNode).to.be.null;
    });

    it('should complete with null on sync error', function () {
      postFromFrame({ type: 'MOBKOI_PIXEL_SYNC_ERROR', error: 'boom' });
      expect(onCompleteCallback.calledOnceWithExactly(null)).to.be.true;
      expect(getIframe().parentNode).to.be.null;
    });

    it('should complete with null if the iframe fails to load', function () {
      getIframe().dispatchEvent(new Event('error'));
      expect(onCompleteCallback.calledOnceWithExactly(null)).to.be.true;
      expect(getIframe().parentNode).to.be.null;
    });

    it('should ignore messages from other sources', function () {
      postFromFrame({ type: 'MOBKOI_PIXEL_SYNC_COMPLETE', syncData: 'spoofed' }, window);
      expect(onCompleteCallback.called).to.be.false;
    });

    it('should ignore messages without data', function () {
      // invoke the handler directly: a broadcast null message would also reach other modules' listeners
      const addEventListenerSpy = sandbox.spy(window, 'addEventListener');
      const onComplete = sinon.spy();
      mobkoiUtils.requestEquativSasId({}, {}, onComplete);
      const iframe = insertElementStub.secondCall.args[0];
      const handler = addEventListenerSpy.getCalls().find(call => call.args[0] === 'message').args[1];
      handler({ source: iframe.contentWindow, data: null });
      expect(onComplete.called).to.be.false;
      iframe.remove();
    });

    it('should complete only once', function () {
      postFromFrame({ type: 'MOBKOI_PIXEL_SYNC_COMPLETE', syncData: TEST_SAS_ID });
      getIframe().dispatchEvent(new Event('error'));
      expect(onCompleteCallback.calledOnce).to.be.true;
    });

    it('should complete with null and remove the iframe if the frame never answers', function () {
      clock.tick(EQUATIV_SAS_ID_TIMEOUT_MS - 1);
      expect(onCompleteCallback.called).to.be.false;
      clock.tick(1);
      expect(onCompleteCallback.calledOnceWithExactly(null)).to.be.true;
      expect(getIframe().parentNode).to.be.null;
    });

    it('should ignore a late answer after the timeout', function () {
      const contentWindow = getIframe().contentWindow;
      clock.tick(EQUATIV_SAS_ID_TIMEOUT_MS);
      postFromFrame({ type: 'MOBKOI_PIXEL_SYNC_COMPLETE', syncData: TEST_SAS_ID }, contentWindow);
      expect(onCompleteCallback.calledOnceWithExactly(null)).to.be.true;
    });

    [
      ['sync complete', () => postFromFrame({ type: 'MOBKOI_PIXEL_SYNC_COMPLETE', syncData: TEST_SAS_ID })],
      ['sync error', () => postFromFrame({ type: 'MOBKOI_PIXEL_SYNC_ERROR', error: 'boom' })],
      ['iframe load error', () => getIframe().dispatchEvent(new Event('error'))]
    ].forEach(([outcome, settle]) => {
      it(`should clear the timeout after ${outcome}`, function () {
        settle();
        expect(clock.countTimers()).to.equal(0);
        clock.tick(EQUATIV_SAS_ID_TIMEOUT_MS);
        expect(onCompleteCallback.calledOnce).to.be.true;
      });
    });
  });

  describe('utils.buildEquativPixelUrl', function () {
    it('should use the provided integrationEndpoint URL from syncUserOptions', function () {
      const gdprConsent = {
        gdprApplies: true,
        consentString: TEST_CONSENT_STRING
      };
      const syncUserOptions = {
        params: {
          integrationEndpoint: TEST_INTEGRATION_ENDPOINT
        }
      };

      const url = mobkoiUtils.buildEquativPixelUrl(syncUserOptions, gdprConsent);
      const decodedUrl = decodeFullUrl(url);

      expect(decodedUrl).to.include(TEST_INTEGRATION_ENDPOINT);
    });

    it('should use the PROD integration endpoint if integrationEndpoint is not provided', function () {
      const syncUserOptions = {};
      const gdprConsent = {
        gdprApplies: true,
        consentString: TEST_CONSENT_STRING
      };

      const url = mobkoiUtils.buildEquativPixelUrl(syncUserOptions, gdprConsent);
      const decodedUrl = decodeFullUrl(url);

      expect(decodedUrl).to.include(PROD_PREBID_JS_INTEGRATION_BASE_URL);
    });

    it('should contains the Equativ network ID', function () {
      const syncUserOptions = {};
      const gdprConsent = {
        gdprApplies: true,
        consentString: TEST_CONSENT_STRING
      };

      const url = mobkoiUtils.buildEquativPixelUrl(syncUserOptions, gdprConsent);

      expect(url).to.include(`nwid=${EQUATIV_NETWORK_ID}`);
    });

    it('should contain a consent string', function () {
      const syncUserOptions = {
        params: {
          integrationEndpoint: TEST_INTEGRATION_ENDPOINT
        }
      };
      const consentObject = {
        gdpr: {
          consentString: TEST_CONSENT_STRING
        }
      };

      const url = mobkoiUtils.buildEquativPixelUrl(syncUserOptions, consentObject);
      const decodedUrl = decodeFullUrl(url);

      expect(decodedUrl).to.include(
        `gdpr_consent=${TEST_CONSENT_STRING}`
      );
    });

    it('should set empty string to gdpr_consent when GDPR is not applies', function () {
      const syncUserOptions = {
        params: {
          integrationEndpoint: TEST_INTEGRATION_ENDPOINT
        }
      };
      const gdprConsent = {
        gdprApplies: true,
        consentString: TEST_CONSENT_STRING
      };

      const url = mobkoiUtils.buildEquativPixelUrl(syncUserOptions, gdprConsent);

      expect(url).to.include(
        'gdpr_consent=' // no value
      );
    });

    it('should contain SAS ID marco', function () {
      const syncUserOptions = {
        params: {
          integrationEndpoint: TEST_INTEGRATION_ENDPOINT
        }
      };
      const gdprConsent = {
        gdprApplies: true,
        consentString: TEST_CONSENT_STRING
      };

      const url = mobkoiUtils.buildEquativPixelUrl(syncUserOptions, gdprConsent);
      const decodedUrl = decodeFullUrl(url);

      expect(decodedUrl).to.include(
        'value=[sas_uid]'
      );
    });
  });
});
