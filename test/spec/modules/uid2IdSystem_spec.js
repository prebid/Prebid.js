import { attachIdSystem, coreStorage, init, setSubmoduleRegistry } from 'modules/userId/index.js';
import { config } from 'src/config.js';
import * as utils from 'src/utils.js';
import { uid2IdSubmodule, storage as uid2Storage } from 'modules/uid2IdSystem.js';
import { Uid2ApiClient, Uid2GetId } from 'libraries/uid2IdSystemShared/uid2IdSystem_shared.js';
import { requestBids } from '../../../src/prebid.js';
import 'modules/consentManagementTcf.js';
import { getGlobal } from 'src/prebidGlobal.js';
import { configureTimerInterceptors } from 'test/mocks/timers.js';
import { cookieHelpers, runAuction, apiHelpers, setGdprApplies } from './uid2IdSystem_helpers.js';
import { hook } from 'src/hook.js';
import { uninstall as uninstallTcfControl } from 'modules/tcfControl.js';
import { server } from 'test/mocks/xhr';
import { createEidsArray } from '../../../modules/userId/eids.js';

const expect = require('chai').expect;

const clearTimersAfterEachTest = true;
const debugTimerOutput = false;

const moduleCookieName = '__uid2_advertising_token';
const publisherCookieName = '__UID2_SERVER_COOKIE';
const auctionDelayMs = 10;
const initialToken = `initial-advertising-token`;
const legacyToken = 'legacy-advertising-token';
const refreshedToken = 'refreshed-advertising-token';
const clientSideGeneratedToken = 'client-side-generated-advertising-token';
const optoutToken = 'optout-token';

const legacyConfigParams = { storage: null };
const serverCookieConfigParams = { uid2ServerCookie: publisherCookieName };
const newServerCookieConfigParams = { uid2Cookie: publisherCookieName };
const cstgConfigParams = { serverPublicKey: 'UID2-X-L-24B8a/eLYBmRkXA9yPgRZt+ouKbXewG2OPs23+ov3JC8mtYJBCx6AxGwJ4MlwUcguebhdDp2CvzsCgS9ogwwGA==', subscriptionId: 'subscription-id' };

const makeUid2IdentityContainer = (token) => ({ uid2: { id: token } });
const makeUid2OptoutContainer = () => ({ uid2: { optout: true } });

let useLocalStorage = false;
const makePrebidConfig = (params = null, extraSettings = {}, debug = false) => ({
  userSync: { auctionDelay: extraSettings.auctionDelay ?? auctionDelayMs, ...(extraSettings.syncDelay !== undefined && { syncDelay: extraSettings.syncDelay }), userIds: [{ name: 'uid2', params: { storage: useLocalStorage ? 'localStorage' : 'cookie', ...params } }] }, debug
});
const makeOriginalIdentity = (identity, salt = 1) => ({
  identity: utils.cyrb53Hash(identity, salt),
  salt
});

const getFromAppropriateStorage = () => {
  if (useLocalStorage) return coreStorage.getDataFromLocalStorage(moduleCookieName);
  else return coreStorage.getCookie(moduleCookieName);
};

const UID2_SOURCE = 'uidapi.com';
function findUid2(bid) {
  return (bid?.userIdAsEids ?? []).find(e => e.source === UID2_SOURCE);
}
const expectToken = (bid, token) => {
  const eid = findUid2(bid);
  expect(eid && eid.uids[0].id).to.equal(token);
};
const expectLegacyToken = (bid) => {
  const eid = findUid2(bid);
  expect(eid && eid.uids[0].id).to.equal(legacyToken);
};
const expectNoIdentity = (bid) => expect(findUid2(bid)).to.be.undefined;
const expectOptout = (bid) => expect(findUid2(bid)).to.be.undefined;
const expectGlobalToHaveToken = (token) => expect(getGlobal().getUserIds()).to.deep.include(makeUid2IdentityContainer(token));
const expectGlobalToHaveNoUid2 = () => expect(getGlobal().getUserIds()).to.not.haveOwnProperty('uid2');
const expectNoLegacyToken = (bid) => {
  const eid = findUid2(bid);
  if (eid) expect(eid.uids[0].id).to.not.equal(legacyToken);
};
const expectModuleStorageEmptyOrMissing = () => expect(getFromAppropriateStorage()).to.be.null;
const expectModuleStorageToContain = (originalAdvertisingToken, latestAdvertisingToken, originalIdentity) => {
  const cookie = JSON.parse(getFromAppropriateStorage());
  if (originalAdvertisingToken) expect(cookie.originalToken.advertising_token).to.equal(originalAdvertisingToken);
  if (latestAdvertisingToken) expect(cookie.latestToken.advertising_token).to.equal(latestAdvertisingToken);
  if (originalIdentity) expect(cookie.originalIdentity).to.eql(makeOriginalIdentity(Object.values(originalIdentity)[0], cookie.originalIdentity.salt));
};

const apiUrl = 'https://prod.uidapi.com/v2/token';
const refreshApiUrl = `${apiUrl}/refresh`;
const headers = { 'Content-Type': 'application/json' };
const makeSuccessResponseBody = (responseToken) => btoa(JSON.stringify({ status: 'success', body: { ...apiHelpers.makeTokenResponse(initialToken), advertising_token: responseToken } }));
const makeOptoutResponseBody = (token) => btoa(JSON.stringify({ status: 'optout', body: { ...apiHelpers.makeTokenResponse(initialToken), advertising_token: token } }));
const cstgApiUrl = `${apiUrl}/client-generate`;

const testCookieAndLocalStorage = (description, test, only = false) => {
  const describeFn = only ? describe.only : describe;
  describeFn(`Using cookies: ${description}`, async function() {
    before(function() {
      useLocalStorage = false;
    });
    await test();
  });
  describeFn(`Using local storage: ${description}`, async function() {
    before(function() {
      useLocalStorage = true;
    });
    after(function() {
      useLocalStorage = false;
    });
    await test();
  });
};

describe(`UID2 module`, function () {
  let suiteSandbox; let testSandbox; let timerSpy; let fullTestTitle; let restoreSubtleToUndefined = false;
  const getFullTestTitle = (test) => `${test.parent.title ? getFullTestTitle(test.parent) + ' | ' : ''}${test.title}`;
  const debugOutput = (message) => {
    if (debugTimerOutput) {
      utils.logMessage(`${fullTestTitle}: ${message}`);
    }
  };

  before(function () {
    timerSpy = configureTimerInterceptors(debugOutput);
    hook.ready();
    uninstallTcfControl();
    attachIdSystem(uid2IdSubmodule);

    suiteSandbox = sinon.createSandbox();
    // I'm unable to find an authoritative source, but apparently subtle isn't available in some test stacks for security reasons.
    // I've confirmed it's available in Firefox since v34 (it seems to be unavailable on BrowserStack in Firefox v106).
    if (typeof window.crypto.subtle === 'undefined') {
      restoreSubtleToUndefined = true;
      window.crypto.subtle = { importKey: () => {}, digest: () => {}, decrypt: () => {}, deriveKey: () => {}, encrypt: () => {}, generateKey: () => {}, exportKey: () => {} };
    }
    suiteSandbox.stub(window.crypto.subtle, 'importKey').callsFake(() => Promise.resolve());
    suiteSandbox.stub(window.crypto.subtle, 'digest').callsFake(() => Promise.resolve('hashed_value'));
    suiteSandbox.stub(window.crypto.subtle, 'decrypt').callsFake((settings, key, data) => Promise.resolve(new Uint8Array([...settings.iv, ...data])));
    suiteSandbox.stub(window.crypto.subtle, 'deriveKey').callsFake(() => Promise.resolve());
    suiteSandbox.stub(window.crypto.subtle, 'exportKey').callsFake(() => Promise.resolve());
    suiteSandbox.stub(window.crypto.subtle, 'encrypt').callsFake(() => Promise.resolve(new ArrayBuffer()));
    suiteSandbox.stub(window.crypto.subtle, 'generateKey').callsFake(() => Promise.resolve({
      privateKey: {},
      publicKey: {}
    }));
  });

  after(function () {
    suiteSandbox.restore();
    timerSpy.restore();
    if (restoreSubtleToUndefined) window.crypto.subtle = undefined;
  });

  const configureUid2Response = (apiUrl, httpStatus, response) => server.respondWith('POST', apiUrl, (xhr) => xhr.respond(httpStatus, headers, response));
  const configureUid2ApiSuccessResponse = (apiUrl, responseToken) => configureUid2Response(apiUrl, 200, makeSuccessResponseBody(responseToken));
  const configureUid2ApiFailResponse = (apiUrl) => configureUid2Response(apiUrl, 500, 'Error');
  const configureUid2CstgResponse = (httpStatus, response) => server.respondWith('POST', cstgApiUrl, (xhr) => xhr.respond(httpStatus, headers, response));
  // A fixed 1ms timeout can fire before WebKit has queued the fetch. Respond when the request exists.
  const respondWhenRequested = async (url, timeout = 1000) => {
    const start = Date.now();
    while (!server.requests.some(req => req.url === url)) {
      if (Date.now() - start >= timeout) throw new Error(`No UID2 API request for ${url} within ${timeout}ms`);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    server.respond();
    // Let fetch and the UID2 promise handler process the mocked response.
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  const waitForStoredToken = async (expected, timeout = 1000) => {
    const start = Date.now();
    while (JSON.parse(getFromAppropriateStorage() || 'null')?.latestToken?.advertising_token !== expected) {
      if (Date.now() - start >= timeout) throw new Error(`UID2 did not store ${expected} within ${timeout}ms`);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  // Runs the provided test twice - once with a successful API mock, once with one which returns a server error
  const testApiSuccessAndFailure = (act, apiUrl, testDescription, failTestDescription, only = false, responseToken = refreshedToken) => {
    const testFn = only ? it.only : it;
    testFn(`API responds successfully: ${testDescription}`, async function() {
      configureUid2ApiSuccessResponse(apiUrl, responseToken);
      await act(true);
    });
    testFn(`API responds with an error: ${failTestDescription ?? testDescription}`, async function() {
      configureUid2ApiFailResponse(apiUrl);
      await act(false);
    });
  };

  beforeEach(function () {
    fullTestTitle = getFullTestTitle(this.test.ctx.currentTest);
    // Do not inherit tokens from an earlier test if Safari deferred its cookie cleanup.
    cookieHelpers.clearCookies(moduleCookieName, publisherCookieName);
    coreStorage.removeDataFromLocalStorage(moduleCookieName);
    testSandbox = sinon.createSandbox();
    testSandbox.stub(utils, 'logWarn');
    init(config);
    setSubmoduleRegistry([uid2IdSubmodule]);
  });

  afterEach(async function() {
    requestBids.removeAll();
    config.resetConfig();
    testSandbox.restore();
    if (timerSpy.timers.length > 0) {
      if (clearTimersAfterEachTest) {
        timerSpy.clearAllActiveTimers();
      } else {
        await timerSpy.waitAllActiveTimers();
      }
    }
    cookieHelpers.clearCookies(moduleCookieName, publisherCookieName);
    coreStorage.removeDataFromLocalStorage(moduleCookieName);
  });

  describe('Configuration', function() {
    it('sets a valid 24-hour expiration on the module cookie', async function() {
      const setCookie = testSandbox.spy(uid2Storage, 'setCookie');
      config.setConfig(makePrebidConfig({ uid2Token: apiHelpers.makeTokenResponse(initialToken), storage: 'cookie' }));
      await runAuction();

      const write = setCookie.getCalls().find(call => call.args[0] === moduleCookieName);
      expect(write, 'UID2 module cookie should be written').to.exist;
      const expires = write.args[2];
      expect(expires).to.be.a('string').and.match(/GMT$/);
      const remainingMs = Date.parse(expires) - Date.now();
      expect(remainingMs).to.be.greaterThan(23 * 60 * 60 * 1000);
      expect(remainingMs).to.be.lessThan(25 * 60 * 60 * 1000);
      expect(coreStorage.getCookie(moduleCookieName)).to.not.be.null;
    });

    it('When no baseUrl is provided in config, the module calls the production endpoint', async function () {
      const uid2Token = apiHelpers.makeTokenResponse(initialToken, true, true);
      config.setConfig(makePrebidConfig({ uid2Token }));
      await runAuction();
      expect(server.requests[0]?.url).to.have.string('https://prod.uidapi.com/v2/token/refresh');
    });

    it('When a baseUrl is provided in config, the module calls the provided endpoint', async function () {
      const uid2Token = apiHelpers.makeTokenResponse(initialToken, true, true);
      config.setConfig(makePrebidConfig({ uid2Token, uid2ApiBase: 'https://operator-integ.uidapi.com' }));
      await runAuction();
      expect(server.requests[0]?.url).to.have.string('https://operator-integ.uidapi.com/v2/token/refresh');
    });
  });

  it('When a legacy value is provided directly in configuration, it is passed on', async function() {
    const valueConfig = makePrebidConfig();
    valueConfig.userSync.userIds[0].value = { uid2: { id: legacyToken } };
    config.setConfig(valueConfig);
    const bid = await runAuction();

    expectLegacyToken(bid);
  });

  // These tests cover 'legacy' cookies - i.e. cookies set with just the uid2 advertising token, which was how some previous integrations worked.
  // Some users might still have this cookie, and the module should use that token if a newer one isn't provided.
  // This should cover older integrations where the server is setting this legacy cookie and expecting the module to pass it on.
  describe('When a legacy cookie exists', function () {
    // Creates a test which sets the legacy cookie, configures the UID2 module with provided params, runs an
    const createLegacyTest = function(params, bidAssertions, addConsent = false) {
      return async function() {
        coreStorage.setCookie(moduleCookieName, legacyToken, cookieHelpers.getFutureCookieExpiry());
        if (addConsent) setGdprApplies();
        config.setConfig(makePrebidConfig(params));

        const bid = await runAuction();
        bidAssertions.forEach(function(assertion) { assertion(bid); });
      };
    };

    it('and a legacy config is used, it should provide the legacy cookie',
      createLegacyTest(legacyConfigParams, [expectLegacyToken]));
    it('and a server cookie config is used without a valid server cookie, it should provide the legacy cookie',
      createLegacyTest(serverCookieConfigParams, [expectLegacyToken]));
    it('and a server cookie is used with a valid server cookie configured using the new param name, it should provide the server cookie',
      async function() { cookieHelpers.setPublisherCookie(publisherCookieName, apiHelpers.makeTokenResponse(initialToken)); await createLegacyTest(serverCookieConfigParams, [(bid) => expectToken(bid, initialToken), expectNoLegacyToken])(); });
    it('and a server cookie is used with a valid server cookie, it should provide the server cookie',
      async function() { cookieHelpers.setPublisherCookie(publisherCookieName, apiHelpers.makeTokenResponse(initialToken)); await createLegacyTest(newServerCookieConfigParams, [(bid) => expectToken(bid, initialToken), expectNoLegacyToken])(); });
    it('and a token is provided in config, it should provide the config token',
      createLegacyTest({ uid2Token: apiHelpers.makeTokenResponse(initialToken) }, [(bid) => expectToken(bid, initialToken), expectNoLegacyToken]));
    it('and GDPR applies, no identity should be provided to the auction',
      createLegacyTest(legacyConfigParams, [expectNoIdentity], true));
    it('and GDPR applies, when getId is called directly it provides no identity', () => {
      coreStorage.setCookie(moduleCookieName, legacyToken, cookieHelpers.getFutureCookieExpiry());
      const consentConfig = setGdprApplies();
      const configObj = makePrebidConfig(legacyConfigParams);
      const result = uid2IdSubmodule.getId(configObj.userSync.userIds[0], { gdpr: consentConfig.consentData });
      expect(result?.id).to.not.exist;
    });

    it('multiple runs do not change the value', async function() {
      coreStorage.setCookie(moduleCookieName, legacyToken, cookieHelpers.getFutureCookieExpiry());
      config.setConfig(makePrebidConfig(legacyConfigParams));

      const bid = await runAuction();

      init(config);
      setSubmoduleRegistry([uid2IdSubmodule]);
      config.setConfig(makePrebidConfig(legacyConfigParams));
      const bid2 = await runAuction();

      const first = findUid2(bid);
      const second = findUid2(bid2);
      expect(first && second && first.uids[0].id).to.equal(second.uids[0].id);
    });
  });

  // This setup runs all of the functional tests with both types of config - the full token response in params, or a server cookie with the cookie name provided
  const scenarios = [
    {
      name: 'Token provided in config call',
      setConfig: (token, extraConfig = {}) => {
        const gen = makePrebidConfig({ uid2Token: token }, extraConfig);
        return config.setConfig(gen);
      },
    },
    {
      name: 'Token provided in server-set cookie',
      setConfig: (token, extraConfig) => {
        cookieHelpers.setPublisherCookie(publisherCookieName, token);
        config.setConfig(makePrebidConfig(serverCookieConfigParams, extraConfig));
      },
    },
  ];

  scenarios.forEach(function(scenario) {
    testCookieAndLocalStorage(scenario.name, function() {
      describe(`When an expired token which can be refreshed is provided`, function() {
        describe('When the refresh is available in time', function() {
          testApiSuccessAndFailure(async function(apiSucceeds) {
            scenario.setConfig(apiHelpers.makeTokenResponse(initialToken, true, true));
            apiHelpers.respondAfterDelay(auctionDelayMs / 10, server);
            const bid = await runAuction();

            if (apiSucceeds) expectToken(bid, refreshedToken);
            else expectNoIdentity(bid);
          }, refreshApiUrl, 'it should be used in the auction', 'the auction should have no uid2');

          testApiSuccessAndFailure(async function(apiSucceeds) {
            scenario.setConfig(apiHelpers.makeTokenResponse(initialToken, true, true));
            apiHelpers.respondAfterDelay(auctionDelayMs / 10, server);

            await runAuction();
            if (apiSucceeds) {
              await waitForStoredToken(refreshedToken);
              expectModuleStorageToContain(initialToken, refreshedToken);
            } else {
              expectModuleStorageEmptyOrMissing();
            }
          }, refreshApiUrl, 'the refreshed token should be stored in the module storage', 'the module storage should not be set');
        });
        describe(`when the response doesn't arrive before the auction timer`, function() {
          testApiSuccessAndFailure(async function() {
            scenario.setConfig(apiHelpers.makeTokenResponse(initialToken, true, true));
            const bid = await runAuction();
            expectNoIdentity(bid);
          }, refreshApiUrl, 'it should run the auction');

          testApiSuccessAndFailure(async function(apiSucceeds) {
            scenario.setConfig(apiHelpers.makeTokenResponse(initialToken, true, true));
            const promise = apiHelpers.respondAfterDelay(auctionDelayMs * 2, server);

            const bid = await runAuction();
            expectNoIdentity(bid);
            expectGlobalToHaveNoUid2();
            await promise;
            if (apiSucceeds) expectGlobalToHaveToken(refreshedToken);
            else expectGlobalToHaveNoUid2();
          }, refreshApiUrl, 'it should update the userId after the auction', 'there should be no global identity');
        });
        describe('and there is a refreshed token in the module cookie', function() {
          it('the refreshed value from the cookie is used', async function() {
            const initialIdentity = apiHelpers.makeTokenResponse(initialToken, true, true);
            const refreshedIdentity = apiHelpers.makeTokenResponse(refreshedToken);
            const moduleCookie = { originalToken: initialIdentity, latestToken: refreshedIdentity };
            coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
            scenario.setConfig(initialIdentity);

            const bid = await runAuction();
            expectToken(bid, refreshedToken);
          });
        });
      });

      describe(`When a current token is provided`, function() {
        it('it should use the token in the auction', async function() {
          scenario.setConfig(apiHelpers.makeTokenResponse(initialToken));
          const bid = await runAuction();
          expectToken(bid, initialToken);
        });

        it('and GDPR applies, the token should not be used', async function() {
          setGdprApplies();
          scenario.setConfig(apiHelpers.makeTokenResponse(initialToken));
          const bid = await runAuction();
          expectNoIdentity(bid);
        });
      });

      describe(`When a current token which should be refreshed is provided, and the auction is set to run immediately`, function() {
        beforeEach(function() {
          scenario.setConfig(apiHelpers.makeTokenResponse(initialToken, true), { auctionDelay: 0, syncDelay: 1 });
        });
        testApiSuccessAndFailure(async function() {
          apiHelpers.respondAfterDelay(10, server);
          const bid = await runAuction();
          expectToken(bid, initialToken);
        }, refreshApiUrl, 'it should not be refreshed before the auction runs');

        testApiSuccessAndFailure(async function(success) {
          await runAuction();
          await respondWhenRequested(refreshApiUrl);
          if (success) {
            await waitForStoredToken(refreshedToken);
            expectModuleStorageToContain(initialToken, refreshedToken);
          } else {
            expectModuleStorageToContain(initialToken, initialToken);
          }
        }, refreshApiUrl, 'the refreshed token should be stored in the module cookie after the auction runs', 'the module cookie should only have the original token');

        it('it should use the current token in the auction', async function() {
          const bid = await runAuction();
          expectToken(bid, initialToken);
        });
      });
    });
  });

  // With auctionDelay 0, the userId module runs the callback only after AUCTION_END + syncDelay.
  describe('when the token request fails before the userId module runs the callback', function () {
    let unhandledReasons;
    const onUnhandledRejection = (event) => unhandledReasons.push(event.reason);

    beforeEach(function () {
      unhandledReasons = [];
      window.addEventListener('unhandledrejection', onUnhandledRejection);
    });

    afterEach(function () {
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    });

    const expectNoUnhandledRejection = async (params, url) => {
      configureUid2Response(url, 500, 'Error');
      uid2IdSubmodule.getId(makePrebidConfig(params).userSync.userIds[0], {});
      await respondWhenRequested(url);
      // Give the rejection time to pass the mocked response and crypto steps, and the browser time to report it.
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandledReasons).to.be.empty;
    };

    it('does not leave an unhandled rejection for an expired token refresh', async function () {
      await expectNoUnhandledRejection({ uid2Token: apiHelpers.makeTokenResponse(initialToken, true, true) }, refreshApiUrl);
    });

    it('does not leave an unhandled rejection for a background refresh', async function () {
      await expectNoUnhandledRejection({ uid2Token: apiHelpers.makeTokenResponse(initialToken, true) }, refreshApiUrl);
    });

    if (FEATURES.UID2_CSTG) {
      it('does not leave an unhandled rejection for CSTG token generation', async function () {
        await expectNoUnhandledRejection({ ...cstgConfigParams, email: 'test@test.com' }, cstgApiUrl);
      });
    }
  });

  if (FEATURES.UID2_CSTG) {
    describe('When CSTG is enabled provided', function () {
      const scenarios = [
        {
          name: 'email provided in config',
          identity: { email: 'test@example.com' },
          setConfig: function (extraConfig, uid2Params) { config.setConfig(makePrebidConfig({ ...uid2Params, ...cstgConfigParams, ...this.identity }, extraConfig)); },
          setInvalidConfig: (extraConfig) => config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: 'test . test@gmail.com' }, extraConfig))
        },
        {
          name: 'phone provided in config',
          identity: { phone: '+12345678910' },
          setConfig: function (extraConfig, uid2Params) { config.setConfig(makePrebidConfig({ ...uid2Params, ...cstgConfigParams, ...this.identity }, extraConfig)); },
          setInvalidConfig: (extraConfig) => config.setConfig(makePrebidConfig({ ...cstgConfigParams, phone: 'test123' }, extraConfig))
        },
        {
          name: 'email hash provided in config',
          identity: { email_hash: 'lz3+Rj7IV4X1+Vr1ujkG7tstkxwk5pgkqJ6mXbpOgTs=' },
          setConfig: function (extraConfig, uid2Params) { config.setConfig(makePrebidConfig({ ...uid2Params, ...cstgConfigParams, emailHash: this.identity.email_hash }, extraConfig)); },
          setInvalidConfig: (extraConfig) => config.setConfig(makePrebidConfig({ ...cstgConfigParams, emailHash: 'test@example.com' }, extraConfig))
        },
        {
          name: 'phone hash provided in config',
          identity: { phone_hash: 'kVJ+4ilhrqm3HZDDnCQy4niZknvCoM4MkoVzZrQSdJw=' },
          setConfig: function (extraConfig, uid2Params) { config.setConfig(makePrebidConfig({ ...uid2Params, ...cstgConfigParams, phoneHash: this.identity.phone_hash }, extraConfig)); },
          setInvalidConfig: (extraConfig) => config.setConfig(makePrebidConfig({ ...cstgConfigParams, phoneHash: '614332222111' }, extraConfig))
        },
      ];
      scenarios.forEach(function(scenario) {
        describe(`And ${scenario.name}`, function() {
          describe(`When invalid identity is provided`, function() {
            it('the auction should have no uid2', async function () {
              scenario.setInvalidConfig();
              const bid = await runAuction();
              expectNoIdentity(bid);
              expectGlobalToHaveNoUid2();
              expectModuleStorageEmptyOrMissing();
            });
          });

          describe('When valid identity is provided, and the auction is set to run immediately', function() {
            it('it should ignores token provided in config, and the auction should have no uid2', async function() {
              scenario.setConfig({ auctionDelay: 0, syncDelay: 1 }, { uid2Token: apiHelpers.makeTokenResponse(initialToken) });
              const bid = await runAuction();
              expectNoIdentity(bid);
              expectGlobalToHaveNoUid2();
              expectModuleStorageEmptyOrMissing();
            });

            it('it should ignores token provided in server-set cookie', async function() {
              cookieHelpers.setPublisherCookie(publisherCookieName, initialToken);
              scenario.setConfig({ auctionDelay: 0, syncDelay: 1 }, newServerCookieConfigParams);
              const bid = await runAuction();
              expectNoIdentity(bid);
              expectGlobalToHaveNoUid2();
              expectModuleStorageEmptyOrMissing();
            });

            describe('When the token generated in time', function() {
              testApiSuccessAndFailure(async function(apiSucceeds) {
                // Give the async CSTG crypto/fetch chain room to queue a request on Safari.
                scenario.setConfig({ auctionDelay: 100 });
                const response = respondWhenRequested(cstgApiUrl);
                const bid = await runAuction();
                await response;

                if (apiSucceeds) expectToken(bid, clientSideGeneratedToken);
                else expectNoIdentity(bid);
              }, cstgApiUrl, 'it should be used in the auction', 'the auction should have no uid2', false, clientSideGeneratedToken);

              testApiSuccessAndFailure(async function(apiSucceeds) {
                scenario.setConfig();
                apiHelpers.respondAfterDelay(auctionDelayMs / 10, server);

                await runAuction();
                if (apiSucceeds) {
                  await waitForStoredToken(clientSideGeneratedToken);
                  expectModuleStorageToContain(undefined, clientSideGeneratedToken, scenario.identity);
                } else {
                  expectModuleStorageEmptyOrMissing();
                }
              }, cstgApiUrl, 'the generated token should be stored in the module storage', 'the module storage should not be set', false, clientSideGeneratedToken);
            });
          });
        });
      });
      const expectRefreshRejection = async (responseBody) => {
        const client = new Uid2ApiClient({ baseUrl: 'https://prod.uidapi.com', moduleName: 'uid2' }, 'test-client', () => {}, () => {});
        configureUid2Response(refreshApiUrl, 200, responseBody);
        const response = respondWhenRequested(refreshApiUrl);
        // The rejection handler is attached before waiting, so the promise is never rejected without one.
        const assertion = client.callRefreshApi(apiHelpers.makeTokenResponse(initialToken, true, true)).then(
          () => { throw new Error('refresh promise should reject'); },
          (error) => expect(error).to.equal('UID2 shared library - Call to UID2 API failed')
        );
        await response;
        await assertion;
      };

      it('should reject the refresh promise when Web Crypto key import fails', async function() {
        window.crypto.subtle.importKey.rejects(new Error('import failed'));
        try {
          await expectRefreshRejection(btoa('0123456789ab{}'));
        } finally {
          window.crypto.subtle.importKey.callsFake(() => Promise.resolve());
        }
      });

      it('should reject the refresh promise when the decrypted response is not JSON', async function() {
        await expectRefreshRejection(btoa('0123456789abnot json'));
      });

      it('should report a specific forbidden error for an invalid HTTP origin response', async function() {
        testSandbox.stub(utils, 'logError');
        const response = JSON.stringify({ status: 'invalid_http_origin', message: 'origin is not allowed' });
        configureUid2CstgResponse(403, response);
        config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: 'test@test.com' }, { auctionDelay: 100 }));
        const responseHandled = respondWhenRequested(cstgApiUrl);
        const bid = await runAuction();
        await responseHandled;

        expectNoIdentity(bid);
        sinon.assert.calledWithMatch(utils.logError, sinon.match.any, /Forbidden: origin is not allowed/);
      });

      it('Should receive an optout response when the user has opted out.', async function() {
        const uid2Token = apiHelpers.makeTokenResponse(initialToken, true, true);
        configureUid2CstgResponse(200, makeOptoutResponseBody(optoutToken));
        config.setConfig(makePrebidConfig({ uid2Token, ...cstgConfigParams, email: 'optout@test.com' }));
        apiHelpers.respondAfterDelay(1, server);

        const bid = await runAuction();
        expectOptout(bid);
      });
      describe(`when the response doesn't arrive before the auction timer`, function() {
        testApiSuccessAndFailure(async function() {
          config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: 'test@test.com' }));
          const bid = await runAuction();
          expectNoIdentity(bid);
        }, cstgApiUrl, 'it should run the auction', undefined, false, clientSideGeneratedToken);

        testApiSuccessAndFailure(async function(apiSucceeds) {
          config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: 'test@test.com' }));
          const promise = apiHelpers.respondAfterDelay(auctionDelayMs * 2, server);

          const bid = await runAuction();
          expectNoIdentity(bid);
          expectGlobalToHaveNoUid2();
          await promise;
          if (apiSucceeds) expectGlobalToHaveToken(clientSideGeneratedToken);
          else expectGlobalToHaveNoUid2();
        }, cstgApiUrl, 'it should update the userId after the auction', 'there should be no global identity', false, clientSideGeneratedToken);
      });

      describe('when there is a token in the module cookie', function() {
        describe('when originalIdentity matches', function() {
          describe('When the storedToken is valid', function() {
            it('it should use the stored token in the auction', async function() {
              const refreshedIdentity = apiHelpers.makeTokenResponse(refreshedToken);
              const moduleCookie = { originalIdentity: makeOriginalIdentity('test@test.com'), latestToken: refreshedIdentity };
              coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
              config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: 'test@test.com', auctionDelay: 0, syncDelay: 1 }));
              const bid = await runAuction();
              expectToken(bid, refreshedToken);
            });
          });

          describe('When the storedToken is expired and can be refreshed ', function() {
            testApiSuccessAndFailure(async function(apiSucceeds) {
              const refreshedIdentity = apiHelpers.makeTokenResponse(refreshedToken, true, true);
              const moduleCookie = { originalIdentity: makeOriginalIdentity('test@test.com'), latestToken: refreshedIdentity };
              coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
              config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: 'test@test.com' }));
              apiHelpers.respondAfterDelay(auctionDelayMs / 10, server);

              const bid = await runAuction();

              if (apiSucceeds) expectToken(bid, refreshedToken);
              else expectNoIdentity(bid);
            }, refreshApiUrl, 'it should use refreshed token in the auction', 'the auction should have no uid2');
          });

          describe('When the storedToken is expired for refresh', function() {
            testApiSuccessAndFailure(async function(apiSucceeds) {
              const refreshedIdentity = apiHelpers.makeTokenResponse(refreshedToken, true, true, true);
              const moduleCookie = { originalIdentity: makeOriginalIdentity('test@test.com'), latestToken: refreshedIdentity };
              coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
              config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: 'test@test.com' }));
              apiHelpers.respondAfterDelay(auctionDelayMs / 10, server);

              const bid = await runAuction();

              if (apiSucceeds) expectToken(bid, clientSideGeneratedToken);
              else expectNoIdentity(bid);
            }, cstgApiUrl, 'it should use generated token in the auction', 'the auction should have no uid2', false, clientSideGeneratedToken);
          });
        });

        it('when originalIdentity not match, the auction should has no uid2', async function() {
          const refreshedIdentity = apiHelpers.makeTokenResponse(refreshedToken);
          const moduleCookie = { originalIdentity: makeOriginalIdentity('123@test.com'), latestToken: refreshedIdentity };
          coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
          config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: 'test@test.com' }));
          const bid = await runAuction();
          expectNoIdentity(bid);
        });
      });
    });
    describe('When invalid CSTG configuration is provided', function () {
      const invalidConfigs = [
        {
          name: 'serverPublicKey and subscriptionId are not set',
          cstgOptions: {}
        },
        {
          name: 'serverPublicKey is not a string',
          cstgOptions: { subscriptionId: cstgConfigParams.subscriptionId, serverPublicKey: {} }
        },
        {
          name: 'serverPublicKey not match regular expression',
          cstgOptions: { subscriptionId: cstgConfigParams.subscriptionId, serverPublicKey: 'serverPublicKey' }
        },
        {
          name: 'subscriptionId is not a string',
          cstgOptions: { subscriptionId: {}, serverPublicKey: cstgConfigParams.serverPublicKey }
        },
        {
          name: 'subscriptionId is empty',
          cstgOptions: { subscriptionId: '', serverPublicKey: cstgConfigParams.serverPublicKey }
        },
      ];
      invalidConfigs.forEach(function(scenario) {
        describe(`When ${scenario.name}`, function() {
          it('should not generate token using identity', async () => {
            config.setConfig(makePrebidConfig({ ...scenario.cstgOptions, email: 'test@email.com' }));
            const bid = await runAuction();
            expectNoIdentity(bid);
            expectGlobalToHaveNoUid2();
            expectModuleStorageEmptyOrMissing();
          });
        });
      });
    });
    describe('When email is provided in different format', function () {
      const testCases = [
        { originalEmail: 'TEst.TEST@Test.com ', normalizedEmail: 'test.test@test.com' },
        { originalEmail: 'test+test@test.com', normalizedEmail: 'test+test@test.com' },
        { originalEmail: '  testtest@test.com  ', normalizedEmail: 'testtest@test.com' },
        { originalEmail: 'TEst.TEst+123@GMail.Com', normalizedEmail: 'testtest@gmail.com' }
      ];
      testCases.forEach((testCase) => {
        describe('it should normalize the email and generate token on normalized email', async () => {
          testApiSuccessAndFailure(async function(apiSucceeds) {
            config.setConfig(makePrebidConfig({ ...cstgConfigParams, email: testCase.originalEmail }));
            apiHelpers.respondAfterDelay(auctionDelayMs / 10, server);

            await runAuction();
            if (apiSucceeds) {
              await waitForStoredToken(clientSideGeneratedToken);
              expectModuleStorageToContain(undefined, clientSideGeneratedToken, { email: testCase.normalizedEmail });
            } else {
              expectModuleStorageEmptyOrMissing();
            }
          }, cstgApiUrl, 'the generated token should be stored in the module storage', 'the module storage should not be set', false, clientSideGeneratedToken);
        });
      });
    });
  }

  describe('When neither token nor CSTG config provided', function () {
    describe('when there is a non-cstg-derived token in the module cookie', function () {
      it('the auction use stored token if it is valid', async function () {
        const originalIdentity = apiHelpers.makeTokenResponse(initialToken);
        const moduleCookie = { originalToken: originalIdentity, latestToken: originalIdentity };
        coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
        config.setConfig(makePrebidConfig({}));
        const bid = await runAuction();
        expectToken(bid, initialToken);
      });

      it('the auction should has no uid2 if stored token is invalid', async function () {
        const originalIdentity = apiHelpers.makeTokenResponse(initialToken, true, true, true);
        const moduleCookie = { originalToken: originalIdentity, latestToken: originalIdentity };
        coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
        config.setConfig(makePrebidConfig({}));
        const bid = await runAuction();
        expectNoIdentity(bid);
      });
    });

    describe('when there is a cstg-derived token in the module cookie', function () {
      it('the auction use stored token if it is valid', async function () {
        const originalIdentity = apiHelpers.makeTokenResponse(initialToken);
        const moduleCookie = { originalIdentity: makeOriginalIdentity('123@test.com'), originalToken: originalIdentity, latestToken: originalIdentity };
        coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
        config.setConfig(makePrebidConfig({}));
        const bid = await runAuction();
        expectToken(bid, initialToken);
      });

      it('the auction should has no uid2 if stored token is invalid', async function () {
        const originalIdentity = apiHelpers.makeTokenResponse(initialToken, true, true, true);
        const moduleCookie = { originalIdentity: makeOriginalIdentity('123@test.com'), originalToken: originalIdentity, latestToken: originalIdentity };
        coreStorage.setCookie(moduleCookieName, JSON.stringify(moduleCookie), cookieHelpers.getFutureCookieExpiry());
        config.setConfig(makePrebidConfig({}));
        const bid = await runAuction();
        expectNoIdentity(bid);
      });
    });

    it('the auction should has no uid2', async function () {
      config.setConfig(makePrebidConfig({}));
      const bid = await runAuction();
      expectNoIdentity(bid);
    });
  });
  describe('Uid2GetId token refresh bookkeeping', function () {
    const storageName = '__uid2_shared_lib_test';
    const now = Date.UTC(2026, 0, 1);
    const hour = 60 * 60 * 1000;
    let store; let refreshes; let sandbox; let logWarn;

    // An in-memory stand-in for the Prebid storage manager (local storage only).
    const prebidStorage = {
      cookiesAreEnabled: () => false,
      getCookie: () => null,
      setCookie: () => {},
      localStorageIsEnabled: () => true,
      getDataFromLocalStorage: (key) => store[key] ?? null,
      setDataInLocalStorage: (key, value) => { store[key] = value; },
    };
    const getStored = () => JSON.parse(store[storageName]);
    const setStored = (value) => { store[storageName] = JSON.stringify(value); };
    const makeToken = (advertisingToken, { identityExpires = now + hour, refreshFrom = now + hour / 2 } = {}) => ({
      advertising_token: advertisingToken,
      refresh_token: `${advertisingToken}-refresh-token`,
      identity_expires: identityExpires,
      refresh_from: refreshFrom,
      refresh_expires: now + 24 * hour,
      refresh_response_key: 'wR5t6HKMfJ2r4J7fEGX9Gw==',
    });
    const expiredToken = (advertisingToken) => makeToken(advertisingToken, { identityExpires: now - 1000, refreshFrom: now - 2000 });
    const getId = (params) => Uid2GetId({ apiBaseUrl: 'https://prod.uidapi.com', clientId: 'test-client', moduleName: 'uid2', internalStorage: storageName, storage: 'localStorage', ...params }, prebidStorage, () => {}, logWarn);
    const runCallback = (result) => new Promise((resolve) => result.callback(resolve));
    const respondToRefresh = (index, identity) => refreshes[index].resolve({ status: 'success', identity });

    beforeEach(function () {
      store = {};
      refreshes = [];
      sandbox = sinon.createSandbox();
      sandbox.useFakeTimers({ now, toFake: ['Date'] });
      logWarn = sandbox.spy();
      sandbox.stub(Uid2ApiClient.prototype, 'callRefreshApi').callsFake((token) => new Promise((resolve) => refreshes.push({ token, resolve })));
    });

    afterEach(function () {
      sandbox.restore();
    });

    it('keeps the publisher-supplied token as originalToken across repeated refreshes', async function () {
      const supplied = makeToken('supplied-token', { refreshFrom: now - 1000 });

      // Page 1: the supplied token is due for a refresh.
      const page1 = getId({ paramToken: supplied });
      expect(page1.id.latestToken.advertising_token).to.equal('supplied-token');
      respondToRefresh(0, makeToken('refreshed-1', { identityExpires: now + 2 * hour, refreshFrom: now - 1000 }));
      await runCallback(page1);
      expect(getStored().originalToken.advertising_token).to.equal('supplied-token');

      // Page 2: the publisher still supplies the same token; the stored one is newer and is refreshed again.
      const page2 = getId({ paramToken: supplied });
      expect(page2.id.latestToken.advertising_token).to.equal('refreshed-1');
      expect(refreshes[1].token.advertising_token).to.equal('refreshed-1');
      respondToRefresh(1, makeToken('refreshed-2', { identityExpires: now + 3 * hour }));
      await runCallback(page2);
      expect(getStored().originalToken.advertising_token).to.equal('supplied-token');
      expect(getStored().latestToken.advertising_token).to.equal('refreshed-2');

      // Page 3: the stored tokens still match the supplied token, so the newest one is used.
      const page3 = getId({ paramToken: supplied });
      expect(page3.id.latestToken.advertising_token).to.equal('refreshed-2');
      expect(refreshes).to.have.length(2);
    });

    it('keeps the stored originalToken when an expired stored token is refreshed', async function () {
      const supplied = makeToken('supplied-token', { identityExpires: now - 2000, refreshFrom: now - 3000 });
      setStored({ originalToken: supplied, latestToken: expiredToken('refreshed-1') });

      const result = getId({ paramToken: supplied });
      expect(refreshes[0].token.advertising_token).to.equal('refreshed-1');
      respondToRefresh(0, makeToken('refreshed-2'));
      await runCallback(result);
      expect(getStored().originalToken.advertising_token).to.equal('supplied-token');
      expect(getStored().latestToken.advertising_token).to.equal('refreshed-2');
    });

    it('records a new publisher-supplied token as originalToken, also when it has to be refreshed first', async function () {
      setStored({ originalToken: makeToken('old-supplied-token'), latestToken: makeToken('old-refreshed-token', { identityExpires: now + 5 * hour }) });

      const result = getId({ paramToken: expiredToken('new-supplied-token') });
      expect(refreshes[0].token.advertising_token).to.equal('new-supplied-token');
      respondToRefresh(0, makeToken('new-refreshed-token'));
      const tokens = await runCallback(result);
      expect(tokens.originalToken.advertising_token).to.equal('new-supplied-token');
      expect(getStored().originalToken.advertising_token).to.equal('new-supplied-token');
      expect(getStored().latestToken.advertising_token).to.equal('new-refreshed-token');
    });

    it('does not store a refresh if a different token was stored while it was in flight, and hands on its own tokens', async function () {
      // Another tab, with its own JavaScript context, stores token-b while this page's refresh of token-a is in flight.
      const otherUser = { originalToken: makeToken('token-b'), latestToken: makeToken('token-b') };

      const result = getId({ paramToken: expiredToken('token-a') });
      setStored(otherUser);
      respondToRefresh(0, makeToken('refreshed-a'));
      const tokens = await runCallback(result);

      expect(getStored()).to.eql(otherUser);
      expect(tokens.originalToken.advertising_token).to.equal('token-a');
      expect(tokens.latestToken.advertising_token).to.equal('refreshed-a');
      sinon.assert.calledWithMatch(logWarn, /Stored identity changed/);
    });

    it('does not hand another tab\'s refreshed identity to this page when that tab\'s refresh finishes first', async function () {
      // Two tabs refresh different expired tokens with empty storage. The other tab, with its own module state, stores
      // its refreshed token-a while this page's refresh of token-b is in flight.
      const resultB = getId({ paramToken: expiredToken('token-b') });
      const tabA = { originalToken: expiredToken('token-a'), latestToken: makeToken('refreshed-a') };
      setStored(tabA);
      respondToRefresh(0, makeToken('refreshed-b'));
      const tokensB = await runCallback(resultB);

      expect(tokensB.originalToken.advertising_token).to.equal('token-b');
      expect(tokensB.latestToken.advertising_token).to.equal('refreshed-b');
      expect(getStored()).to.eql(tabA);
    });

    it('stores a refresh if another tab stored the same identity while it was in flight', async function () {
      const supplied = expiredToken('token-a');
      const result = getId({ paramToken: supplied });
      setStored({ originalToken: supplied, latestToken: makeToken('refreshed-elsewhere') });
      respondToRefresh(0, makeToken('refreshed-a'));
      await runCallback(result);

      expect(getStored().latestToken.advertising_token).to.equal('refreshed-a');
      sinon.assert.neverCalledWithMatch(logWarn, /Stored identity changed/);
    });

    it('discards a refresh if a refresh for a different token was started after it', async function () {
      // Neither expired token is written to storage before its refresh, so storage alone can't tell them apart.
      const resultA = getId({ paramToken: expiredToken('token-a') });
      const resultB = getId({ paramToken: expiredToken('token-b') });
      respondToRefresh(0, makeToken('refreshed-a'));
      const tokensA = await runCallback(resultA);
      expect(tokensA).to.equal(null);
      expect(store[storageName]).to.equal(undefined);

      respondToRefresh(1, makeToken('refreshed-b'));
      const tokensB = await runCallback(resultB);
      expect(tokensB.latestToken.advertising_token).to.equal('refreshed-b');
      expect(getStored().originalToken.advertising_token).to.equal('token-b');
      expect(getStored().latestToken.advertising_token).to.equal('refreshed-b');
    });

    it('does not hand on stored tokens for an ignored identity when a superseded refresh is discarded', async function () {
      // Storage holds another user's tokens from an earlier visit. Uid2GetId ignores them for token-a, and nothing is
      // written before the refresh, so they are still there when the superseded refresh resolves.
      const otherUser = { originalToken: makeToken('token-x'), latestToken: makeToken('token-x') };
      setStored(otherUser);
      const resultA = getId({ paramToken: expiredToken('token-a') });
      getId({ paramToken: expiredToken('token-b') });
      respondToRefresh(0, makeToken('refreshed-a'));
      const tokensA = await runCallback(resultA);
      expect(tokensA).to.equal(null);
      expect(getStored()).to.eql(otherUser);
    });

    it('hands on the newer refresh\'s tokens when a superseded refresh resolves after it', async function () {
      const resultA = getId({ paramToken: expiredToken('token-a') });
      const resultB = getId({ paramToken: expiredToken('token-b') });
      respondToRefresh(1, makeToken('refreshed-b'));
      await runCallback(resultB);
      respondToRefresh(0, makeToken('refreshed-a'));
      const tokensA = await runCallback(resultA);
      expect(tokensA.latestToken.advertising_token).to.equal('refreshed-b');
      expect(getStored().latestToken.advertising_token).to.equal('refreshed-b');
    });

    it('stores a refresh if the same identity was refreshed elsewhere while it was in flight', async function () {
      const supplied = expiredToken('token-a');
      setStored({ originalToken: supplied, latestToken: supplied });

      const result = getId({ paramToken: supplied });
      setStored({ originalToken: supplied, latestToken: makeToken('refreshed-elsewhere') });
      respondToRefresh(0, makeToken('refreshed-a'));
      await runCallback(result);

      expect(getStored().originalToken.advertising_token).to.equal('token-a');
      expect(getStored().latestToken.advertising_token).to.equal('refreshed-a');
      sinon.assert.neverCalledWithMatch(logWarn, /Stored identity changed/);
    });

    if (FEATURES.UID2_CSTG) {
      it('does not store a refreshed CSTG token over a user who logged in while it was in flight', async function () {
        setStored({ originalIdentity: makeOriginalIdentity('a@example.com'), latestToken: expiredToken('token-a') });
        const otherUser = { originalIdentity: makeOriginalIdentity('b@example.com', 2), latestToken: makeToken('token-b') };

        const result = getId({ cstg: { ...cstgConfigParams, email: 'a@example.com' } });
        expect(refreshes[0].token.advertising_token).to.equal('token-a');
        setStored(otherUser);
        respondToRefresh(0, makeToken('refreshed-a'));
        const tokens = await runCallback(result);

        expect(getStored()).to.eql(otherUser);
        expect(tokens.originalIdentity).to.eql(makeOriginalIdentity('a@example.com'));
        expect(tokens.latestToken.advertising_token).to.equal('refreshed-a');
        sinon.assert.calledWithMatch(logWarn, /Stored identity changed/);
      });

      it('keeps the CSTG originalIdentity on a refreshed token', async function () {
        const originalIdentity = makeOriginalIdentity('a@example.com');
        setStored({ originalIdentity, latestToken: expiredToken('token-a') });

        const result = getId({ cstg: { ...cstgConfigParams, email: 'a@example.com' } });
        respondToRefresh(0, makeToken('refreshed-a'));
        await runCallback(result);

        expect(getStored().originalIdentity).to.eql(originalIdentity);
        expect(getStored().latestToken.advertising_token).to.equal('refreshed-a');
      });

      // 44 Base64 characters with no padding encode 33 bytes, too many for a SHA-256 hash.
      const base64Of33Bytes = btoa(String.fromCharCode(...new Array(33).fill(7)));

      ['emailHash', 'phoneHash'].forEach((param) => {
        it(`rejects a ${param} that decodes to 33 bytes`, function () {
          expect(base64Of33Bytes).to.have.length(44);
          getId({ cstg: { ...cstgConfigParams, [param]: base64Of33Bytes } });
          sinon.assert.calledWith(logWarn, `CSTG opts.${param} is invalid`);
        });

        it(`returns no ID, rather than another user's stored token, for a ${param} that decodes to 33 bytes`, function () {
          const otherUser = { originalIdentity: makeOriginalIdentity('a@example.com'), latestToken: makeToken('token-a') };
          setStored(otherUser);
          const result = getId({ cstg: { ...cstgConfigParams, [param]: base64Of33Bytes } });
          expect(result).to.eql({ id: null });
          expect(getStored()).to.eql(otherUser);
        });
      });

      it('returns no ID, rather than another user\'s stored token, for an invalid email', function () {
        const otherUser = { originalIdentity: makeOriginalIdentity('a@example.com'), latestToken: makeToken('token-a') };
        setStored(otherUser);
        const result = getId({ cstg: { ...cstgConfigParams, email: 'not an email' } });
        expect(result).to.eql({ id: null });
        expect(getStored()).to.eql(otherUser);
      });

      [['null', null], ['not an object', '']].forEach(([name, cstg]) => {
        it(`does not use CSTG when the CSTG options are ${name}`, function () {
          const result = getId({ cstg, paramToken: makeToken('supplied-token') });
          sinon.assert.calledWithMatch(logWarn, /CSTG is not being used/);
          expect(result.id.latestToken.advertising_token).to.equal('supplied-token');
        });
      });

      it('uses a stored CSTG token when no identity is supplied', function () {
        const stored = { originalIdentity: makeOriginalIdentity('a@example.com'), latestToken: makeToken('token-a') };
        setStored(stored);
        const result = getId({ cstg: { ...cstgConfigParams } });
        expect(result.id.latestToken.advertising_token).to.equal('token-a');
      });
    }
  });

  describe('eid', () => {
    it('uid2', function() {
      const userId = {
        uid2: { 'id': 'Sample_AD_Token' }
      };
      const newEids = createEidsArray(userId);
      expect(newEids.length).to.equal(1);
      expect(newEids[0]).to.deep.equal({
        source: 'uidapi.com',
        uids: [{
          id: 'Sample_AD_Token',
          atype: 3
        }]
      });
    });

    it('uid2 with ext', function() {
      const userId = {
        uid2: { 'id': 'Sample_AD_Token', 'ext': { 'provider': 'some.provider.com' } }
      };
      const newEids = createEidsArray(userId);
      expect(newEids.length).to.equal(1);
      expect(newEids[0]).to.deep.equal({
        source: 'uidapi.com',
        uids: [{
          id: 'Sample_AD_Token',
          atype: 3,
          ext: {
            provider: 'some.provider.com'
          }
        }]
      });
    });

    it('does not create an eid for optout values', function() {
      const newEids = createEidsArray(makeUid2OptoutContainer());
      expect(newEids.length).to.equal(0);
    });
  });
});
