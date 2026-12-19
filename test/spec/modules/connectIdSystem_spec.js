import { expect } from 'chai';
import { connectIdSubmodule, storage } from 'modules/connectIdSystem.js';
import { server } from '../../mocks/xhr.js';
import { parseQS, parseUrl, getWindowTop } from 'src/utils.js';
import * as refererDetection from '../../../src/refererDetection.js';
import { coreStorage, getConsentHash, init, setSubmoduleRegistry } from '../../../modules/userId/index.js';
import { config } from 'src/config.js';
import { hook } from 'src/hook.js';
import { getGlobal } from 'src/prebidGlobal.js';
import { allConsent } from 'src/consentHandler.js';
import 'src/prebid.js';

const TEST_SERVER_URL = getWindowTop().location.href.split('?')[0];

// The module writes its cookie on the broadest domain that takes it ('.com' before '.bs-local.com'), checking each
// write by reading it back. Unless getCookieStub returns the value written, that check never succeeds: so one write
// per level of the page's host.
function expectedCookieWrites(key, value, expires) {
  const levels = new URL(TEST_SERVER_URL).hostname.split('.');
  return levels.map((_, i) => [key, value, expires, null, '.' + levels.slice(levels.length - i - 1).join('.')]);
}

describe('Yahoo ConnectID Submodule', () => {
  const HASHED_EMAIL = '6bda6f2fa268bf0438b5423a9861a2cedaa5dec163c03f743cfe05c08a8397b2';
  const PUBLISHER_USER_ID = '975484817';
  const PIXEL_ID = '1234';
  const PROD_ENDPOINT = `https://ups.analytics.yahoo.com/ups/${PIXEL_ID}/fed`;
  const OVERRIDE_ENDPOINT = 'https://foo/bar';
  const STORAGE_KEY = 'connectId';
  const LAST_USED_KEY = 'connectId_lastUsed';
  const USP_DATA = '1YYY';
  const GPP_DATA = {
    gppString: 'gppconsent',
    applicableSections: [6, 7]
  };

  it('should have the correct module name declared', () => {
    expect(connectIdSubmodule.name).to.equal('connectId');
  });

  it('should have the correct TCFv2 Vendor ID declared', () => {
    expect(connectIdSubmodule.gvlid).to.equal(25);
  });

  describe('getId()', () => {
    let ajaxStub;
    let getAjaxFnStub;
    let getCookieStub;
    let setCookieStub;
    let getLocalStorageStub;
    let setLocalStorageStub;
    let cookiesEnabledStub;
    let localStorageEnabledStub;
    let removeLocalStorageDataStub;

    let consentData;
    beforeEach(() => {
      ajaxStub = sinon.stub();
      getAjaxFnStub = sinon.stub(connectIdSubmodule, 'getAjaxFn');
      getAjaxFnStub.returns(ajaxStub);
      getCookieStub = sinon.stub(storage, 'getCookie');
      setCookieStub = sinon.stub(storage, 'setCookie');
      cookiesEnabledStub = sinon.stub(storage, 'cookiesAreEnabled');
      getLocalStorageStub = sinon.stub(storage, 'getDataFromLocalStorage');
      setLocalStorageStub = sinon.stub(storage, 'setDataInLocalStorage');
      localStorageEnabledStub = sinon.stub(storage, 'localStorageIsEnabled');
      removeLocalStorageDataStub = sinon.stub(storage, 'removeDataFromLocalStorage');

      cookiesEnabledStub.returns(true);
      localStorageEnabledStub.returns(true);

      consentData = {
        gdpr: {
          gdprApplies: 1,
          consentString: 'GDPR_CONSENT_STRING'
        },
        gpp: {
          ...GPP_DATA
        },
        usp: USP_DATA
      };
    });

    afterEach(() => {
      getAjaxFnStub.restore();
      getCookieStub.restore();
      setCookieStub.restore();
      getLocalStorageStub.restore();
      setLocalStorageStub.restore();
      cookiesEnabledStub.restore();
      localStorageEnabledStub.restore();
      removeLocalStorageDataStub.restore();
    });

    function cookieWritesOf(key) {
      return setCookieStub.args.filter(args => args[0] === key);
    }

    function localStorageWritesOf(key) {
      return setLocalStorageStub.args.filter(args => args[0] === key);
    }

    function invokeGetIdAPI(configParams, consentData, storageConfig) {
      const config = {
        params: configParams
      };
      if (storageConfig) {
        config.storage = storageConfig;
      }
      const result = connectIdSubmodule.getId(config, consentData);
      if (typeof result === 'object' && result.callback) {
        result.callback(sinon.stub());
      }
      return result;
    }

    describe('Low level storage functionality', () => {
      const storageTestCases = [
        {
          detail: 'cookie data over local storage data',
          cookie: '{"connectId":"foo"}',
          localStorage: JSON.stringify({ connectId: 'bar' }),
          expected: { connectId: 'foo' }
        },
        {
          detail: 'cookie data if only cookie data exists',
          cookie: '{"connectId":"foo"}',
          localStorage: undefined,
          expected: { connectId: 'foo' }
        },
        {
          detail: 'local storage data if only local storage data exists',
          cookie: undefined,
          localStorage: JSON.stringify({ connectId: 'bar' }),
          expected: { connectId: 'bar' }
        },
        {
          detail: 'undefined when both cookie and local storage are empty',
          cookie: undefined,
          localStorage: undefined,
          expected: undefined
        }
      ];

      storageTestCases.forEach(testCase => it(`getId() should return ${testCase.detail}`, function () {
        getCookieStub.withArgs(STORAGE_KEY).returns(testCase.cookie);
        getLocalStorageStub.withArgs(STORAGE_KEY).returns(testCase.localStorage);

        const result = invokeGetIdAPI({
          he: HASHED_EMAIL,
          endpoint: OVERRIDE_ENDPOINT
        }, consentData);

        expect(result.id).to.be.deep.equal(testCase.expected ? testCase.expected : undefined);
      }));
    });

    describe('with invalid module configuration', () => {
      it('returns undefined if he, pixelId and puid params are not passed', () => {
        expect(invokeGetIdAPI({}, consentData)).to.be.undefined;
        expect(ajaxStub.callCount).to.equal(0);
      });

      it('returns undefined if the pixelId param is not passed', () => {
        expect(invokeGetIdAPI({
          he: HASHED_EMAIL,
          puid: PUBLISHER_USER_ID
        }, consentData)).to.be.undefined;
        expect(ajaxStub.callCount).to.equal(0);
      });
    });

    describe('with valid module configuration', () => {
      describe('when data is in client storage', () => {
        it('returns an object with the stored ID from cookies for valid module configuration and sync is done', () => {
          const cookieData = { connectId: 'foobar' };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          expect(result).to.be.an('object').that.has.all.keys('id', 'callback');
          expect(result.id).to.deep.equal(cookieData);
          expect(typeof result.callback).to.equal('function');
        });

        it('returns an object with the stored ID from cookies for valid module configuration with no user sync', () => {
          const last13Days = Date.now() - (60 * 60 * 24 * 1000 * 13);
          const cookieData = { connectId: 'foobar', he: HASHED_EMAIL, lastSynced: last13Days };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          expect(result).to.be.an('object').that.has.all.keys('id');
          expect(result.id).to.deep.equal(cookieData);
        });

        it('returns an object with the stored ID and refreshes the storages, keeping lastUsed under its own key', () => {
          const last13Days = Date.now() - (60 * 60 * 24 * 1000 * 13);
          const cookieData = { connectId: 'foobar', he: HASHED_EMAIL, lastSynced: last13Days };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          getCookieStub.withArgs(LAST_USED_KEY).returns('1');
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(20);
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          dateNowStub.restore();

          const expiryDelta = new Date(20 + 60 * 60 * 24 * 365 * 1000).toUTCString();
          expect(result).to.be.an('object').that.has.all.keys('id');
          expect(result.id).to.deep.equal(cookieData);
          // getCookieStub already holds the value written, so the first write's read-back confirms it
          expect(cookieWritesOf(STORAGE_KEY)).to.eql(expectedCookieWrites(STORAGE_KEY, JSON.stringify(cookieData), expiryDelta).slice(0, 1));
          expect(cookieWritesOf(LAST_USED_KEY)).to.eql(expectedCookieWrites(LAST_USED_KEY, '20', expiryDelta));
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(cookieData)]]);
          expect(localStorageWritesOf(LAST_USED_KEY)).to.eql([[LAST_USED_KEY, '20']]);
        });

        it('migrates a stored ID object that holds lastUsed, keeping the ID', () => {
          const last13Days = Date.now() - (60 * 60 * 24 * 1000 * 13);
          const cookieData = { connectId: 'foobar', he: HASHED_EMAIL, lastSynced: last13Days, lastUsed: 1 };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(20);
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          dateNowStub.restore();

          const idData = { connectId: 'foobar', he: HASHED_EMAIL, lastSynced: last13Days };
          const expiryDelta = new Date(20 + 60 * 60 * 24 * 365 * 1000).toUTCString();
          expect(result).to.be.an('object').that.has.all.keys('id');
          expect(result.id).to.deep.equal(idData);
          expect(cookieWritesOf(STORAGE_KEY)).to.eql(expectedCookieWrites(STORAGE_KEY, JSON.stringify(idData), expiryDelta));
          expect(cookieWritesOf(LAST_USED_KEY)).to.eql(expectedCookieWrites(LAST_USED_KEY, '20', expiryDelta));
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(idData)]]);
          expect(localStorageWritesOf(LAST_USED_KEY)).to.eql([[LAST_USED_KEY, '20']]);
        });

        it('returns an object with the stored ID from cookies and no sync when puid stays the same', () => {
          const last13Days = Date.now() - (60 * 60 * 24 * 1000 * 13);
          const cookieData = { connectId: 'foobar', puid: '123', lastSynced: last13Days };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(20);
          const result = invokeGetIdAPI({
            puid: '123',
            pixelId: PIXEL_ID
          }, consentData);
          dateNowStub.restore();

          expect(result).to.be.an('object').that.has.all.keys('id');
          delete cookieData.lastUsed;
          expect(result.id).to.deep.equal(cookieData);
        });

        it('returns an object with the stored ID from cookies and syncs because of expired auto generated puid', () => {
          const last13Days = Date.now() - (60 * 60 * 24 * 1000 * 13);
          const last31Days = Date.now() - (60 * 60 * 24 * 1000 * 31);
          const cookieData = { connectId: 'foo', he: 'email', lastSynced: last13Days, puid: '9', lastUsed: last31Days };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          delete cookieData.puid;
          delete cookieData.lastUsed;
          expect(result).to.be.an('object').that.has.all.keys('id', 'callback');
          expect(result.id).to.deep.equal(cookieData);
          expect(typeof result.callback).to.equal('function');
        });

        it('returns an object with the stored ID from cookies and does not sync for valid auto generated puid', () => {
          const last13Days = Date.now() - (60 * 60 * 24 * 1000 * 13);
          const last29Days = Date.now() - (60 * 60 * 24 * 1000 * 29);
          const cookieData = {
            connectId: 'foo',
            he: HASHED_EMAIL,
            lastSynced: last13Days,
            puid: '9',
            lastUsed: last29Days
          };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(20);
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          dateNowStub.restore();

          expect(result).to.be.an('object').that.has.all.keys('id');
          delete cookieData.lastUsed;
          expect(result.id).to.deep.equal(cookieData);
        });

        it('returns an object with the stored ID from localStorage for valid module configuration and sync is done', () => {
          const localStorageData = { connectId: 'foobarbaz' };
          getLocalStorageStub.withArgs(STORAGE_KEY).returns(localStorageData);
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          expect(result).to.be.an('object').that.has.all.keys('id', 'callback');
          expect(result.id).to.deep.equal(localStorageData);
          expect(typeof result.callback).to.equal('function');
        });

        it('returns an object with the stored ID from localStorage and refreshes the cookie storage', () => {
          const localStorageData = { connectId: 'foobarbaz' };
          getLocalStorageStub.withArgs(STORAGE_KEY).returns(localStorageData);
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(1);
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          dateNowStub.restore();

          const expiryDelta = new Date(1 + 60 * 60 * 24 * 365 * 1000);
          expect(result).to.be.an('object').that.has.all.keys('id', 'callback');
          expect(setCookieStub.args).to.eql(expectedCookieWrites(STORAGE_KEY, JSON.stringify(localStorageData), expiryDelta.toUTCString()));
        });

        it('returns an object with the stored ID from cookies and syncs because of expired TTL', () => {
          const last2Days = Date.now() - (60 * 60 * 24 * 1000 * 2);
          const last21Days = Date.now() - (60 * 60 * 24 * 1000 * 21);
          const ttl = 10000;
          const cookieData = { connectId: 'foo', he: 'email', lastSynced: last2Days, puid: '9', lastUsed: last21Days, ttl };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));

          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          expect(result).to.be.an('object').that.has.all.keys('id', 'callback');
          delete cookieData.lastUsed;
          expect(result.id).to.deep.equal(cookieData);
          expect(typeof result.callback).to.equal('function');
        });

        it('returns an object with the stored ID from cookies and not syncs because of valid TTL', () => {
          const last2Days = Date.now() - (60 * 60 * 24 * 1000 * 2);
          const last21Days = Date.now() - (60 * 60 * 24 * 1000 * 21);
          const ttl = 60 * 60 * 24 * 1000 * 3;
          const cookieData = { connectId: 'foo', he: HASHED_EMAIL, lastSynced: last2Days, puid: '9', lastUsed: last21Days, ttl };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));

          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          expect(result).to.be.an('object').that.has.all.keys('id');
          delete cookieData.lastUsed;
          expect(result.id).to.deep.equal(cookieData);
        });

        it('returns an object with the stored ID from cookies and not syncs because of valid TTL with provided puid', () => {
          const last2Days = Date.now() - (60 * 60 * 24 * 1000 * 2);
          const last21Days = Date.now() - (60 * 60 * 24 * 1000 * 21);
          const ttl = 60 * 60 * 24 * 1000 * 3;
          const cookieData = { connectId: 'foo', he: HASHED_EMAIL, lastSynced: last2Days, puid: '9', lastUsed: last21Days, ttl };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));

          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID,
            puid: '9'
          }, consentData);

          expect(result).to.be.an('object').that.has.all.keys('id');
          delete cookieData.lastUsed;
          expect(result.id).to.deep.equal(cookieData);
        });

        it('returns an object with the stored ID from cookies and syncs because is O&O traffic', () => {
          const last2Days = Date.now() - (60 * 60 * 24 * 1000 * 2);
          const last21Days = Date.now() - (60 * 60 * 24 * 1000 * 21);
          const ttl = 60 * 60 * 24 * 1000 * 3;
          const cookieData = { connectId: 'foo', he: HASHED_EMAIL, lastSynced: last2Days, puid: '9', lastUsed: last21Days, ttl };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          const getRefererInfoStub = sinon.stub(refererDetection, 'getRefererInfo');
          getRefererInfoStub.returns({
            ref: 'https://dev.fc.yahoo.com?test'
          });
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          getRefererInfoStub.restore();

          expect(result).to.be.an('object').that.has.all.keys('id', 'callback');
          delete cookieData.lastUsed;
          expect(result.id).to.deep.equal(cookieData);
          expect(typeof result.callback).to.equal('function');
        });

        it('Makes an ajax GET request to the production API endpoint with stored puid when id is stale', () => {
          const last15Days = Date.now() - (60 * 60 * 24 * 1000 * 15);
          const last29Days = Date.now() - (60 * 60 * 24 * 1000 * 29);
          const cookieData = {
            connectId: 'foobar',
            he: HASHED_EMAIL,
            lastSynced: last15Days,
            puid: '981',
            lastUsed: last29Days
          };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          const expectedParams = {
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID,
            '1p': '0',
            gdpr: '1',
            gdpr_consent: consentData.gdpr.consentString,
            v: '1',
            url: TEST_SERVER_URL,
            us_privacy: USP_DATA,
            puid: '981',
            gpp: GPP_DATA.gppString,
            gpp_sid: GPP_DATA.applicableSections.join(',')
          };
          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);

          expect(ajaxStub.firstCall.args[0].indexOf(`${PROD_ENDPOINT}?`)).to.equal(0);
          expect(requestQueryParams).to.deep.equal(expectedParams);
          expect(ajaxStub.firstCall.args[3]).to.deep.equal({ method: 'GET', withCredentials: true });
        });

        it('Makes an ajax GET request to the production API endpoint without the stored puid after 30 days', () => {
          const last31Days = Date.now() - (60 * 60 * 24 * 1000 * 31);
          const cookieData = {
            connectId: 'foobar',
            he: HASHED_EMAIL,
            lastSynced: last31Days,
            puid: '981',
            lastUsed: last31Days
          };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          const expectedParams = {
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID,
            '1p': '0',
            gdpr: '1',
            gdpr_consent: consentData.gdpr.consentString,
            v: '1',
            url: TEST_SERVER_URL,
            us_privacy: USP_DATA,
            gpp: GPP_DATA.gppString,
            gpp_sid: GPP_DATA.applicableSections.join(',')
          };
          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);

          expect(ajaxStub.firstCall.args[0].indexOf(`${PROD_ENDPOINT}?`)).to.equal(0);
          expect(requestQueryParams).to.deep.equal(expectedParams);
          expect(ajaxStub.firstCall.args[3]).to.deep.equal({ method: 'GET', withCredentials: true });
        });

        it('Makes an ajax GET request to the production API endpoint with provided puid', () => {
          const last3Days = Date.now() - (60 * 60 * 24 * 1000 * 3);
          const cookieData = {
            connectId: 'foobar',
            he: HASHED_EMAIL,
            lastSynced: last3Days,
            puid: '981',
            lastUsed: last3Days
          };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          invokeGetIdAPI({
            pixelId: PIXEL_ID,
            puid: PUBLISHER_USER_ID
          }, consentData);

          const expectedParams = {
            pixelId: PIXEL_ID,
            puid: PUBLISHER_USER_ID,
            he: HASHED_EMAIL,
            '1p': '0',
            gdpr: '1',
            gdpr_consent: consentData.gdpr.consentString,
            v: '1',
            url: TEST_SERVER_URL,
            us_privacy: USP_DATA,
            gpp: GPP_DATA.gppString,
            gpp_sid: GPP_DATA.applicableSections.join(',')
          };
          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);

          expect(ajaxStub.firstCall.args[0].indexOf(`${PROD_ENDPOINT}?`)).to.equal(0);
          expect(requestQueryParams).to.deep.equal(expectedParams);
          expect(ajaxStub.firstCall.args[3]).to.deep.equal({ method: 'GET', withCredentials: true });
        });

        it('deletes local storage data when expiry has passed', () => {
          const localStorageData = { connectId: 'foobarbaz', __expires: Date.now() - 10000 };
          getLocalStorageStub.withArgs(STORAGE_KEY).returns(localStorageData);
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          expect(removeLocalStorageDataStub.calledOnce).to.be.true;
          expect(removeLocalStorageDataStub.firstCall.args[0]).to.equal(STORAGE_KEY);
          expect(result.id).to.equal(undefined);
          expect(result.callback).to.be.a('function');
        });

        it('will not delete local storage data when expiry has not passed', () => {
          const localStorageData = { connectId: 'foobarbaz', __expires: Date.now() + 10000 };
          getLocalStorageStub.withArgs(STORAGE_KEY).returns(localStorageData);
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          expect(removeLocalStorageDataStub.calledOnce).to.be.false;
          expect(result.id).to.deep.equal(localStorageData);
        });
      });

      describe('when no data in client storage', () => {
        it('returns an object with the callback function if the endpoint override param and the he params are passed', () => {
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            endpoint: OVERRIDE_ENDPOINT
          }, consentData);
          expect(result).to.be.an('object').that.has.all.keys('callback');
          expect(result.callback).to.be.a('function');
        });

        it('returns an object with the callback function if the endpoint override param and the puid params are passed', () => {
          const result = invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            endpoint: OVERRIDE_ENDPOINT
          }, consentData);
          expect(result).to.be.an('object').that.has.all.keys('callback');
          expect(result.callback).to.be.a('function');
        });

        it('returns an object with the callback function if the endpoint override param and the puid and he params are passed', () => {
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            puid: PUBLISHER_USER_ID,
            endpoint: OVERRIDE_ENDPOINT
          }, consentData);
          expect(result).to.be.an('object').that.has.all.keys('callback');
          expect(result.callback).to.be.a('function');
        });

        it('returns an object with the callback function if the pixelId and he params are passed', () => {
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          expect(result).to.be.an('object').that.has.all.keys('callback');
          expect(result.callback).to.be.a('function');
        });

        it('returns an object with the callback function if the pixelId and puid params are passed', () => {
          const result = invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID
          }, consentData);
          expect(result).to.be.an('object').that.has.all.keys('callback');
          expect(result.callback).to.be.a('function');
        });

        it('returns an object with the callback function if the pixelId, he and puid params are passed', () => {
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID
          }, consentData);
          expect(result).to.be.an('object').that.has.all.keys('callback');
          expect(result.callback).to.be.a('function');
        });

        function mockOptout(value) {
          getLocalStorageStub.callsFake((key) => {
            if (key === 'connectIdOptOut') return value;
          });
        }

        it('returns an undefined if the Yahoo specific opt-out key is present in local storage', () => {
          mockOptout('1');
          expect(invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData)).to.be.undefined;
        });

        it('returns an object with the callback function if the correct params are passed and Yahoo opt-out value is not "1"', () => {
          mockOptout('true');
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);
          expect(result).to.be.an('object').that.has.all.keys('callback');
          expect(result.callback).to.be.a('function');
        });

        it('Makes an ajax GET request to the production API endpoint with pixelId and he query params', () => {
          invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          const expectedParams = {
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID,
            '1p': '0',
            gdpr: '1',
            gdpr_consent: consentData.gdpr.consentString,
            v: '1',
            url: TEST_SERVER_URL,
            us_privacy: USP_DATA,
            gpp: GPP_DATA.gppString,
            gpp_sid: GPP_DATA.applicableSections.join(',')
          };
          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);

          expect(ajaxStub.firstCall.args[0].indexOf(`${PROD_ENDPOINT}?`)).to.equal(0);
          expect(requestQueryParams).to.deep.equal(expectedParams);
          expect(ajaxStub.firstCall.args[3]).to.deep.equal({ method: 'GET', withCredentials: true });
        });

        it('Makes an ajax GET request to the production API endpoint with pixelId and puid query params', () => {
          invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID
          }, consentData);

          const expectedParams = {
            v: '1',
            '1p': '0',
            gdpr: '1',
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID,
            gdpr_consent: consentData.gdpr.consentString,
            url: TEST_SERVER_URL,
            us_privacy: USP_DATA,
            gpp: GPP_DATA.gppString,
            gpp_sid: GPP_DATA.applicableSections.join(',')
          };
          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);

          expect(ajaxStub.firstCall.args[0].indexOf(`${PROD_ENDPOINT}?`)).to.equal(0);
          expect(requestQueryParams).to.deep.equal(expectedParams);
          expect(ajaxStub.firstCall.args[3]).to.deep.equal({ method: 'GET', withCredentials: true });
        });

        it('Makes an ajax GET request to the production API endpoint with pixelId, puid and he query params', () => {
          invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData);

          const expectedParams = {
            puid: PUBLISHER_USER_ID,
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID,
            '1p': '0',
            gdpr: '1',
            gdpr_consent: consentData.gdpr.consentString,
            v: '1',
            url: TEST_SERVER_URL,
            us_privacy: USP_DATA,
            gpp: GPP_DATA.gppString,
            gpp_sid: GPP_DATA.applicableSections.join(',')
          };
          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);

          expect(ajaxStub.firstCall.args[0].indexOf(`${PROD_ENDPOINT}?`)).to.equal(0);
          expect(requestQueryParams).to.deep.equal(expectedParams);
          expect(ajaxStub.firstCall.args[3]).to.deep.equal({ method: 'GET', withCredentials: true });
        });

        it('Makes an ajax GET request to the specified override API endpoint with query params', () => {
          invokeGetIdAPI({
            he: HASHED_EMAIL,
            endpoint: OVERRIDE_ENDPOINT
          }, consentData);

          const expectedParams = {
            he: HASHED_EMAIL,
            '1p': '0',
            gdpr: '1',
            gdpr_consent: consentData.gdpr.consentString,
            v: '1',
            url: TEST_SERVER_URL,
            us_privacy: USP_DATA,
            gpp: GPP_DATA.gppString,
            gpp_sid: GPP_DATA.applicableSections.join(',')
          };
          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);

          expect(ajaxStub.firstCall.args[0].indexOf(`${OVERRIDE_ENDPOINT}?`)).to.equal(0);
          expect(requestQueryParams).to.deep.equal(expectedParams);
          expect(ajaxStub.firstCall.args[3]).to.deep.equal({ method: 'GET', withCredentials: true });
        });

        it('Makes an ajax GET request to the specified override API endpoint without GPP', () => {
          consentData.gpp = undefined;
          invokeGetIdAPI({
            he: HASHED_EMAIL,
            endpoint: OVERRIDE_ENDPOINT
          }, consentData);

          const expectedParams = {
            he: HASHED_EMAIL,
            '1p': '0',
            gdpr: '1',
            gdpr_consent: consentData.gdpr.consentString,
            v: '1',
            url: TEST_SERVER_URL,
            us_privacy: USP_DATA
          };
          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);

          expect(ajaxStub.firstCall.args[0].indexOf(`${OVERRIDE_ENDPOINT}?`)).to.equal(0);
          expect(requestQueryParams).to.deep.equal(expectedParams);
          expect(ajaxStub.firstCall.args[3]).to.deep.equal({ method: 'GET', withCredentials: true });
        });

        it('sets the callbacks param of the ajax function call correctly', () => {
          invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID,
          }, consentData);

          expect(ajaxStub.firstCall.args[1]).to.be.an('object').that.has.all.keys(['success', 'error']);
        });

        it('sets GDPR consent data flag correctly when call is under GDPR jurisdiction.', () => {
          invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID,
          }, consentData);

          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);
          expect(requestQueryParams.gdpr).to.equal('1');
          expect(requestQueryParams.gdpr_consent).to.equal(consentData.gdpr.consentString);
        });

        it('sets GDPR consent data flag correctly when call is NOT under GDPR jurisdiction.', () => {
          consentData.gdpr.gdprApplies = false;

          invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID,
          }, consentData);

          const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);
          expect(requestQueryParams.gdpr).to.equal('0');
          expect(requestQueryParams.gdpr_consent).to.equal('');
        });

        [1, '1', true].forEach(firstPartyParamValue => {
          it(`sets 1p payload property to '1' for a config value of ${firstPartyParamValue}`, () => {
            invokeGetIdAPI({
              '1p': firstPartyParamValue,
              he: HASHED_EMAIL,
              pixelId: PIXEL_ID,
            }, consentData);

            const requestQueryParams = parseQS(ajaxStub.firstCall.args[0].split('?')[1]);
            expect(requestQueryParams['1p']).to.equal('1');
          });
        });

        it('stores the result in client both storages', () => {
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(0);
          getAjaxFnStub.restore();
          const upsResponse = { connectid: 'foobarbaz' };
          const expiryDelta = new Date(60 * 60 * 24 * 365 * 1000);
          invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID
          }, consentData);
          const request = server.requests[0];
          request.respond(
            200,
            { 'Content-Type': 'application/json' },
            JSON.stringify(upsResponse)
          );
          const storage = Object.assign({}, upsResponse, {
            puid: PUBLISHER_USER_ID,
            lastSynced: 0
          });
          dateNowStub.restore();

          const cookieDomain = parseUrl(TEST_SERVER_URL).hostname;
          const idCookie = cookieWritesOf(STORAGE_KEY).pop();
          expect(idCookie).to.eql([STORAGE_KEY, JSON.stringify(storage), expiryDelta.toUTCString(), null, `.${cookieDomain}`]);
          expect(cookieWritesOf(LAST_USED_KEY).pop()).to.eql([LAST_USED_KEY, '0', expiryDelta.toUTCString(), null, `.${cookieDomain}`]);
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(storage)]]);
          expect(localStorageWritesOf(LAST_USED_KEY)).to.eql([[LAST_USED_KEY, '0']]);
        });

        it('stores the result in localStorage if cookies are not permitted', () => {
          getAjaxFnStub.restore();
          cookiesEnabledStub.returns(false);
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(0);
          const upsResponse = { connectid: 'barfoo' };
          const expectedStoredData = {
            connectid: 'barfoo',
            puid: PUBLISHER_USER_ID,
            lastSynced: 0
          };
          invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID
          }, consentData);
          const request = server.requests[0];
          request.respond(
            200,
            { 'Content-Type': 'application/json' },
            JSON.stringify(upsResponse)
          );
          dateNowStub.restore();

          expect(setCookieStub.called).to.be.false;
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(expectedStoredData)]]);
          expect(localStorageWritesOf(LAST_USED_KEY)).to.eql([[LAST_USED_KEY, '0']]);
        });

        it('stores the result in localStorage only when storage type is html5', () => {
          getAjaxFnStub.restore();
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(0);
          const upsResponse = { connectid: 'html5only' };
          const expectedStoredData = {
            connectid: 'html5only',
            puid: PUBLISHER_USER_ID,
            lastSynced: 0
          };
          invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID
          }, consentData, { type: 'html5' });
          const request = server.requests[0];
          request.respond(
            200,
            { 'Content-Type': 'application/json' },
            JSON.stringify(upsResponse)
          );
          dateNowStub.restore();

          expect(setCookieStub.called).to.be.false;
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(expectedStoredData)]]);
          expect(localStorageWritesOf(LAST_USED_KEY)).to.eql([[LAST_USED_KEY, '0']]);
        });

        it('stores the result in cookie only when storage type is cookie', () => {
          getAjaxFnStub.restore();
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(0);
          const upsResponse = { connectid: 'cookieonly' };
          const expectedStoredData = {
            connectid: 'cookieonly',
            puid: PUBLISHER_USER_ID,
            lastSynced: 0
          };
          const expiryDelta = new Date(60 * 60 * 24 * 365 * 1000);
          invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID
          }, consentData, { type: 'cookie' });
          const request = server.requests[0];
          request.respond(
            200,
            { 'Content-Type': 'application/json' },
            JSON.stringify(upsResponse)
          );
          dateNowStub.restore();

          expect(cookieWritesOf(STORAGE_KEY).pop().slice(0, 3)).to.eql([STORAGE_KEY, JSON.stringify(expectedStoredData), expiryDelta.toUTCString()]);
          expect(cookieWritesOf(LAST_USED_KEY).pop().slice(0, 3)).to.eql([LAST_USED_KEY, '0', expiryDelta.toUTCString()]);
          expect(setLocalStorageStub.called).to.be.false;
        });

        it('does not sync localStorage to cookie when storage type is html5', () => {
          const localStorageData = { connectId: 'foobarbaz' };
          getLocalStorageStub.withArgs(STORAGE_KEY).returns(localStorageData);
          invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData, { type: 'html5' });

          expect(setCookieStub.called).to.be.false;
        });

        it('updates existing ID with html5 storage type without writing cookie', () => {
          const last13Days = Date.now() - (60 * 60 * 24 * 1000 * 13);
          const cookieData = { connectId: 'foobar', he: HASHED_EMAIL, lastSynced: last13Days };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(20);
          const result = invokeGetIdAPI({
            he: HASHED_EMAIL,
            pixelId: PIXEL_ID
          }, consentData, { type: 'html5' });
          dateNowStub.restore();

          expect(result).to.be.an('object').that.has.all.keys('id');
          expect(setCookieStub.called).to.be.false;
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(cookieData)]]);
          expect(localStorageWritesOf(LAST_USED_KEY)).to.eql([[LAST_USED_KEY, '20']]);
        });

        it('stores the result in both storages when storage type is cookie&html5', () => {
          getAjaxFnStub.restore();
          const dateNowStub = sinon.stub(Date, 'now');
          dateNowStub.returns(0);
          const upsResponse = { connectid: 'both' };
          const expectedStoredData = {
            connectid: 'both',
            puid: PUBLISHER_USER_ID,
            lastSynced: 0
          };
          const expiryDelta = new Date(60 * 60 * 24 * 365 * 1000);
          invokeGetIdAPI({
            puid: PUBLISHER_USER_ID,
            pixelId: PIXEL_ID
          }, consentData, { type: 'cookie&html5' });
          const request = server.requests[0];
          request.respond(
            200,
            { 'Content-Type': 'application/json' },
            JSON.stringify(upsResponse)
          );
          dateNowStub.restore();

          expect(cookieWritesOf(STORAGE_KEY).pop().slice(0, 3)).to.eql([STORAGE_KEY, JSON.stringify(expectedStoredData), expiryDelta.toUTCString()]);
          expect(cookieWritesOf(LAST_USED_KEY).pop().slice(0, 3)).to.eql([LAST_USED_KEY, '0', expiryDelta.toUTCString()]);
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(expectedStoredData)]]);
          expect(localStorageWritesOf(LAST_USED_KEY)).to.eql([[LAST_USED_KEY, '0']]);
        });
      });
    });
    describe('lastUsed', () => {
      const DAY = 60 * 60 * 24 * 1000;
      let dateNowStub;
      let now;

      beforeEach(() => {
        now = Date.now();
        dateNowStub = sinon.stub(Date, 'now').callsFake(() => now);
      });

      afterEach(() => {
        dateNowStub.restore();
      });

      it('does not change the ID cookie value across repeated getId calls', () => {
        const cookieData = { connectId: 'foobar', he: HASHED_EMAIL, lastSynced: now - DAY };
        getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
        invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData);
        const firstUse = now;
        now += 1000;
        invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData);

        const idValues = new Set(cookieWritesOf(STORAGE_KEY).map(args => args[1]));
        expect([...idValues]).to.eql([JSON.stringify(cookieData)]);
        expect(new Set(cookieWritesOf(LAST_USED_KEY).map(args => args[1]))).to.eql(new Set([String(firstUse), String(now)]));
        expect(localStorageWritesOf(STORAGE_KEY).map(args => args[1])).to.eql([JSON.stringify(cookieData), JSON.stringify(cookieData)]);
        expect(localStorageWritesOf(LAST_USED_KEY).map(args => args[1])).to.eql([String(firstUse), String(now)]);
      });

      [
        ['cookie', (value) => getCookieStub.withArgs(LAST_USED_KEY).returns(value)],
        ['localStorage', (value) => getLocalStorageStub.withArgs(LAST_USED_KEY).returns(value)],
      ].forEach(([store, setLastUsed]) => {
        it(`drops the stored puid and resyncs when the ${store} lastUsed is more than 30 days old`, () => {
          const cookieData = { connectId: 'foo', he: HASHED_EMAIL, lastSynced: now - 13 * DAY, puid: '9' };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          setLastUsed(String(now - 31 * DAY));
          const result = invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData);

          expect(result).to.have.all.keys('id', 'callback');
          expect(result.id).to.deep.equal({ connectId: 'foo', he: HASHED_EMAIL, lastSynced: now - 13 * DAY });
          expect(parseQS(ajaxStub.firstCall.args[0].split('?')[1])).to.not.have.property('puid');
        });

        it(`keeps the stored puid without resyncing when the ${store} lastUsed is less than 30 days old`, () => {
          const cookieData = { connectId: 'foo', he: HASHED_EMAIL, lastSynced: now - 13 * DAY, puid: '9' };
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
          setLastUsed(String(now - 29 * DAY));
          const result = invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData);

          expect(result).to.have.all.keys('id');
          expect(result.id).to.deep.equal(cookieData);
        });
      });

      it('uses the latest lastUsed when the ID object still holds an older one', () => {
        const cookieData = { connectId: 'foo', he: HASHED_EMAIL, lastSynced: now - 13 * DAY, puid: '9', lastUsed: now - 31 * DAY };
        getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(cookieData));
        getCookieStub.withArgs(LAST_USED_KEY).returns(String(now - DAY));
        const result = invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData);

        expect(result).to.have.all.keys('id');
        expect(result.id.puid).to.equal('9');
      });

      it('reads and migrates an ID from localStorage that holds lastUsed', () => {
        const localStorageData = { connectId: 'foo', he: HASHED_EMAIL, lastSynced: now - DAY, lastUsed: now - DAY };
        getLocalStorageStub.withArgs(STORAGE_KEY).returns(JSON.stringify(localStorageData));
        const result = invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData);

        const idData = { connectId: 'foo', he: HASHED_EMAIL, lastSynced: now - DAY };
        expect(result.id).to.deep.equal(idData);
        expect(cookieWritesOf(STORAGE_KEY).map(args => args[1])).to.satisfy(values => values.every(value => value === JSON.stringify(idData)));
        expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(idData)]]);
      });
    });

    describe('storage.serverSet', () => {
      const DAY = 60 * 60 * 24 * 1000;
      const SERVER_SET = { name: 'connectId', type: 'cookie&html5', serverSet: true };
      let dateNowStub;
      let now;

      beforeEach(() => {
        now = Date.now();
        dateNowStub = sinon.stub(Date, 'now').callsFake(() => now);
      });

      afterEach(() => {
        dateNowStub.restore();
      });

      function storedIdData() {
        return { connectId: 'foobar', he: HASHED_EMAIL, lastSynced: now - DAY };
      }

      describe('when true', () => {
        it('does not rewrite an ID cookie that already holds the ID', () => {
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(storedIdData()));
          const result = invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData, SERVER_SET);

          expect(result.id).to.deep.equal(storedIdData());
          expect(cookieWritesOf(STORAGE_KEY)).to.have.length(0);
        });

        it('still writes lastUsed and localStorage', () => {
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(storedIdData()));
          invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData, SERVER_SET);

          expect(cookieWritesOf(LAST_USED_KEY).map(args => args[1])).to.include(String(now));
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(storedIdData())]]);
          expect(localStorageWritesOf(LAST_USED_KEY)).to.eql([[LAST_USED_KEY, String(now)]]);
        });

        it('rewrites an ID cookie that still holds lastUsed, without it', () => {
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify({ ...storedIdData(), lastUsed: now - DAY }));
          invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData, SERVER_SET);

          expect(cookieWritesOf(STORAGE_KEY).pop()[1]).to.equal(JSON.stringify(storedIdData()));
        });

        it('writes a changed ID', () => {
          getAjaxFnStub.restore();
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify({ connectId: 'old', lastSynced: now - 15 * DAY }));
          invokeGetIdAPI({ pixelId: PIXEL_ID }, consentData, SERVER_SET);
          server.requests[0].respond(200, { 'Content-Type': 'application/json' }, JSON.stringify({ connectId: 'new' }));

          expect(cookieWritesOf(STORAGE_KEY).pop()[1]).to.equal(JSON.stringify({ connectId: 'new', lastSynced: now }));
        });

        it('writes the ID when no cookie is stored', () => {
          getAjaxFnStub.restore();
          invokeGetIdAPI({ pixelId: PIXEL_ID }, consentData, SERVER_SET);
          server.requests[0].respond(200, { 'Content-Type': 'application/json' }, JSON.stringify({ connectId: 'new' }));

          expect(cookieWritesOf(STORAGE_KEY).pop()[1]).to.equal(JSON.stringify({ connectId: 'new', lastSynced: now }));
        });

        it('reads the ID from a URI-encoded localStorage value, as the User ID module stores it, when the cookie is gone', () => {
          getCookieStub.withArgs(STORAGE_KEY).returns(null);
          getLocalStorageStub.withArgs(STORAGE_KEY).returns(encodeURIComponent(JSON.stringify(storedIdData())));
          const result = invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData, { ...SERVER_SET, name: STORAGE_KEY });

          expect(result).to.have.all.keys('id');
          expect(result.id).to.deep.equal(storedIdData());
          expect(connectIdSubmodule.decode(result.id)).to.deep.equal({ connectId: 'foobar' });
          expect(cookieWritesOf(STORAGE_KEY).pop()[1]).to.equal(JSON.stringify(storedIdData()));
          expect(localStorageWritesOf(STORAGE_KEY)).to.eql([[STORAGE_KEY, JSON.stringify(storedIdData())]]);
        });

        it('writes the ID when the cookie cannot be read back for comparison', () => {
          getCookieStub.withArgs(STORAGE_KEY)
            .onFirstCall().returns(JSON.stringify(storedIdData()))
            .throws(new URIError('URI malformed'));
          invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData, SERVER_SET);

          expect(cookieWritesOf(STORAGE_KEY).pop()[1]).to.equal(JSON.stringify(storedIdData()));
        });
      });

      [
        ['not set', { name: 'connectId', type: 'cookie&html5' }],
        ['not true', { ...SERVER_SET, serverSet: 'true' }],
      ].forEach(([desc, storageConfig]) => {
        it(`rewrites an unchanged ID cookie when ${desc}`, () => {
          getCookieStub.withArgs(STORAGE_KEY).returns(JSON.stringify(storedIdData()));
          invokeGetIdAPI({ he: HASHED_EMAIL, pixelId: PIXEL_ID }, consentData, storageConfig);

          expect(cookieWritesOf(STORAGE_KEY).pop()[1]).to.equal(JSON.stringify(storedIdData()));
        });
      });
    });

    describe('userHasOptedOut()', () => {
      it('should return a function', () => {
        expect(connectIdSubmodule.userHasOptedOut).to.be.a('function');
      });

      it('should return false when local storage key has not been set', () => {
        expect(connectIdSubmodule.userHasOptedOut()).to.be.false;
      });

      it('should return true when local storage key has been set to "1"', () => {
        getLocalStorageStub.returns('1');
        expect(connectIdSubmodule.userHasOptedOut()).to.be.true;
      });

      it('should return false when local storage key has not been set to "1"', () => {
        getLocalStorageStub.returns('hello');
        expect(connectIdSubmodule.userHasOptedOut()).to.be.false;
      });
    });
  });

  describe('decode()', () => {
    let userHasOptedOutStub;
    beforeEach(() => {
      userHasOptedOutStub = sinon.stub(connectIdSubmodule, 'userHasOptedOut');
      userHasOptedOutStub.returns(false);
    });

    afterEach(() => {
      userHasOptedOutStub.restore();
    });

    const VALID_API_RESPONSES = [{
      key: 'connectid',
      expected: '4567',
      payload: {
        connectid: '4567'
      }
    },
    {
      key: 'connectId',
      expected: '9924',
      payload: {
        connectId: '9924'
      }
    }];
    VALID_API_RESPONSES.forEach(responseData => {
      it(`should return a newly constructed object with the connect ID for a payload with ${responseData.key} key(s)`, () => {
        expect(connectIdSubmodule.decode(responseData.payload)).to.deep.equal(
          { connectId: responseData.expected }
        );
      });
    });

    [{}, '', { foo: 'bar' }].forEach((response) => {
      it(`should return undefined for an invalid response "${JSON.stringify(response)}"`, () => {
        expect(connectIdSubmodule.decode(response)).to.be.undefined;
      });
    });

    it('should return undefined if user has utilised the easy opt-out mechanism', () => {
      userHasOptedOutStub.returns(true);
      expect(connectIdSubmodule.decode(VALID_API_RESPONSES[0].payload)).to.be.undefined;
    });
  });

  describe('getAjaxFn()', () => {
    it('should return a function', () => {
      expect(connectIdSubmodule.getAjaxFn()).to.be.a('function');
    });
  });

  describe('isEUConsentRequired()', () => {
    it('should return a function', () => {
      expect(connectIdSubmodule.isEUConsentRequired).to.be.a('function');
    });

    it('should be false if consent data is empty', () => {
      expect(connectIdSubmodule.isEUConsentRequired({})).to.be.false;
    });

    it('should be false if consent data.gdpr object is empty', () => {
      expect(connectIdSubmodule.isEUConsentRequired({
        gdpr: {}
      })).to.be.false;
    });

    it('should return false if consent consentData.applies is false', () => {
      expect(connectIdSubmodule.isEUConsentRequired({
        gdprApplies: false
      })).to.be.false;
    });

    it('should return true if consent data.gdpr.applies is true', () => {
      expect(connectIdSubmodule.isEUConsentRequired({
        gdprApplies: true
      })).to.be.true;
    });
  });

  describe('through the User ID module, with a copy of the ID stored by the User ID module', () => {
    const CORE_STORAGE_NAME = 'connectIdCore';
    const DAY = 60 * 60 * 24 * 1000;
    let ajaxStub;
    let storageStubs;

    function clearCoreCopy() {
      const past = new Date(0).toUTCString();
      ['', '_cst', '_last'].forEach(suffix => coreStorage.setCookie(CORE_STORAGE_NAME + suffix, '', past));
    }

    function startUserId(storage) {
      init(config);
      setSubmoduleRegistry([connectIdSubmodule]);
      config.setConfig({
        userSync: {
          syncDelay: 0,
          auctionDelay: 100,
          userIds: [{ name: 'connectId', params: { pixelId: PIXEL_ID }, storage }]
        }
      });
      return getGlobal().getUserIdsAsync();
    }

    before(() => {
      hook.ready();
    });

    beforeEach(() => {
      allConsent.reset();
      ajaxStub = sinon.stub();
      sinon.stub(connectIdSubmodule, 'getAjaxFn').returns(ajaxStub);
      // the module's own stored ID is older than its 14-day TTL
      const staleId = JSON.stringify({ connectId: 'stale', lastSynced: Date.now() - 15 * DAY });
      storageStubs = [
        sinon.stub(storage, 'cookiesAreEnabled').returns(true),
        sinon.stub(storage, 'localStorageIsEnabled').returns(true),
        sinon.stub(storage, 'getCookie').callsFake(key => key === STORAGE_KEY ? staleId : null),
        sinon.stub(storage, 'setCookie'),
        sinon.stub(storage, 'getDataFromLocalStorage').returns(null),
        sinon.stub(storage, 'setDataInLocalStorage'),
      ];
      const future = new Date(Date.now() + DAY).toUTCString();
      coreStorage.setCookie(CORE_STORAGE_NAME, JSON.stringify({ connectId: 'stale' }), future);
      coreStorage.setCookie(`${CORE_STORAGE_NAME}_cst`, getConsentHash(), future);
    });

    afterEach(() => {
      connectIdSubmodule.getAjaxFn.restore();
      storageStubs.forEach(stub => stub.restore());
      clearCoreCopy();
      config.resetConfig();
      init(config);
    });

    const SERVER_SET = { name: CORE_STORAGE_NAME, type: 'cookie', expires: 365, serverSet: true };

    async function waitForRequest() {
      for (let i = 0; i < 20 && !ajaxStub.called; i++) {
        await new Promise(resolve => setTimeout(resolve));
      }
    }

    function expectNoCoreCopy() {
      expect(coreStorage.getCookie(CORE_STORAGE_NAME)).to.not.be.ok;
      expect(coreStorage.getCookie(`${CORE_STORAGE_NAME}_cst`)).to.not.be.ok;
    }

    describe('with storage.serverSet', () => {
      it('removes the copy without a request, so that the module checks the ID on the next page view', async () => {
        await startUserId(SERVER_SET);

        expect(ajaxStub.called).to.be.false;
        expect(getGlobal().getUserIds().connectId).to.equal('stale');
        expectNoCoreCopy();

        const ids = startUserId(SERVER_SET);
        await waitForRequest();
        expect(ajaxStub.callCount).to.equal(1);
        expect(ajaxStub.firstCall.args[0].indexOf(`${PROD_ENDPOINT}?`)).to.equal(0);
        ajaxStub.firstCall.args[1].success(JSON.stringify({ connectId: 'fresh' }));
        await ids;

        expect(getGlobal().getUserIds().connectId).to.equal('fresh');
        expectNoCoreCopy();
      });

      describe('and no copy', () => {
        beforeEach(clearCoreCopy);

        it('keeps the stored ID when the refresh fails', async () => {
          const ids = startUserId(SERVER_SET);
          await waitForRequest();
          ajaxStub.firstCall.args[1].error('failed');
          await ids;

          expect(getGlobal().getUserIds().connectId).to.equal('stale');
          expectNoCoreCopy();
        });
      });
    });

    it('uses the stored copy without calling the module when storage.serverSet is not set', async () => {
      await startUserId({ name: CORE_STORAGE_NAME, type: 'cookie', expires: 365 });
      expect(ajaxStub.called).to.be.false;
      expect(getGlobal().getUserIds().connectId).to.equal('stale');
    });
  });
});
