/* eslint-disable promise/param-names */
import { expect } from 'chai';
import * as utils from 'src/utils.js';
import { server } from 'test/mocks/xhr.js';
import { targetingConfigApi } from 'test/mocks/gpt.js';
import {
  intentIqIdSubmodule,
  handleClientHints,
  dep,
  firstPartyData as moduleFPD,
  isCMPStringTheSame, createPixelUrl, translateMetadata,
  initializeGlobalIIQ,
  setGamReporting
} from '../../../modules/intentIqIdSystem.js';
import { storage, readData, storeData } from '../../../libraries/intentIqUtils/storageUtils.js';
import { gppDataHandler, uspDataHandler, gdprDataHandler } from '../../../src/consentHandler.js';
import { clearAllCookies } from '../../helpers/cookies.js';
import { detectBrowser, detectBrowserFromUserAgent, detectBrowserFromUserAgentData } from '../../../libraries/intentIqUtils/detectBrowserUtils.js';
import { CLIENT_HINTS_KEY, FIRST_PARTY_KEY, PREBID, WITH_IIQ, WITHOUT_IIQ } from '../../../libraries/intentIqConstants/intentIqConstants.js';
import { decryptData, encryptData } from '../../../libraries/intentIqUtils/cryptionUtils.js';
import { highEntropyValuesAccessor } from '../../../src/fpd/sua.js';
import { getGlobal } from '../../../src/prebidGlobal.js';
import { registerActivityControl } from '../../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_EIDS } from '../../../src/activities/activities.js';
import { ACTIVITY_PARAM_COMPONENT_NAME } from '../../../src/activities/params.js';
import { createEidsArray } from '../../../modules/userId/eids.js';
import * as refererDetection from '../../../src/refererDetection.js';
import { config } from '../../../src/config.js';

const partner = 10;
const pai = '11';
const partnerClientId = '12';
const partnerClientIdType = 0;
const sourceMetaData = '1.1.1.1';
const defaultConfigParams = { params: { partner } };
const paiConfigParams = { params: { partner, pai } };
const pcidConfigParams = { params: { partner, partnerClientIdType, partnerClientId } };
const allConfigParams = { params: { partner, pai, partnerClientIdType, partnerClientId, sourceMetaData } };
const responseHeader = { 'Content-Type': 'application/json' };

export const testClientHints = {
  architecture: 'x86',
  bitness: '64',
  brands: [
    {
      brand: 'Not(A:Brand',
      version: '24'
    },
    {
      brand: 'Chromium',
      version: '122'
    }
  ],
  fullVersionList: [
    {
      brand: 'Not(A:Brand',
      version: '24.0.0.0'
    },
    {
      brand: 'Chromium',
      version: '122.0.6261.128'
    }
  ],
  mobile: false,
  model: '',
  platform: 'Linux',
  platformVersion: '6.5.0',
  wow64: false
};

function stubCHDeferred(stub) {
  let resolve;
  const p = new Promise(res => { resolve = res; });
  stub.returns(p);
  return { resolve };
}

async function waitForClientHints() {
  const clock = globalThis.__iiqClock;

  if (clock && typeof clock.runAllAsync === 'function') {
    await clock.runAllAsync();
  } else if (clock && typeof clock.runAll === 'function') {
    clock.runAll();
    await Promise.resolve();
    await Promise.resolve();
  } else if (clock && typeof clock.runToLast === 'function') {
    clock.runToLast();
    await Promise.resolve();
  } else if (clock && typeof clock.tick === 'function') {
    clock.tick(0);
    await Promise.resolve();
  } else {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 0));
  }
}

const testAPILink = 'https://new-test-api.intentiq.com';
const syncTestAPILink = 'https://new-test-sync.intentiq.com';
const mockGAM = () => ({
  cmd: [],
  ...targetingConfigApi()
});
const getGamTargeting = (gam, key) => gam.getConfig('targeting').targeting[key];
const getGamTargetingKeys = (gam) => Object.keys(gam.getConfig('targeting').targeting);

const regionCases = [
  { name: 'no region (default)', region: undefined, expected: 'https://api.intentiq.com' },
  { name: 'apac', region: 'apac', expected: 'https://api-apac.intentiq.com' },
  { name: 'emea', region: 'emea', expected: 'https://api-emea.intentiq.com' },
  { name: 'gdpr', region: 'gdpr', expected: 'https://api-gdpr.intentiq.com' }
];

const syncRegionCases = [
  { name: 'default', region: undefined, expected: 'https://sync.intentiq.com' },
  { name: 'apac', region: 'apac', expected: 'https://sync-apac.intentiq.com' },
  { name: 'emea', region: 'emea', expected: 'https://sync-emea.intentiq.com' },
  { name: 'gdpr', region: 'gdpr', expected: 'https://sync-gdpr.intentiq.com' },
];

describe('IntentIQ tests', function () {
  this.timeout(10000);
  let sandbox;
  let logErrorStub;
  let clock;
  let politeTriggerPixelStub;
  let getHighEntropyValuesStub;
  const syncPixels = () => politeTriggerPixelStub.getCalls().map((call) => ({ url: call.args[0], args: call.args }));
  const testLSValue = {
    'date': Date.now(),
    'cttl': 2000,
    'rrtt': 123
  };
  const testLSValueWithData = {
    'date': Date.now(),
    'cttl': 9999999999999,
    'rrtt': 123,
    'data': '81.8.79.67.78.89.8.16.113.81.8.94.79.89.94.8.16.8.89.69.71.79.10.78.75.94.75.8.87.119.87'
  };
  const testResponseWithValues = {
    'abPercentage': 90,
    'adt': 1,
    'ct': 2,
    'data': 'testdata',
    'dbsaved': 'false',
    'ls': true,
    'mde': true,
    'tc': 4
  };

  beforeEach(function () {
    localStorage.clear();
    const expiredDate = new Date(0).toUTCString();
    storage.setCookie(FIRST_PARTY_KEY, '', expiredDate, 'Lax');
    storage.setCookie(FIRST_PARTY_KEY + '_' + partner, '', expiredDate, 'Lax');
    sandbox = sinon.createSandbox();
    politeTriggerPixelStub = sandbox.stub(utils, 'politeTriggerPixel');
    getHighEntropyValuesStub = sandbox.stub(dep, 'getHighEntropyValues').resolves(null);
    logErrorStub = sinon.stub(utils, 'logError');
    clock = sinon.useFakeTimers({ now: Date.now() });
    globalThis.__iiqClock = clock;
  });

  afterEach(async function () {
    await waitForClientHints(); // wait all timers & promises from CH
    try { clock?.restore(); } catch (_) {}
    delete globalThis.__iiqClock;
    sandbox.restore();
    logErrorStub.restore?.();
    clearAllCookies();
    localStorage.clear();
  });

  it('should create global IIQ identity object', async () => {
    const globalName = `iiq_identity_${partner}`;
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId({ params: { partner } }).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    expect(window[globalName]).to.be.not.undefined;
    expect(window[globalName].partnerData).to.be.not.undefined;
    expect(window[globalName].firstPartyData).to.be.not.undefined;
  });

  it('should not create a global IIQ identity object in case it was already created', () => {
    intentIqIdSubmodule.getId({ params: { partner } });
    const secondTimeCalling = initializeGlobalIIQ(partner);
    expect(secondTimeCalling).to.be.false;
  });

  it('should log an error if no configParams were passed when getId', function () {
    const submodule = intentIqIdSubmodule.getId({ params: {} });
    expect(logErrorStub.calledOnce).to.be.true;
    expect(submodule).to.be.undefined;
  });

  it('should log an error if partner configParam was not passed when getId', function () {
    const submodule = intentIqIdSubmodule.getId({ params: {} });
    expect(logErrorStub.calledOnce).to.be.true;
    expect(submodule).to.be.undefined;
  });

  it('should log an error if partner configParam was not a numeric value', function () {
    const submodule = intentIqIdSubmodule.getId({ params: { partner: '10' } });
    expect(logErrorStub.calledOnce).to.be.true;
    expect(submodule).to.be.undefined;
  });

  it('should use setConfig in setGamReporting', function () {
    const setConfigSpy = sinon.spy();
    const pubadsSetTargetingSpy = sinon.spy();
    const mockGAM = {
      cmd: [],
      getConfig: sinon.stub(),
      setConfig: setConfigSpy,
      pubads: () => ({
        setTargeting: pubadsSetTargetingSpy
      })
    };

    setGamReporting(mockGAM, 'intent_iq_group', 'A');
    mockGAM.cmd.forEach((fn) => fn());

    expect(setConfigSpy.calledOnce).to.equal(true);
    expect(setConfigSpy.firstCall.args[0]).to.deep.equal({
      targeting: {
        intent_iq_group: 'A'
      }
    });
    expect(pubadsSetTargetingSpy.called).to.equal(false);
  });

  it('should not save data in cookie if relevant type not set', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&iiqidtype=2&iiqpcid=');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({ pid: 'test_pid', data: 'test_personid', ls: true })
    );
    expect(callBackSpy.calledOnce).to.be.true;
    expect(storage.getCookie('_iiq_fdata_' + partner)).to.equal(null);
  });

  it('should save data in cookie if storage type is "cookie"', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId({ ...allConfigParams, enabledStorageTypes: ['cookie'] }).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&pai=11&iiqidtype=2&iiqpcid=');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({ pid: 'test_pid', data: 'test_personid', ls: true })
    );

    expect(callBackSpy.calledOnce).to.be.true;
    const cookieValue = storage.getCookie('_iiq_fdata_' + partner);
    expect(cookieValue).to.not.equal(null);
    const decryptedData = JSON.parse(decryptData(JSON.parse(cookieValue).data));
    expect(decryptedData).to.deep.equal({ eids: ['test_personid'] });
  });

  it('should call the IntentIQ endpoint with only partner', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&iiqidtype=2&iiqpcid=');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({})
    );
    expect(callBackSpy.calledOnce).to.be.true;
  });

  it('should ignore INVALID_ID and invalid responses in decode', function () {
    expect(intentIqIdSubmodule.decode('INVALID_ID')).to.equal(undefined);
    expect(intentIqIdSubmodule.decode('')).to.equal(undefined);
    expect(intentIqIdSubmodule.decode(undefined)).to.equal(undefined);
  });

  it('should send AT=20 request and send source in it', async function () {
    const usedBrowser = 'chrome';
    intentIqIdSubmodule.getId({
      params: {
        partner: 10,
        browserBlackList: usedBrowser
      }
    });
    const currentBrowserLowerCase = detectBrowser();

    if (currentBrowserLowerCase === usedBrowser) {
      await waitForClientHints();
      const at20request = syncPixels()[0];
      expect(at20request.url).to.contain(`&source=${PREBID}`);
      expect(at20request.url).to.contain(`at=20`);
    }
  });

  it('should send at=39 request and send source in it', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.contain(`&source=${PREBID}`);
  });

  it('should send the page URL from refererInfo as vrref', async function () {
    const getRefererInfo = refererDetection.getRefererInfo;
    sandbox.stub(refererDetection, 'getRefererInfo').callsFake((params) => ({ ...getRefererInfo(params), frameLocation: 'https://publisher.example/page' }));
    intentIqIdSubmodule.getId(defaultConfigParams).callback(sinon.spy());
    await waitForClientHints();
    expect(new URL(server.requests[0].url).searchParams.get('vrref')).to.equal('https://publisher.example/page');
  });

  it('should send only the origin as vrref when transmitPageDetail is denied', async function () {
    config.setConfig({ pageDetail: { reduce: true } });
    try {
      intentIqIdSubmodule.getId(defaultConfigParams).callback(sinon.spy());
      await waitForClientHints();
      expect(new URL(server.requests[0].url).searchParams.get('vrref')).to.equal(`${window.location.origin}/`);
    } finally {
      config.setConfig({ pageDetail: { reduce: false } });
    }
  });

  it('should call the IntentIQ endpoint with only partner, pai', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(paiConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&pai=11&iiqidtype=2&iiqpcid=');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({})
    );
    expect(callBackSpy.calledOnce).to.be.true;
  });

  it('should call the IntentIQ endpoint with only partner, pcid', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(pcidConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1');
    expect(request.url).to.contain('&pcid=12');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({})
    );
    expect(callBackSpy.calledOnce).to.be.true;
  });

  it('should call the IntentIQ endpoint with partner, pcid, pai', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&pai=11&iiqidtype=2&iiqpcid=');
    expect(request.url).to.contain('&pcid=12');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({})
    );
    expect(callBackSpy.calledOnce).to.be.true;
  });

  it('should set GAM targeting to B initially and update to A after server response', async function () {
    const callBackSpy = sinon.spy();
    const mockGamObject = mockGAM();
    const expectedGamParameterName = `iiq_group_${partner}`;

    const setTargetingSpy = sinon.spy(mockGamObject, 'setConfig');

    // abPercentage 0: "B" provided percentage by user
    const cfg = { ...defaultConfigParams, params: { ...defaultConfigParams.params, abPercentage: 0, gamObjectReference: mockGamObject } };

    const submoduleCallback = intentIqIdSubmodule.getId(cfg).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    mockGamObject.cmd.forEach(cb => cb());
    mockGamObject.cmd = [];

    const groupBeforeResponse = getGamTargeting(mockGamObject, expectedGamParameterName);

    request.respond(200, responseHeader, JSON.stringify({ tc: 20 }));

    mockGamObject.cmd.forEach(cb => cb());
    mockGamObject.cmd = [];

    const groupAfterResponse = getGamTargeting(mockGamObject, expectedGamParameterName);

    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39');
    expect(groupBeforeResponse).to.deep.equal([WITHOUT_IIQ]);
    expect(groupAfterResponse).to.deep.equal([WITH_IIQ]);
    expect(getGamTargeting(mockGamObject, 'intent_iq_group')).to.deep.equal([WITH_IIQ]);
    expect(setTargetingSpy.callCount).to.equal(4);
  });

  it('should set GAM targeting to B when server tc=41', async () => {
    window.localStorage.clear();
    const mockGam = mockGAM();
    const cfg = { ...defaultConfigParams, params: { ...defaultConfigParams.params, gamObjectReference: mockGam, abPercentage: 100 } };

    const cb = intentIqIdSubmodule.getId(cfg).callback;
    cb(() => {});
    await waitForClientHints();

    const req = server.requests[0];
    mockGam.cmd.forEach(fn => fn());
    const before = getGamTargeting(mockGam, `iiq_group_${partner}`);

    req.respond(200, responseHeader, JSON.stringify({ tc: 41 }));
    mockGam.cmd.forEach(fn => fn());
    const after = getGamTargeting(mockGam, `iiq_group_${partner}`);

    expect(before).to.deep.equal([WITH_IIQ]);
    expect(after).to.deep.equal([WITHOUT_IIQ]);
  });

  it('should read tc from LS and set relevant GAM group', async () => {
    window.localStorage.clear();
    const storageKey = `${FIRST_PARTY_KEY}_${defaultConfigParams.params.partner}`;
    localStorage.setItem(storageKey, JSON.stringify({ terminationCause: 41 }));

    const mockGam = mockGAM();
    const cfg = { ...defaultConfigParams, params: { ...defaultConfigParams.params, gamObjectReference: mockGam, abPercentage: 100 } };

    const cb = intentIqIdSubmodule.getId(cfg).callback;
    cb(() => {});
    await waitForClientHints();

    mockGam.cmd.forEach(fn => fn());
    const group = getGamTargeting(mockGam, `iiq_group_${partner}`);

    expect(group).to.deep.equal([WITHOUT_IIQ]);
  });

  it('should use the provided gamParameterName from configParams', function () {
    const callBackSpy = sinon.spy();
    const mockGamObject = mockGAM();
    const customParamName = 'custom_gam_param';

    const cfg = { ...defaultConfigParams, params: { ...defaultConfigParams.params, gamObjectReference: mockGamObject, gamParameterName: customParamName } };

    const submoduleCallback = intentIqIdSubmodule.getId(cfg).callback;
    submoduleCallback(callBackSpy);
    mockGamObject.cmd.forEach(cb => cb());
    const targetingKeys = getGamTargetingKeys(mockGamObject);

    expect(targetingKeys).to.include(customParamName);
    expect(targetingKeys).to.not.include('intent_iq_group');
    expect(targetingKeys).to.not.include(`iiq_group_${partner}`);
  });

  it('should NOT call GAM setTargeting when current browser is in browserBlackList', function () {
    const usedBrowser = 'chrome';
    const gam = mockGAM();
    const setConfigSpy = sinon.spy(gam, 'setConfig');

    localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({
      pcid: 'pcid-1',
      pcidDate: Date.now(),
      isOptedOut: false,
      date: Date.now(),
      sCal: Date.now()
    }));

    const cfg = {
      params: {
        partner,
        gamObjectReference: gam,
        gamParameterName: 'custom_gam_param',
        browserBlackList: usedBrowser
      }
    };

    intentIqIdSubmodule.getId(cfg);
    gam.cmd.forEach(fn => fn());
    const currentBrowserLowerCase = detectBrowser();
    if (currentBrowserLowerCase === usedBrowser) {
      sinon.assert.notCalled(setConfigSpy);
      expect(getGamTargetingKeys(gam)).to.not.include('custom_gam_param');
    }
  });

  it('should not throw Uncaught TypeError when IntentIQ endpoint returns empty response', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&iiqidtype=2&iiqpcid=');
    request.respond(
      204,
      responseHeader,
    );

    expect(callBackSpy.calledOnce).to.be.true;
  });

  it('should log an error and continue to callback if ajax request errors', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&iiqidtype=2&iiqpcid=');
    request.respond(
      503,
      responseHeader,
      'Unavailable'
    );
    expect(callBackSpy.calledOnce).to.be.true;
  });

  it('save result if ls=true', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&pai=11&iiqidtype=2&iiqpcid=');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({ pid: 'test_pid', data: 'test_personid', ls: true })
    );
    expect(callBackSpy.calledOnce).to.be.true;
    expect(callBackSpy.args[0][0]).to.deep.equal(['test_personid']);
  });

  it('dont save result if ls=false', async function () {
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&pai=11&iiqidtype=2&iiqpcid=');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({ pid: 'test_pid', data: 'test_personid', ls: false })
    );
    expect(callBackSpy.calledOnce).to.be.true;
    expect(callBackSpy.args[0][0]).to.deep.equal([]);
  });

  it('send addition parameters if were found in localstorage', async function () {
    localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify(testLSValue));
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&pai=11&iiqidtype=2&iiqpcid=');
    expect(request.url).to.contain('cttl=' + testLSValue.cttl);
    expect(request.url).to.contain('rrtt=' + testLSValue.rrtt);
    request.respond(
      200,
      responseHeader,
      JSON.stringify(testResponseWithValues)
    );
    expect(callBackSpy.calledOnce).to.be.true;
    expect(callBackSpy.args[0][0]).to.deep.equal([testResponseWithValues.data]);
  });

  describe('callback value when the VR answer has no eids', function () {
    const cachedEids = [{ source: 'intentiq.com', uids: [{ id: 'cached-iiq-id', atype: 1 }] }];
    const toEids = (value) => createEidsArray(
      { intentIqId: value },
      new Map([['intentIqId', intentIqIdSubmodule.eids.intentIqId]])
    );

    // cache is due for refresh: VR is called while the cached eids are served
    const setDueCache = () => {
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify({
        date: Date.now() - 10000,
        cttl: 1000,
        data: encryptData(JSON.stringify({ eids: cachedEids }))
      }));
    };

    async function callWithCache() {
      setDueCache();
      const result = intentIqIdSubmodule.getId(defaultConfigParams);
      expect(result.id).to.deep.equal(cachedEids);
      const callBackSpy = sinon.spy();
      result.callback(callBackSpy);
      await waitForClientHints();
      expect(server.requests.length).to.equal(1);
      return callBackSpy;
    }

    function expectCachedEidsKept(callBackSpy) {
      expect(callBackSpy.calledOnce).to.be.true;
      const value = callBackSpy.args[0][0];
      expect(value).to.deep.equal(cachedEids);
      expect(toEids(value).map(eid => eid.source)).to.include('intentiq.com');
    }

    it('passes the cached eids array on a network error', async function () {
      const callBackSpy = await callWithCache();
      server.requests[0].error();
      expectCachedEidsKept(callBackSpy);
    });

    it('passes the cached eids array on an HTTP error', async function () {
      const callBackSpy = await callWithCache();
      server.requests[0].respond(500, responseHeader, '<html>error</html>');
      expectCachedEidsKept(callBackSpy);
    });

    it('passes the cached eids array on a non-JSON answer', async function () {
      const callBackSpy = await callWithCache();
      server.requests[0].respond(200, responseHeader, 'not json');
      expectCachedEidsKept(callBackSpy);
    });

    it('passes the cached eids array on a JSON answer without data.eids', async function () {
      const callBackSpy = await callWithCache();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ tc: 20 }));
      expectCachedEidsKept(callBackSpy);
    });

    it('passes undefined on a network error when nothing is cached', async function () {
      const callBackSpy = sinon.spy();
      intentIqIdSubmodule.getId(defaultConfigParams).callback(callBackSpy);
      await waitForClientHints();
      server.requests[0].error();
      expect(callBackSpy.calledOnce).to.be.true;
      expect(callBackSpy.args[0][0]).to.be.undefined;
    });

    it('passes an empty array, not the cache, when the answer is ls=false', async function () {
      const callBackSpy = await callWithCache();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: false, tc: 20 }));
      expect(callBackSpy.args[0][0]).to.deep.equal([]);
    });

    it('passes an empty array, not the cache, when the user opted out', async function () {
      const callBackSpy = await callWithCache();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ isOptedOut: true, tc: 41 }));
      expect(callBackSpy.args[0][0]).to.deep.equal([]);
    });

    describe('when getId runs again before an opt-out is answered', function () {
      async function twoOverlappingCalls() {
        setDueCache();
        const first = intentIqIdSubmodule.getId(defaultConfigParams);
        const second = intentIqIdSubmodule.getId(defaultConfigParams);
        expect(second.id).to.deep.equal(cachedEids);
        const firstSpy = sinon.spy();
        const secondSpy = sinon.spy();
        first.callback(firstSpy);
        second.callback(secondSpy);
        await waitForClientHints();
        expect(server.requests.length).to.equal(2);
        return { firstSpy, secondSpy };
      }

      it('serves an empty array on the next getId when the opt-out arrives after the other call finished', async function () {
        const { secondSpy } = await twoOverlappingCalls();
        server.requests[1].respond(200, responseHeader, JSON.stringify({ ls: true, tc: 20, data: { eids: ['new-iiq-id'] } }));
        expect(secondSpy.args[0][0]).to.deep.equal(['new-iiq-id']);
        server.requests[0].respond(200, responseHeader, JSON.stringify({ isOptedOut: true, tc: 5 }));
        expect(server.requests.length).to.equal(2);
        expect(intentIqIdSubmodule.getId(defaultConfigParams).id).to.deep.equal([]);
      });

      [
        ['a network error', (req) => req.error()],
        ['an answer without eids', (req) => req.respond(200, responseHeader, JSON.stringify({ tc: 20 }))]
      ].forEach(([what, answer]) => {
        it(`passes an empty array, not the cache, on ${what} after the other call opted out`, async function () {
          const { secondSpy } = await twoOverlappingCalls();
          server.requests[0].respond(200, responseHeader, JSON.stringify({ isOptedOut: true, tc: 5 }));
          answer(server.requests[1]);
          expect(secondSpy.calledOnce).to.be.true;
          expect(secondSpy.args[0][0]).to.deep.equal([]);
        });

        it(`keeps the stored opt-out and drops the cache on ${what} after the other call opted out`, async function () {
          await twoOverlappingCalls();
          server.requests[0].respond(200, responseHeader, JSON.stringify({ isOptedOut: true, tc: 5 }));
          answer(server.requests[1]);
          const storedFpd = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY));
          expect(storedFpd.isOptedOut).to.be.true;
          expect(storedFpd).to.not.have.property('pcid');
          expect(JSON.parse(localStorage.getItem(FIRST_PARTY_KEY + '_' + partner))).to.not.have.property('data');
          expect(intentIqIdSubmodule.getId(defaultConfigParams).id).to.deep.equal([]);
        });
      });

      it('passes an empty array, not new eids, when the other call opted out first', async function () {
        const { secondSpy } = await twoOverlappingCalls();
        server.requests[0].respond(200, responseHeader, JSON.stringify({ isOptedOut: true, tc: 5 }));
        server.requests[1].respond(200, responseHeader, JSON.stringify({ ls: true, tc: 20, data: { eids: ['new-iiq-id'] } }));
        expect(secondSpy.args[0][0]).to.deep.equal([]);
        expect(JSON.parse(localStorage.getItem(FIRST_PARTY_KEY)).isOptedOut).to.be.true;
      });

      it('keeps the other call\'s newer data and updates only the counters on a network error', async function () {
        await twoOverlappingCalls();
        server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: true, tc: 20, data: { eids: ['new-iiq-id'] } }));
        server.requests[1].error();
        const stored = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY + '_' + partner));
        expect(stored.terminationCause).to.equal(20);
        expect(JSON.parse(decryptData(stored.data))).to.deep.equal({ eids: ['new-iiq-id'] });
        expect(stored.failCount).to.equal(1);
        expect(intentIqIdSubmodule.getId(defaultConfigParams).id).to.deep.equal(['new-iiq-id']);
      });

      it('keeps the other call\'s newer state in the identity global on a non-JSON answer', async function () {
        await twoOverlappingCalls();
        server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: true, tc: 20, pid: 'new-pid', data: { eids: ['new-iiq-id'] } }));
        server.requests[1].respond(200, responseHeader, 'not json');
        const globalObj = window[`iiq_identity_${partner}`];
        expect(globalObj.partnerData.terminationCause).to.equal(20);
        expect(globalObj.firstPartyData.pid).to.equal('new-pid');
      });

      it('keeps the other call\'s newer state in the identity global when the callback timeout fires', async function () {
        setDueCache();
        intentIqIdSubmodule.getId(defaultConfigParams).callback(sinon.spy());
        intentIqIdSubmodule.getId(defaultConfigParams).callback(sinon.spy());
        await clock.tickAsync(50);
        expect(server.requests.length).to.equal(2);
        server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: true, tc: 20, pid: 'new-pid', data: { eids: ['new-iiq-id'] } }));
        await clock.tickAsync(1000);
        const globalObj = window[`iiq_identity_${partner}`];
        expect(globalObj.partnerData.terminationCause).to.equal(20);
        expect(globalObj.firstPartyData.pid).to.equal('new-pid');
      });

      it('keeps the other call\'s newer pid and eids when a later answer leaves them out', async function () {
        const { secondSpy } = await twoOverlappingCalls();
        server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: true, tc: 20, pid: 'new-pid', data: { eids: ['new-iiq-id'] } }));
        server.requests[1].respond(200, responseHeader, JSON.stringify({ tc: 21 }));
        expect(secondSpy.args[0][0]).to.deep.equal(['new-iiq-id']);
        expect(JSON.parse(localStorage.getItem(FIRST_PARTY_KEY)).pid).to.equal('new-pid');
        const stored = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY + '_' + partner));
        expect(stored.terminationCause).to.equal(21);
        expect(JSON.parse(decryptData(stored.data))).to.deep.equal({ eids: ['new-iiq-id'] });
        expect(window[`iiq_identity_${partner}`].firstPartyData.pid).to.equal('new-pid');
        expect(intentIqIdSubmodule.getId(defaultConfigParams).id).to.deep.equal(['new-iiq-id']);
      });

      it('keeps the other call\'s newer data when resetting the counters at the start of its request', async function () {
        setDueCache();
        const first = intentIqIdSubmodule.getId(defaultConfigParams);
        const second = intentIqIdSubmodule.getId(defaultConfigParams);
        first.callback(sinon.spy());
        await waitForClientHints();
        server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: true, tc: 20, data: { eids: ['new-iiq-id'] } }));
        second.callback(sinon.spy());
        const stored = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY + '_' + partner));
        expect(stored.terminationCause).to.equal(20);
        expect(JSON.parse(decryptData(stored.data))).to.deep.equal({ eids: ['new-iiq-id'] });
        expect(stored.callCount).to.equal(0);
      });

      it('does not store fresh client hints after the other call opted out', async function () {
        let resolveCH;
        getHighEntropyValuesStub.returns(new Promise(resolve => { resolveCH = resolve; }));
        localStorage.setItem(CLIENT_HINTS_KEY, 'cached-hints');
        setDueCache();
        const first = intentIqIdSubmodule.getId(defaultConfigParams);
        const second = intentIqIdSubmodule.getId(defaultConfigParams);
        first.callback(sinon.spy());
        second.callback(sinon.spy());
        expect(server.requests.length).to.equal(2);
        server.requests[0].respond(200, responseHeader, JSON.stringify({ isOptedOut: true, tc: 5 }));
        expect(localStorage.getItem(CLIENT_HINTS_KEY)).to.equal(null);
        resolveCH(testClientHints);
        await waitForClientHints();
        expect(localStorage.getItem(CLIENT_HINTS_KEY)).to.equal(null);
      });

      it('keeps an explicit isOptedOut=false answer over the other call\'s opt-out', async function () {
        const { secondSpy } = await twoOverlappingCalls();
        server.requests[0].respond(200, responseHeader, JSON.stringify({ isOptedOut: true, tc: 5 }));
        server.requests[1].respond(200, responseHeader, JSON.stringify({ isOptedOut: false, ls: true, tc: 20, data: { eids: ['new-iiq-id'] } }));
        expect(secondSpy.args[0][0]).to.deep.equal(['new-iiq-id']);
        expect(JSON.parse(localStorage.getItem(FIRST_PARTY_KEY)).isOptedOut).to.be.false;
      });
    });
  });

  describe('partner callback', function () {
    it('reports an invalid partner through the callback instead of throwing', function () {
      const partnerCallback = sinon.spy();
      let result;
      expect(() => {
        result = intentIqIdSubmodule.getId({ params: { callback: partnerCallback } });
      }).to.not.throw();
      expect(result).to.be.undefined;
      expect(logErrorStub.calledOnce).to.be.true;
      expect(partnerCallback.calledOnce).to.be.true;
    });

    it('fires the callback once for a blacklisted browser, even after the timeout', function () {
      const partnerCallback = sinon.spy();
      intentIqIdSubmodule.getId({
        params: { partner, browserBlackList: detectBrowser(), callback: partnerCallback, timeoutInMillis: 100 }
      });
      clock.tick(200);
      expect(partnerCallback.calledOnce).to.be.true;
      expect(partnerCallback.args[0][0]).to.equal('');
    });

    it('fires the callback once for a blacklisted browser when the user is opted out', function () {
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({
        pcid: 'test-pcid-blacklist', pcidDate: Date.now(), isOptedOut: true, sCal: Date.now()
      }));
      const partnerCallback = sinon.spy();
      intentIqIdSubmodule.getId({
        params: { partner, browserBlackList: detectBrowser(), callback: partnerCallback, timeoutInMillis: 100 }
      });
      clock.tick(200);
      expect(partnerCallback.calledOnce).to.be.true;
      expect(partnerCallback.args[0][0]).to.equal('');
    });

    it('fires the callback once with an empty result for a blacklisted browser with cached IDs', function () {
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify(testLSValueWithData));
      const partnerCallback = sinon.spy();
      intentIqIdSubmodule.getId({
        params: { partner, browserBlackList: detectBrowser(), callback: partnerCallback, timeoutInMillis: 100 }
      });
      clock.tick(200);
      expect(partnerCallback.calledOnce).to.be.true;
      expect(partnerCallback.args[0][0]).to.equal('');
    });
  });

  describe('overlapping lookups for different partners', function () {
    const partnerKey = (p) => `${FIRST_PARTY_KEY}_${p}`;

    afterEach(function () {
      [101, 202].forEach(p => { delete window[`iiq_identity_${p}`]; });
    });

    async function overlappingLookups() {
      const first = intentIqIdSubmodule.getId({ params: { partner: 101 } });
      const second = intentIqIdSubmodule.getId({ params: { partner: 202 } });
      first.callback(() => {});
      second.callback(() => {});
      await waitForClientHints();
      expect(server.requests.length).to.equal(2);
      expect(server.requests[0].url).to.contain('dpi=101');
      expect(server.requests[1].url).to.contain('dpi=202');
    }

    it('stores each response under the partner that requested it', async function () {
      await overlappingLookups();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: true, data: 'eid-for-101', ct: 2 }));

      const stored101 = JSON.parse(localStorage.getItem(partnerKey(101)));
      const stored202 = JSON.parse(localStorage.getItem(partnerKey(202)));
      expect(JSON.parse(decryptData(stored101.data))).to.deep.equal({ eids: ['eid-for-101'] });
      expect(stored101.clientType).to.equal(2);
      expect(stored202.data).to.be.undefined;
      expect(stored202.clientType).to.be.undefined;
    });

    it('writes each partner to its own identity global', async function () {
      await overlappingLookups();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: true, data: 'eid-for-101', ct: 2 }));
      server.requests[1].respond(200, responseHeader, JSON.stringify({ ls: true, data: 'eid-for-202', ct: 3 }));

      expect(window.iiq_identity_101.partnerData.clientType).to.equal(2);
      expect(window.iiq_identity_202.partnerData.clientType).to.equal(3);
      expect(window.iiq_identity_202.wsrvcll).to.be.true;
    });

    it('does not carry one partner\'s counters into another partner\'s request', async function () {
      localStorage.setItem(partnerKey(101), JSON.stringify({
        date: Date.now(), cttl: 3600000, callCount: 7, failCount: 3, noDataCounter: 2
      }));
      await overlappingLookups();

      expect(server.requests[0].url).to.contain('&jaesc=7&jafc=3&jaensc=2');
      expect(server.requests[1].url).to.contain('&jaesc=0&jafc=0&jaensc=0');
    });

    it('builds the sync pixel from the AB group it is given', function () {
      const url = createPixelUrl({}, undefined, { partner: 101 }, {}, {}, WITH_IIQ);
      expect(url).to.contain('&testGroup=' + encodeURIComponent(WITH_IIQ));
      expect(url).to.contain('&isInTestGroup=true');
      expect(createPixelUrl({}, undefined, { partner: 101 }, {}, {})).to.contain('&isInTestGroup=false');
    });
  });

  describe('wsrvcll (was server called) flag', function () {
    const globalName = `iiq_identity_${partner}`;

    beforeEach(function () {
      // every test starts as a new page: no global object yet
      delete window[globalName];
    });

    it('should set wsrvcll to true in global partnerData when VR request is sent', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      expect(server.requests.length).to.equal(1);
      expect(server.requests[0].url).to.contain('at=39');
      expect(window[globalName].wsrvcll).to.be.true;
      expect(window[globalName].partnerData).to.not.have.property('wsrvcll');
      expect(JSON.parse(localStorage.getItem('_iiq_fdata_' + partner))).to.not.have.property('wsrvcll');
    });

    it('should keep wsrvcll true when getId is called again on the same page without a new VR request', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      server.requests[0].respond(
        200,
        responseHeader,
        JSON.stringify({ ...testResponseWithValues, cttl: 9999999 })
      );
      expect(window[globalName].wsrvcll, 'wsrvcll after first VR request').to.be.true;

      // Second getId on the same page (e.g. pbjs.refreshUserIds()): cttl is still valid, so no VR request
      const secondResult = intentIqIdSubmodule.getId(defaultConfigParams);
      await waitForClientHints();
      expect(secondResult.callback).to.be.undefined;
      expect(server.requests.length).to.equal(1);
      expect(window[globalName].wsrvcll, 'wsrvcll after second getId').to.be.true;
    });

    it('should not take wsrvcll from LS on a new page without VR request, and should drop it from partnerData', function () {
      const now = Date.now();
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'test_pcid', pcidDate: now, sCal: now }));
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify({ ...testLSValueWithData, wsrvcll: true }));
      const returnedValue = intentIqIdSubmodule.getId(defaultConfigParams);
      expect(returnedValue.callback).to.be.undefined;
      expect(server.requests.length).to.equal(0);
      expect(window[globalName]).to.not.have.property('wsrvcll');
      expect(window[globalName].partnerData).to.not.have.property('wsrvcll');
    });
  });

  describe('rrtt (request round-trip time) in global object', function () {
    const globalName = `iiq_identity_${partner}`;

    beforeEach(function () {
      // every test starts as a new page: no global object yet
      delete window[globalName];
    });

    afterEach(async function () {
      await waitForClientHints(); // flush pending getId timers before they write to the global object
      delete window[globalName];
    });

    it('should set rrtt on the global object after a successful VR response', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      clock.tick(40);
      server.requests[0].respond(200, responseHeader, JSON.stringify(testResponseWithValues));

      const partnerDataFromLS = JSON.parse(localStorage.getItem('_iiq_fdata_' + partner));
      expect(window[globalName].rrtt).to.be.a('number').and.to.be.at.least(40);
      expect(window[globalName].rrtt).to.equal(partnerDataFromLS.rrtt);
    });

    it('should not take rrtt from LS into the global object on a page without VR request', function () {
      const now = Date.now();
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'test_pcid', pcidDate: now, sCal: now }));
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify(testLSValueWithData));
      const returnedValue = intentIqIdSubmodule.getId(defaultConfigParams);

      expect(returnedValue.callback).to.be.undefined;
      expect(server.requests.length).to.equal(0);
      expect(window[globalName]).to.not.have.property('rrtt');
    });

    it('rrtt = elapsed on VR network error', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy()); // VR start time is taken here
      await clock.tickAsync(20); // client hints wait (chTimeout is 10ms)
      expect(server.requests.length).to.equal(1);
      clock.tick(70);
      server.requests[0].respond(500, responseHeader, '');

      expect(window[globalName].rrtt).to.equal(20 + 70);
      expect(window[globalName].wsrvcll).to.be.true;
    });

    it('rrtt = -1 on VR timeout', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      clock.tick(70);
      // what fetch rejects with when the ajax timeout aborts the request
      server.requests[0].error(new DOMException('signal is aborted without reason', 'AbortError'));

      expect(window[globalName].rrtt).to.equal(-1);
      expect(window[globalName].wsrvcll).to.be.true;
    });

    it('should keep sending rrtt from LS in the next VR request', async function () {
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify(testLSValue));
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();

      expect(server.requests[0].url).to.contain('rrtt=' + testLSValue.rrtt);
      expect(window[globalName]).to.not.have.property('rrtt');
    });
  });

  describe('eidt (eids read time) in global object', function () {
    const globalName = `iiq_identity_${partner}`;
    const vrResponseWithEids = { ...testResponseWithValues, data: { eids: ['vr_eid'] } };

    beforeEach(function () {
      // every test starts as a new page: no global object yet
      delete window[globalName];
    });

    afterEach(async function () {
      await waitForClientHints(); // flush pending getId timers before they write to the global object
      delete window[globalName];
    });

    it('eidt set on LS read', function () {
      const now = Date.now();
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'test_pcid', pcidDate: now, sCal: now }));
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify(testLSValueWithData));
      intentIqIdSubmodule.getId(defaultConfigParams);

      expect(window[globalName].eidt).to.equal(now);
    });

    it('eidt set on VR response when no LS eids', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      expect(window[globalName]).to.not.have.property('eidt');

      clock.tick(50);
      server.requests[0].respond(200, responseHeader, JSON.stringify(vrResponseWithEids));

      expect(window[globalName].eidt).to.equal(Date.now());
    });

    it('eidt not set on VR response without eids', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ...testResponseWithValues, data: { eids: [] } }));

      expect(window[globalName]).to.not.have.property('eidt');
    });

    it('eidt not redefined on refreshUserIds reading eids from LS', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ...vrResponseWithEids, cttl: 9999999 }));
      const firstEidt = window[globalName].eidt;
      expect(firstEidt).to.be.a('number');

      clock.tick(1000);
      const secondResult = intentIqIdSubmodule.getId(defaultConfigParams);
      expect(secondResult.callback).to.be.undefined;
      expect(secondResult.id).to.deep.equal(vrResponseWithEids.data.eids);
      expect(window[globalName].eidt).to.equal(firstEidt);
    });

    it('eidt not redefined on second VR response', async function () {
      const firstCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      firstCallback(sinon.spy());
      await waitForClientHints();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ...vrResponseWithEids, cttl: 1 }));
      const firstEidt = window[globalName].eidt;
      expect(firstEidt).to.be.a('number');

      clock.tick(1000);
      const secondCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      secondCallback(sinon.spy());
      await waitForClientHints();
      expect(server.requests.length).to.equal(2);
      server.requests[1].respond(200, responseHeader, JSON.stringify(vrResponseWithEids));

      expect(window[globalName].eidt).to.equal(firstEidt);
    });
  });

  describe('eidl (eids length) in global object', function () {
    const globalName = `iiq_identity_${partner}`;

    beforeEach(function () {
      // every test starts as a new page: no global object yet
      delete window[globalName];
    });

    afterEach(async function () {
      await waitForClientHints(); // flush pending getId timers before they write to the global object
      delete window[globalName];
    });

    it('eidl stored on window global, not in LS', async function () {
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ...testResponseWithValues, data: { eids: ['a', 'b'] } }));

      const partnerDataFromLS = JSON.parse(localStorage.getItem('_iiq_fdata_' + partner));
      expect(window[globalName].eidl).to.equal(2);
      expect(partnerDataFromLS).to.not.have.property('eidl');
    });

    const lsEids = [{ source: 'a.com', uids: [{ id: '1' }] }, { source: 'b.com', uids: [{ id: '2' }] }, { source: 'c.com', uids: [{ id: '3' }] }];
    const setLsOnlyPage = (extraPartnerData = {}) => {
      const now = Date.now();
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'test_pcid', pcidDate: now, sCal: now }));
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify({
        ...testLSValueWithData,
        data: encryptData(JSON.stringify({ eids: lsEids })),
        ...extraPartnerData
      }));
    };

    it('eidl set on LS-only page', function () {
      setLsOnlyPage();
      const returnedValue = intentIqIdSubmodule.getId(defaultConfigParams);

      expect(returnedValue.callback).to.be.undefined;
      expect(server.requests.length).to.equal(0);
      expect(window[globalName].eidl).to.equal(lsEids.length);
    });

    it('stale eidl in LS is ignored, eidl is computed from the current eids', function () {
      setLsOnlyPage({ eidl: 7 });
      const returnedValue = intentIqIdSubmodule.getId(defaultConfigParams);

      expect(returnedValue.callback).to.be.undefined;
      expect(window[globalName].eidl).to.equal(lsEids.length);
    });

    it('stale eidl is dropped from LS when VR data is stored, other fields are kept', async function () {
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify({ ...testLSValue, eidl: 7, agentField: 'keep' }));
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ...testResponseWithValues, data: { eids: [] } }));

      const partnerDataFromLS = JSON.parse(localStorage.getItem('_iiq_fdata_' + partner));
      expect(partnerDataFromLS).to.not.have.property('eidl');
      expect(partnerDataFromLS.agentField).to.equal('keep');
      expect(window[globalName].eidl).to.equal(-1);
    });

    it('stale eidl is removed from LS on LS-only page', function () {
      setLsOnlyPage({ eidl: 7, agentField: 'keep' });
      const returnedValue = intentIqIdSubmodule.getId(defaultConfigParams);

      expect(returnedValue.callback).to.be.undefined;
      const partnerDataFromLS = JSON.parse(localStorage.getItem('_iiq_fdata_' + partner));
      expect(partnerDataFromLS).to.not.have.property('eidl');
      expect(partnerDataFromLS.agentField).to.equal('keep');
    });

    // LS has eids, but there is no sCal in FPD, so VR is called on this page
    const setVrPageWithLsEids = () => {
      const now = Date.now();
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'test_pcid', pcidDate: now }));
      localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify({
        ...testLSValueWithData,
        data: encryptData(JSON.stringify({ eids: lsEids }))
      }));
    };

    it('eidl is set on global from LS eids when VR is called (before response)', async function () {
      setVrPageWithLsEids();
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();

      expect(server.requests.length).to.equal(1);
      expect(window[globalName].eidl).to.equal(lsEids.length);
    });

    it('eidl/eidt on VR isOptedOut response', async function () {
      setVrPageWithLsEids();
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      const eidtFromLsRead = window[globalName].eidt;
      expect(eidtFromLsRead).to.be.a('number');

      clock.tick(100);
      server.requests[0].respond(200, responseHeader, JSON.stringify({ isOptedOut: true, tc: 41 }));

      // same as the Agent: opt-out drops the eids, but "had eids in LS" and the eids read time stay
      expect(window[globalName].eidl).to.equal(lsEids.length);
      expect(window[globalName].eidt).to.equal(eidtFromLsRead);
    });
  });

  it('return data stored in local storage ', function () {
    localStorage.setItem('_iiq_fdata_' + partner, JSON.stringify(testLSValueWithData));
    const returnedValue = intentIqIdSubmodule.getId(allConfigParams);
    expect(returnedValue.id).to.deep.equal(JSON.parse(decryptData(testLSValueWithData.data)).eids);
  });

  it('should handle browser blacklisting', function () {
    const configParamsWithBlacklist = {
      params: { partner: partner, browserBlackList: 'chrome' }
    };
    sinon.stub(navigator, 'userAgent').value('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36');
    const submoduleCallback = intentIqIdSubmodule.getId(configParamsWithBlacklist);
    expect(logErrorStub.calledOnce).to.be.true;
    expect(submoduleCallback).to.be.undefined;
  });

  it('should handle invalid JSON in readData', async function () {
    localStorage.setItem('_iiq_fdata_' + partner, 'invalid_json');
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    expect(request.url).to.contain('https://api.intentiq.com/profiles_engine/ProfilesEngineServlet?at=39&mi=10&dpi=10&pt=17&dpn=1&iiqidtype=2&iiqpcid=');
    request.respond(
      200,
      responseHeader,
      JSON.stringify({})
    );

    expect(callBackSpy.calledOnce).to.be.true;
    expect(logErrorStub.called).to.be.true;
  });

  it('should send AT=20 request and send spd in it', async function () {
    const spdValue = { foo: 'bar', value: 42 };
    const encodedSpd = encodeURIComponent(JSON.stringify(spdValue));
    localStorage.setItem(FIRST_PARTY_KEY + '_' + partner, JSON.stringify({ pcid: '123', spd: spdValue }));

    intentIqIdSubmodule.getId({
      params: {
        partner: 10,
        browserBlackList: 'chrome'
      }
    });

    await waitForClientHints();

    const at20request = syncPixels()[0];
    expect(at20request.url).to.contain(`&spd=${encodedSpd}`);
    expect(at20request.url).to.contain(`at=20`);
  });

  it('should send AT=20 request and send spd string in it ', async function () {
    const spdValue = 'server provided data';
    const encodedSpd = encodeURIComponent(spdValue);
    localStorage.setItem(FIRST_PARTY_KEY + '_' + partner, JSON.stringify({ pcid: '123', spd: spdValue }));

    intentIqIdSubmodule.getId({
      params: {
        partner: 10,
        browserBlackList: 'chrome'
      }
    });

    await waitForClientHints();

    const at20request = syncPixels()[0];
    expect(at20request.url).to.contain(`&spd=${encodedSpd}`);
    expect(at20request.url).to.contain(`at=20`);
  });

  it('should send spd from firstPartyData in localStorage in at=39 request', async function () {
    const spdValue = { foo: 'bar', value: 42 };
    const encodedSpd = encodeURIComponent(JSON.stringify(spdValue));

    localStorage.setItem(FIRST_PARTY_KEY + '_' + partner, JSON.stringify({ pcid: '123', spd: spdValue }));

    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;

    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.contain(`&spd=${encodedSpd}`);
    expect(request.url).to.contain(`at=39`);
  });

  it('should send spd string from firstPartyData in localStorage in at=39 request', async function () {
    const spdValue = 'spd string';
    const encodedSpd = encodeURIComponent(spdValue);
    localStorage.setItem(FIRST_PARTY_KEY + '_' + partner, JSON.stringify({ pcid: '123', spd: spdValue }));

    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.contain(`&spd=${encodedSpd}`);
    expect(request.url).to.contain(`at=39`);
  });

  it('should save spd to firstPartyData in localStorage if present in response', async function () {
    const spdValue = { foo: 'bar', value: 42 };
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    request.respond(
      200,
      responseHeader,
      JSON.stringify({ pid: 'test_pid', data: 'test_personid', ls: true, spd: spdValue })
    );

    const storedLs = readData(FIRST_PARTY_KEY + '_' + partner, ['html5', 'cookie']);
    const parsedLs = JSON.parse(storedLs);

    expect(storedLs).to.not.be.null;
    expect(callBackSpy.calledOnce).to.be.true;
    expect(parsedLs).to.have.property('spd');
    expect(parsedLs.spd).to.deep.equal(spdValue);
  });

  describe('detectBrowserFromUserAgent', function () {
    it('should detect Chrome browser', function () {
      const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36';
      const result = detectBrowserFromUserAgent(userAgent);
      expect(result).to.equal('chrome');
    });

    it('should detect Safari browser', function () {
      const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0.3 Safari/605.1.15';
      const result = detectBrowserFromUserAgent(userAgent);
      expect(result).to.equal('safari');
    });

    it('should detect Firefox browser', function () {
      const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:89.0) Gecko/20100101 Firefox/89.0';
      const result = detectBrowserFromUserAgent(userAgent);
      expect(result).to.equal('firefox');
    });
  });

  describe('detectBrowserFromUserAgentData', function () {
    it('should detect Microsoft Edge browser', function () {
      const userAgentData = {
        brands: [
          { brand: 'Microsoft Edge', version: '91' },
          { brand: 'Chromium', version: '91' }
        ]
      };
      const result = detectBrowserFromUserAgentData(userAgentData);
      expect(result).to.equal('edge');
    });

    it('should detect Chrome browser', function () {
      const userAgentData = {
        brands: [
          { brand: 'Google Chrome', version: '91' },
          { brand: 'Chromium', version: '91' }
        ]
      };
      const result = detectBrowserFromUserAgentData(userAgentData);
      expect(result).to.equal('chrome');
    });

    it('should return unknown for unrecognized user agent data', function () {
      const userAgentData = {
        brands: [
          { brand: 'Unknown Browser', version: '1.0' }
        ]
      };
      const result = detectBrowserFromUserAgentData(userAgentData);
      expect(result).to.equal('unknown');
    });

    it("Should call the server for new partner if FPD has been updated by other partner, and 72 hours have not yet passed.", async () => {
      const allowedStorage = ['html5'];
      const newPartnerId = 12345;
      const FPD = {
        pcid: 'c869aa1f-fe40-47cb-810f-4381fec28fc9',
        pcidDate: 1747720820757,
        sCal: Date.now(),
        gdprString: null,
        gppString: null,
        uspString: null
      };

      storeData(FIRST_PARTY_KEY, JSON.stringify(FPD), allowedStorage, FPD);
      const callBackSpy = sinon.spy();
      const submoduleCallback = intentIqIdSubmodule.getId({ ...allConfigParams, params: { ...allConfigParams.params, partner: newPartnerId } }).callback;
      submoduleCallback(callBackSpy);
      await waitForClientHints();
      const request = server.requests[0];
      expect(request.url).contain("ProfilesEngineServlet?at=39"); // server was called
    });

    it("Should NOT call the server if FPD has been updated user Opted Out, and 72 hours have not yet passed.", async () => {
      const allowedStorage = ['html5'];
      const newPartnerId = 12345;
      const FPD = {
        pcid: 'c869aa1f-fe40-47cb-810f-4381fec28fc9',
        pcidDate: 1747720820757,
        isOptedOut: true,
        sCal: Date.now(),
        gdprString: null,
        gppString: null,
        uspString: null
      };

      storeData(FIRST_PARTY_KEY, JSON.stringify(FPD), allowedStorage, FPD);
      const returnedObject = intentIqIdSubmodule.getId({ ...allConfigParams, params: { ...allConfigParams.params, partner: newPartnerId } });
      await waitForClientHints();
      expect(returnedObject.callback).to.be.undefined;
      expect(server.requests.length).to.equal(0); // no server requests
    });

    it('should NOT call the server on page reload when CMP has not loaded yet but partner data TTL is still fresh', async function () {
      // Simulates page reload: FPD has a GDPR string from the previous session,
      // but getCmpData() returns null because the TCF CMP has not responded yet.
      // Without the cmpHasData guard this mismatch would incorrectly trigger a server call.

      const freshSCal = Date.now();
      const freshDate = Date.now();
      const partnerDataKey = `${FIRST_PARTY_KEY}_${partner}`;

      const FPD = {
        pcid: 'test-pcid-reload',
        pcidDate: Date.now(),
        sCal: freshSCal,
        gdprString: 'stored_gdpr_consent',
        gppString: null,
        uspString: null
      };
      const storedPartnerData = {
        date: freshDate,
        cttl: 3600000, // 1 hour — still fresh
        data: { eids: [{ source: 'intentiq.com', uids: [{ id: 'eid1' }] }] }
      };

      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify(FPD));
      localStorage.setItem(partnerDataKey, JSON.stringify(storedPartnerData));

      // CMP not loaded yet — all strings are null
      // (no consent handler stubs → getCmpData returns null for all strings)

      const result = intentIqIdSubmodule.getId(defaultConfigParams);
      result?.callback?.(sinon.spy());
      await waitForClientHints();

      expect(result?.callback, 'VR callback').to.be.undefined;
      expect(server.requests.length).to.equal(0);
      expect(JSON.parse(localStorage.getItem(FIRST_PARTY_KEY)).gdprString).to.equal('stored_gdpr_consent');
    });

    it('should call the server when one consent string is cleared while other CMP data is present', async function () {
      const partnerDataKey = `${FIRST_PARTY_KEY}_${partner}`;
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({
        pcid: 'test-pcid-cleared',
        pcidDate: Date.now(),
        sCal: Date.now(),
        gdprString: null,
        gppString: 'stored_gpp',
        uspString: '1YNN'
      }));
      localStorage.setItem(partnerDataKey, JSON.stringify({ date: Date.now(), cttl: 3600000 }));
      const uspStub = sinon.stub(uspDataHandler, 'getConsentData').returns('1YNN');
      try {
        const result = intentIqIdSubmodule.getId(defaultConfigParams);
        result.callback(() => {});
        await waitForClientHints();
        expect(server.requests.length).to.equal(1);
        expect(JSON.parse(localStorage.getItem(FIRST_PARTY_KEY)).gppString).to.equal(null);
      } finally {
        uspStub.restore();
      }
    });

    it('should NOT call the server for opted-out user when partner data has no cttl (e.g. only terminationCause stored)', async function () {
      // After our OptOut storage change, partner data only stores { terminationCause }.
      // Without the !isOptedOut guard, missing cttl would incorrectly trigger a server call.

      const partnerDataKey = `${FIRST_PARTY_KEY}_${partner}`;

      const FPD = {
        pcid: 'test-pcid-optout',
        pcidDate: Date.now(),
        isOptedOut: true,
        sCal: Date.now(),
        gdprString: null,
        gppString: null,
        uspString: null
      };
      const strippedPartnerData = { terminationCause: 5 }; // only terminationCause — no cttl/date

      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify(FPD));
      localStorage.setItem(partnerDataKey, JSON.stringify(strippedPartnerData));

      const result = intentIqIdSubmodule.getId(defaultConfigParams);
      result?.callback?.(sinon.spy());
      await waitForClientHints();

      expect(result?.callback, 'VR callback').to.be.undefined;
      expect(server.requests.length).to.equal(0);
    });

    it('should call the server when CMP strings actually change (user updated consent)', async function () {
      // When CMP has loaded and the consent string differs from the stored one,
      // a server call MUST happen so the server receives the new consent.

      const partnerDataKey = `${FIRST_PARTY_KEY}_${partner}`;

      const FPD = {
        pcid: 'test-pcid-cmpchange',
        pcidDate: Date.now(),
        sCal: Date.now(),
        gdprString: 'old_gdpr_consent',
        gppString: null,
        uspString: null
      };
      const storedPartnerData = {
        date: Date.now(),
        cttl: 3600000 // still fresh
      };

      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify(FPD));
      localStorage.setItem(partnerDataKey, JSON.stringify(storedPartnerData));

      // CMP IS loaded — returns a NEW consent string
      const gdprStub = sinon.stub(gdprDataHandler, 'getConsentData').returns({
        gdprApplies: true,
        consentString: 'new_gdpr_consent'
      });

      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(() => {});
      await waitForClientHints();

      expect(server.requests.length).to.equal(1);
      expect(server.requests[0].url).to.contain('ProfilesEngineServlet?at=39');

      gdprStub.restore();
    });
  });

  describe('IntentIQ consent management within getId', function () {
    let uspDataHandlerStub;
    let gppDataHandlerStub;
    let gdprDataHandlerStub;
    let uspData;
    let gppData;
    let gdprData;

    function mockConsentHandlers(usp, gpp, gdpr) {
      uspDataHandlerStub.returns(usp);
      gppDataHandlerStub.returns(gpp);
      gdprDataHandlerStub.returns(gdpr);
    }

    beforeEach(function () {
      localStorage.clear();
      uspDataHandlerStub = sinon.stub(uspDataHandler, 'getConsentData');
      gppDataHandlerStub = sinon.stub(gppDataHandler, 'getConsentData');
      gdprDataHandlerStub = sinon.stub(gdprDataHandler, 'getConsentData');
      // Initialize data here so it can be reused in all tests
      uspData = '1NYN';
      gppData = { gppString: '{"key1":"value1","key2":"value2"}' };
      gdprData = { gdprApplies: true, consentString: 'gdprConsent' };
    });

    afterEach(function () {
      uspDataHandlerStub.restore();
      gppDataHandlerStub.restore();
      gdprDataHandlerStub.restore();
    });

    it('should set isOptOut to true for new users if GDPR is detected and update it upon receiving a server response', async function () {
      localStorage.clear();
      mockConsentHandlers(uspData, gppData, gdprData);
      const callBackSpy = sinon.spy();
      const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
      submoduleCallback(callBackSpy);
      await waitForClientHints();

      const lsBeforeReq = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY));

      const request = server.requests[0];
      request.respond(
        200,
        responseHeader,
        JSON.stringify({ isOptedOut: false })
      );

      const updatedFirstPartyData = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY));

      expect(lsBeforeReq).to.not.be.null;
      expect(lsBeforeReq.isOptedOut).to.be.true;
      expect(callBackSpy.calledOnce).to.be.true;
      expect(updatedFirstPartyData).to.not.be.undefined;
      expect(updatedFirstPartyData.isOptedOut).to.equal(false);
    });

    function getFirstPartyWrites(setLsSpy, key = FIRST_PARTY_KEY) {
      return setLsSpy.getCalls()
        .filter(call => call.args[0] === key)
        .map(call => JSON.parse(call.args[1]));
    }

    it('should never write pcid/pcidDate to device for new users if GDPR is detected, not even before the server response', async function () {
      mockConsentHandlers(uspData, gppData, gdprData);
      const setLsSpy = sinon.spy(storage, 'setDataInLocalStorage');
      try {
        const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
        submoduleCallback(sinon.spy());
        await waitForClientHints();

        const fpdWrites = getFirstPartyWrites(setLsSpy);
        expect(fpdWrites).to.not.be.empty;
        fpdWrites.forEach(written => {
          expect(written.isOptedOut).to.be.true;
          expect(written).to.not.have.property('pcid');
          expect(written).to.not.have.property('pcidDate');
        });
      } finally {
        setLsSpy.restore();
      }
    });

    it('should treat new users as opted out when GDPR applies but no consent string is available yet', async function () {
      mockConsentHandlers(uspData, gppData, { gdprApplies: true });
      const setLsSpy = sinon.spy(storage, 'setDataInLocalStorage');
      try {
        const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
        submoduleCallback(sinon.spy());
        await waitForClientHints();

        const fpdWrites = getFirstPartyWrites(setLsSpy);
        expect(fpdWrites).to.not.be.empty;
        fpdWrites.forEach(written => {
          expect(written.isOptedOut).to.be.true;
          expect(written).to.not.have.property('pcid');
          expect(written).to.not.have.property('pcidDate');
        });
      } finally {
        setLsSpy.restore();
      }
    });

    it('should strip stored identifiers and call the server when GDPR applies and stored first-party data has no isOptedOut', async function () {
      const now = Date.now();
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({
        pcid: 'stored-pcid',
        pcidDate: now,
        sCal: now,
        uspString: uspData,
        gppString: gppData.gppString
      }));
      mockConsentHandlers(uspData, gppData, { gdprApplies: true });

      const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();

      const lsFPD = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY));
      expect(lsFPD.isOptedOut).to.be.true;
      expect(lsFPD).to.not.have.property('pcid');
      expect(lsFPD).to.not.have.property('pcidDate');
      expect(server.requests).to.have.lengthOf(1);
    });

    it('should keep isOptedOut but drop identifiers in siloed first-party data when opted out', async function () {
      const siloKey = `${FIRST_PARTY_KEY}_p_${partner}`;
      mockConsentHandlers(uspData, gppData, gdprData);
      const setLsSpy = sinon.spy(storage, 'setDataInLocalStorage');
      try {
        intentIqIdSubmodule.getId({ params: { ...defaultConfigParams.params, siloEnabled: true } });
        await waitForClientHints();

        const fpdWrites = getFirstPartyWrites(setLsSpy, siloKey);
        expect(fpdWrites).to.not.be.empty;
        fpdWrites.forEach(written => {
          expect(written.isOptedOut).to.be.true;
          expect(written).to.not.have.property('pcid');
          expect(written).to.not.have.property('pcidDate');
        });
        expect(JSON.parse(localStorage.getItem(siloKey)).isOptedOut).to.equal(true);
      } finally {
        setLsSpy.restore();
      }
    });

    it('should save cmpData parameters in LS data and used it request if uspData, gppData, gdprData exists', async function () {
      mockConsentHandlers(uspData, gppData, gdprData);

      const callBackSpy = sinon.spy();
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      const data = { eids: { key1: 'value1', key2: 'value2' } };

      submoduleCallback(callBackSpy);
      await waitForClientHints();
      const request = server.requests[0];
      request.respond(
        200,
        responseHeader,
        JSON.stringify({ ...data, isOptedOut: false })
      );

      expect(request.url).to.contain(`&gpp=${encodeURIComponent(gppData.gppString)}`);
      expect(request.url).to.contain(`&us_privacy=${encodeURIComponent(uspData)}`);
      expect(request.url).to.contain(`&gdpr_consent=${encodeURIComponent(gdprData.consentString)}`);

      const lsFirstPartyData = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY));
      expect(lsFirstPartyData.uspString).to.equal(uspData);
      expect(lsFirstPartyData.gppString).to.equal(gppData.gppString);
      expect(lsFirstPartyData.gdprString).to.equal(gdprData.consentString);

      expect(moduleFPD.uspString).to.equal(uspData);
      expect(moduleFPD.gppString).to.equal(gppData.gppString);
      expect(moduleFPD.gdprString).to.equal(gdprData.consentString);
    });

    it('should keep only terminationCause in partner data, drop identifiers from FPD, and clear client hints when isOptedOut is true in response', async function () {
      // Save some data to localStorage for FPD and CLIENT_HINTS
      const FIRST_PARTY_DATA_KEY = FIRST_PARTY_KEY + '_' + partner;
      localStorage.setItem(FIRST_PARTY_DATA_KEY, JSON.stringify({ terminationCause: 35, some_key: 'someValue' }));
      localStorage.setItem(CLIENT_HINTS_KEY, JSON.stringify({ hint: 'someClientHintData' }));

      mockConsentHandlers(uspData, gppData, gdprData);

      const callBackSpy = sinon.spy();
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;

      submoduleCallback(callBackSpy);
      await waitForClientHints();

      const request = server.requests[0];
      request.respond(
        200,
        responseHeader,
        JSON.stringify({ isOptedOut: true, tc: 41 })
      );

      // Check that the URL contains the expected consent data
      expect(request.url).to.contain(`&gpp=${encodeURIComponent(gppData.gppString)}`);
      expect(request.url).to.contain(`&us_privacy=${encodeURIComponent(uspData)}`);
      expect(request.url).to.contain(`&gdpr_consent=${encodeURIComponent(gdprData.consentString)}`);

      const lsFirstPartyData = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY));
      const lsPartnerData = JSON.parse(localStorage.getItem(FIRST_PARTY_DATA_KEY));

      // Client hints must be wiped
      expect(localStorage.getItem(CLIENT_HINTS_KEY)).to.be.null;

      // Partner data must only retain terminationCause
      expect(lsPartnerData).to.deep.equal({ terminationCause: 41 });

      // FPD must not contain pcid / pcidDate / pid / abTestUuid when opted out
      expect(lsFirstPartyData.isOptedOut).to.equal(true);
      expect(lsFirstPartyData).to.not.have.property('pcid');
      expect(lsFirstPartyData).to.not.have.property('pcidDate');
      expect(lsFirstPartyData).to.not.have.property('pid');
      expect(lsFirstPartyData).to.not.have.property('abTestUuid');

      expect(callBackSpy.calledOnce).to.be.true;
      expect(callBackSpy.args[0][0]).to.deep.equal([]);
    });

    it('should include tcfv (TCF API version) in the server request when window.__tcfapi is present and GDPR applies', async function () {
      mockConsentHandlers(uspData, gppData, { ...gdprData, apiVersion: 2 });

      const callBackSpy = sinon.spy();
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(callBackSpy);
      await waitForClientHints();

      const request = server.requests[0];
      expect(request.url).to.contain(`&gdpr_consent=${encodeURIComponent(gdprData.consentString)}`);
      expect(request.url).to.contain('&tcfv=2');
    });

    it('should NOT include tcfv when GDPR does not apply', async function () {
      mockConsentHandlers(uspData, gppData, { gdprApplies: false, consentString: '', apiVersion: 2 });

      const callBackSpy = sinon.spy();
      const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
      submoduleCallback(callBackSpy);
      await waitForClientHints();

      const request = server.requests[0];
      expect(request.url).to.not.contain('&tcfv=');
    });

    it('should not persist pcid/pcidDate/pid/abTestUuid to device when first-party data has isOptedOut=true on a subsequent session', async function () {
      // Pre-existing opted-out FPD on device, missing pcid (as would be the case after OptOut)
      const preservedSCal = Date.now();
      const existingFPD = { isOptedOut: true, sCal: preservedSCal };
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify(existingFPD));

      mockConsentHandlers(uspData, gppData, gdprData);

      intentIqIdSubmodule.getId(defaultConfigParams);
      await waitForClientHints();

      const lsFPD = JSON.parse(localStorage.getItem(FIRST_PARTY_KEY));
      expect(lsFPD.isOptedOut).to.equal(true);
      expect(lsFPD).to.not.have.property('pcid');
      expect(lsFPD).to.not.have.property('pcidDate');
      expect(lsFPD).to.not.have.property('pid');
      expect(lsFPD).to.not.have.property('abTestUuid');
      // sCal must be preserved across sessions on an opted-out user
      expect(lsFPD.sCal).to.equal(preservedSCal);
    });

    it('should make request to correct address with iiqServerAddress parameter', async function() {
      const customParams = {
        params: {
          ...defaultConfigParams.params,
          iiqServerAddress: testAPILink
        }
      };
      const callBackSpy = sinon.spy();
      const submoduleCallback = intentIqIdSubmodule.getId({ ...customParams }).callback;

      submoduleCallback(callBackSpy);
      await waitForClientHints();
      const request = server.requests[0];

      expect(request.url).to.contain(testAPILink);
    });

    it('should make request to correct address with iiqPixelServerAddress parameter', async function() {
      const callbackConfigParams = {
        params: {
          partner: partner,
          pai,
          partnerClientIdType,
          partnerClientId,
          browserBlackList: 'Chrome',
          iiqPixelServerAddress: syncTestAPILink,
          callback: () => {}
        }
      };

      intentIqIdSubmodule.getId({ ...callbackConfigParams });
      await waitForClientHints();

      const request = syncPixels()[0];
      expect(request.url).to.contain(syncTestAPILink);
    });

    regionCases.forEach(({ name, region, expected }) => {
      it(`should use region-specific api endpoint when region is "${name}"`, async function () {
        mockConsentHandlers(uspData, gppData, gdprData); // gdprApplies = true

        const callBackSpy = sinon.spy();
        const configWithRegion = {
          params: {
            ...defaultConfigParams.params,
            region
          }
        };

        const submoduleCallback = intentIqIdSubmodule.getId(configWithRegion).callback;
        submoduleCallback(callBackSpy);
        await waitForClientHints();

        const request = server.requests[0];
        expect(request.url).to.contain(expected);
      });
    });

    syncRegionCases.forEach(({ name, region, expected }) => {
      it(`should use region-specific sync endpoint when region is "${name}"`, async function () {
        let wasCallbackCalled = false;

        const callbackConfigParams = {
          params: {
            partner,
            pai,
            partnerClientIdType,
            partnerClientId,
            browserBlackList: 'Chrome',
            region,
            callback: () => {
              wasCallbackCalled = true;
            }
          }
        };

        mockConsentHandlers(uspData, gppData, gdprData);

        intentIqIdSubmodule.getId(callbackConfigParams);

        await waitForClientHints();

        const request = syncPixels()[0];
        expect(request.url).to.contain(expected);
        expect(wasCallbackCalled).to.equal(true);
      });
    });
  });

  [false, true].forEach(wow64 => {
    it(`should preserve the client hint encoding with wow64=${wow64}`, async () => {
      const rawHints = { ...testClientHints, wow64, model: wow64 ? 'Test device' : '' };
      getHighEntropyValuesStub.resolves(rawHints);
      intentIqIdSubmodule.getId(defaultConfigParams).callback(sinon.spy());
      await waitForClientHints();

      const expectedClientHints = handleClientHints(rawHints);
      expect(readData(CLIENT_HINTS_KEY, ['html5'])).to.equal(expectedClientHints);
      expect(server.requests[0].url).to.include(`&uh=${encodeURIComponent(expectedClientHints)}`);
      expect(getHighEntropyValuesStub.calledOnce).to.be.true;
      expect(getHighEntropyValuesStub.firstCall.args[0]).to.have.members([
        'architecture', 'bitness', 'brands', 'fullVersionList', 'mobile', 'model', 'platform', 'platformVersion', 'wow64'
      ]);
    });
  });

  it('should omit withheld high entropy properties from the encoded hints', async () => {
    const rawHints = { brands: testClientHints.brands, mobile: false, platform: 'Linux' };
    getHighEntropyValuesStub.resolves(rawHints);
    intentIqIdSubmodule.getId(defaultConfigParams).callback(sinon.spy());
    await waitForClientHints();

    const savedClientHints = readData(CLIENT_HINTS_KEY, ['html5']);
    expect(JSON.parse(savedClientHints)).to.deep.equal({
      '0': '"Not(A:Brand";v="24", "Chromium";v="122"',
      '1': '?0',
      '2': '"Linux"'
    });
    expect(server.requests[0].url).to.include(`&uh=${encodeURIComponent(savedClientHints)}`);
  });

  it('should add clientHints to the URL if provided', function () {
    const firstPartyData = {};
    const clientHints = 'exampleClientHints';
    const configParams = { partner: 'testPartner', domainName: 'example.com' };
    const partnerData = {};
    const cmpData = {};
    const url = createPixelUrl(firstPartyData, clientHints, configParams, partnerData, cmpData);

    expect(url).to.include(`&uh=${encodeURIComponent(clientHints)}`);
  });

  it('should not add clientHints to the URL if not provided', function () {
    const firstPartyData = {};
    const configParams = { partner: 'testPartner', domainName: 'example.com' };
    const partnerData = {};
    const cmpData = {};
    const url = createPixelUrl(firstPartyData, undefined, configParams, partnerData, cmpData);

    expect(url).to.not.include('&uh=');
  });

  it('should include testPercentage with configured abPercentage in pixel URL', function () {
    const firstPartyData = {};
    const configParams = { partner: 'testPartner', domainName: 'example.com', abPercentage: 70 };
    const partnerData = {};
    const cmpData = {};
    const url = createPixelUrl(firstPartyData, undefined, configParams, partnerData, cmpData);

    expect(url).to.include('&testPercentage=70');
  });

  it('should not include testPercentage when abPercentage is not configured in pixel URL', function () {
    const firstPartyData = {};
    const configParams = { partner: 'testPartner', domainName: 'example.com' };
    const partnerData = {};
    const cmpData = {};
    const url = createPixelUrl(firstPartyData, undefined, configParams, partnerData, cmpData);

    expect(url).to.not.include('testPercentage');
  });

  it('should include testPercentage=0 when abPercentage is explicitly 0 in pixel URL', function () {
    const firstPartyData = {};
    const configParams = { partner: 'testPartner', domainName: 'example.com', abPercentage: 0 };
    const partnerData = {};
    const cmpData = {};
    const url = createPixelUrl(firstPartyData, undefined, configParams, partnerData, cmpData);

    expect(url).to.include('&testPercentage=0');
  });

  it('should clamp abPercentage out of range in pixel URL', function () {
    const firstPartyData = {};
    const configParams = { partner: 'testPartner', domainName: 'example.com', abPercentage: 150 };
    const partnerData = {};
    const cmpData = {};
    const url = createPixelUrl(firstPartyData, undefined, configParams, partnerData, cmpData);

    expect(url).to.include('&testPercentage=100');
  });

  it('should include isInTestGroup in pixel URL', function () {
    const firstPartyData = {};
    const configParams = { partner: 'testPartner', domainName: 'example.com', abPercentage: 100 };
    const partnerData = {};
    const cmpData = {};
    const url = createPixelUrl(firstPartyData, undefined, configParams, partnerData, cmpData);

    expect(url).to.include('&isInTestGroup=');
  });

  it('should send uh from LS immediately and later update LS with fresh CH', async () => {
    localStorage.setItem(CLIENT_HINTS_KEY, 'OLD_CH_VALUE');
    const callBackSpy = sinon.spy();
    const { resolve } = stubCHDeferred(getHighEntropyValuesStub);

    const cfg = { params: { ...defaultConfigParams.params, chTimeout: 300 } };
    const submoduleCallback = intentIqIdSubmodule.getId(cfg).callback;
    submoduleCallback(callBackSpy);

    // First network call must use CH from LS immediately
    const firstReq = server.requests[0];
    expect(firstReq).to.exist;
    expect(firstReq.url).to.include('&uh=OLD_CH_VALUE');
    expect(server.requests.length).to.equal(1); // only one request sent

    // deliver fresh CH from the browser
    resolve(testClientHints);
    await waitForClientHints();

    // LS must be updated; no extra network calls
    const expectedFresh = handleClientHints(testClientHints);
    expect(readData(CLIENT_HINTS_KEY, ['html5'])).to.equal(expectedFresh);
    expect(server.requests.length).to.equal(1);
  });

  it('should use cached uh immediately and clears LS on CH error (API supported)', async () => {
    const callBackSpy = sinon.spy();
    localStorage.setItem(CLIENT_HINTS_KEY, 'OLD_CH_VALUE');
    getHighEntropyValuesStub.rejects(new Error('boom'));
    const cfg = { params: { ...defaultConfigParams.params, chTimeout: 200 } };
    const submoduleCallback = intentIqIdSubmodule.getId(cfg).callback;
    submoduleCallback(callBackSpy);

    // first request with uh from LS
    const req = server.requests[0];
    expect(req).to.exist;
    expect(req.url).to.include('&uh=OLD_CH_VALUE');
    expect(server.requests.length).to.equal(1);

    await waitForClientHints();

    const saved = readData(CLIENT_HINTS_KEY, ['html5']);
    expect(saved === '' || saved === null).to.be.true;
    expect(server.requests.length).to.equal(1);
  });

  it('should send without uh when client hints are unavailable and no hints are cached', async function () {
    getHighEntropyValuesStub.callsFake(highEntropyValuesAccessor({}));
    const cbSpy = sinon.spy();
    const cfg = { params: { ...defaultConfigParams.params, chTimeout: 0 } };

    intentIqIdSubmodule.getId(cfg).callback(cbSpy);
    await waitForClientHints();

    const req = server.requests[0];
    const saved = readData(CLIENT_HINTS_KEY, ['html5']);

    expect(req).to.exist;
    expect(req.url).to.not.include('&uh=');
    expect(saved === '' || saved === null).to.be.true;
  });

  it('should clear cached hints and omit uh on subsequent requests when client hints resolve null', async () => {
    localStorage.setItem(CLIENT_HINTS_KEY, 'OLD_CH_VALUE');
    getHighEntropyValuesStub.resolves(null);

    intentIqIdSubmodule.getId(defaultConfigParams).callback(sinon.spy());
    expect(server.requests[0].url).to.include('&uh=OLD_CH_VALUE');
    await waitForClientHints();
    expect(readData(CLIENT_HINTS_KEY, ['html5'])).to.equal(null);

    intentIqIdSubmodule.getId(defaultConfigParams).callback(sinon.spy());
    await waitForClientHints();
    expect(server.requests).to.have.lengthOf(2);
    expect(server.requests[1].url).to.not.include('&uh=');
  });

  it('blacklist: should use uh from LS immediately and updates LS when CH resolves', async () => {
    localStorage.setItem(CLIENT_HINTS_KEY, 'OLD_CH_VALUE');
    const { resolve } = stubCHDeferred(getHighEntropyValuesStub);
    const blk = detectBrowser();
    const cfg = { params: { ...defaultConfigParams.params, browserBlackList: blk, chTimeout: 50 } };

    intentIqIdSubmodule.getId(cfg);

    const firstReq = syncPixels()[0];
    expect(firstReq).to.exist;
    expect(firstReq.url).to.include('at=20');
    expect(firstReq.url).to.include('&uh=OLD_CH_VALUE');
    expect(syncPixels().length).to.equal(1);

    // Now deliver fresh CH from browser and wait for background handlers
    resolve(testClientHints);
    await waitForClientHints();

    // LS updated, network not re-fired
    const expectedFresh = handleClientHints(testClientHints);
    expect(readData(CLIENT_HINTS_KEY, ['html5'])).to.equal(expectedFresh);
    expect(syncPixels().length).to.equal(1);
  });

  it('blacklist: should send sync with uh when CH supported and ready', async () => {
    localStorage.removeItem(CLIENT_HINTS_KEY);
    const expectedCH = handleClientHints(testClientHints);

    getHighEntropyValuesStub.resolves(testClientHints);

    const blk = detectBrowser();
    const cfg = {
      params: {
        ...defaultConfigParams.params,
        browserBlackList: blk,
        chTimeout: 300
      }
    };

    intentIqIdSubmodule.getId(cfg);
    await waitForClientHints();

    const req = syncPixels()[0];
    expect(req).to.exist;
    expect(req.url).to.include('at=20');
    expect(req.url).to.include(`&uh=${encodeURIComponent(expectedCH)}`);
    expect(readData(CLIENT_HINTS_KEY, ['html5'])).to.equal(expectedCH);
  });

  it('blacklist: should send sync without uh on timeout and store hints when they arrive', async () => {
    const expectedCH = handleClientHints(testClientHints);
    const { resolve } = stubCHDeferred(getHighEntropyValuesStub);
    const blk = detectBrowser();
    const cfg = {
      params: {
        ...defaultConfigParams.params,
        browserBlackList: blk,
        chTimeout: 10
      }
    };

    intentIqIdSubmodule.getId(cfg);
    expect(server.requests).to.have.lengthOf(0);
    await clock.tickAsync(11);

    const req = syncPixels()[0];
    expect(req).to.exist;
    expect(req.url).to.include('at=20');
    expect(req.url).to.not.include('&uh=');

    resolve(testClientHints);
    await waitForClientHints();
    expect(readData(CLIENT_HINTS_KEY, ['html5'])).to.equal(expectedCH);
    expect(syncPixels().length).to.equal(1);
  });

  it('blacklist: should send the sync as a polite pixel with its default credentials instead of an XHR', async () => {
    intentIqIdSubmodule.getId({ params: { ...defaultConfigParams.params, browserBlackList: detectBrowser() } });
    await waitForClientHints();

    expect(syncPixels().length).to.equal(1);
    expect(syncPixels()[0].url).to.include('at=20');
    expect(syncPixels()[0].args).to.have.length(1);
    expect(server.requests.length).to.equal(0);
  });

  it('should return true if CMP strings are the same', function () {
    const fpData = { gdprString: '123', gppString: '456', uspString: '789' };
    const cmpData = { gdprString: '123', gppString: '456', uspString: '789' };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.true;
  });

  it('should return false if gdprString is different', function () {
    const fpData = { gdprString: '123', gppString: '456', uspString: '789' };
    const cmpData = { gdprString: '321', gppString: '456', uspString: '789' };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.false;
  });

  it('should return false if gppString is different', function () {
    const fpData = { gdprString: '123', gppString: '456', uspString: '789' };
    const cmpData = { gdprString: '123', gppString: '654', uspString: '789' };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.false;
  });

  it('should return false if uspString is different', function () {
    const fpData = { gdprString: '123', gppString: '456', uspString: '789' };
    const cmpData = { gdprString: '123', gppString: '456', uspString: '987' };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.false;
  });

  it('should return false if one of the properties is missing in fpData', function () {
    const fpData = { gdprString: '123', gppString: '456' };
    const cmpData = { gdprString: '123', gppString: '456', uspString: '789' };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.false;
  });

  it('should return false if one of the properties is missing in cmpData', function () {
    const fpData = { gdprString: '123', gppString: '456', uspString: '789' };
    const cmpData = { gdprString: '123', gppString: '456' };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.false;
  });

  it('should return true if both objects are empty', function () {
    const fpData = {};
    const cmpData = {};

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.true;
  });

  it('should return false if one object is empty and another is not', function () {
    const fpData = {};
    const cmpData = { gdprString: '123', gppString: '456', uspString: '789' };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.false;
  });

  it('should return true when null and empty string are compared (both invalid)', function () {
    const fpData = { gdprString: null, gppString: null, uspString: null };
    const cmpData = { gdprString: '', gppString: '', uspString: '' };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.true;
  });

  it('should return true when null and undefined are compared (both invalid)', function () {
    const fpData = { gdprString: null, gppString: null, uspString: null };
    const cmpData = { gdprString: undefined, gppString: undefined, uspString: undefined };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.true;
  });

  it('should return true when "undefined" string and null are compared (both invalid)', function () {
    const fpData = { gdprString: 'undefined', gppString: 'undefined', uspString: 'undefined' };
    const cmpData = { gdprString: null, gppString: null, uspString: null };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.true;
  });

  it('should return false when a valid value is compared against null', function () {
    const fpData = { gdprString: 'consent123', gppString: null, uspString: null };
    const cmpData = { gdprString: null, gppString: null, uspString: null };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.false;
  });

  it('should return false when null is compared against a valid value', function () {
    const fpData = { gdprString: null, gppString: null, uspString: null };
    const cmpData = { gdprString: 'consent123', gppString: null, uspString: null };

    expect(isCMPStringTheSame(fpData, cmpData)).to.be.false;
  });

  describe('partner client id and third-party ids', function () {
    const baseParams = { partner: 10, domainName: 'example.com' };
    const pixelUrl = (params) => createPixelUrl({}, undefined, { ...baseParams, ...params }, {}, {});
    const pairsFrom = (url) => {
      const match = url.match(/&3rdpartyPairs=([^&]*)/);
      return match ? JSON.parse(decodeURIComponent(match[1])) : null;
    };

    it('sends partnerClientId as type 0 when partnerClientIdType is omitted', function () {
      const url = pixelUrl({ partnerClientId: 'abc' });
      expect(url).to.include('&pcid=abc&idtype=0');
    });

    it('sends type 0 and type 1 as configured', function () {
      expect(pixelUrl({ partnerClientId: 'abc', partnerClientIdType: 0 })).to.include('&pcid=abc&idtype=0');
      expect(pixelUrl({ partnerClientId: 'idfv', partnerClientIdType: 1 })).to.include('&pcid=idfv&idtype=1');
    });

    it('sends type 4 as pcid without did', function () {
      const url = pixelUrl({ partnerClientId: 'maid', partnerClientIdType: 4, partnerClientMaid: 'ignored' });
      expect(url).to.include('&pcid=maid&idtype=4');
      expect(url).to.not.include('&did=');
    });

    it('sends MAID as did and IDFV as pcid for type 3', function () {
      const url = pixelUrl({ partnerClientId: 'idfv', partnerClientIdType: 3, partnerClientMaid: 'maid 1' });
      expect(url).to.include('&did=maid%201&pcid=idfv&idtype=3');
    });

    it('sends type 3 without a MAID as IDFV (type 1)', function () {
      const url = pixelUrl({ partnerClientId: 'idfv', partnerClientIdType: 3 });
      expect(url).to.include('&pcid=idfv&idtype=1');
      expect(url).to.not.include('&did=');
    });

    it('ignores partnerClientMaid for types other than 3', function () {
      const url = pixelUrl({ partnerClientId: 'idfv', partnerClientIdType: 1, partnerClientMaid: 'maid' });
      expect(url).to.include('&pcid=idfv&idtype=1');
      expect(url).to.not.include('&did=');
    });

    it('accepts a numeric partnerClientId', function () {
      expect(pixelUrl({ partnerClientId: 12345, partnerClientIdType: 0 })).to.include('&pcid=12345&idtype=0');
    });

    [2, 5, -1, 'wrong', 1.5].forEach((partnerClientIdType) => {
      it(`does not send pcid for unsupported partnerClientIdType ${JSON.stringify(partnerClientIdType)}`, function () {
        const url = pixelUrl({ partnerClientId: 'abc', partnerClientIdType, partnerClientMaid: 'maid' });
        expect(url).to.not.include('&pcid=');
        expect(url).to.not.include('&idtype=');
        expect(url).to.not.include('&did=');
      });
    });

    ['', '0', 0, null, undefined].forEach((partnerClientId) => {
      it(`does not send pcid for empty or zero partnerClientId ${JSON.stringify(partnerClientId)}`, function () {
        const url = pixelUrl({ partnerClientId, partnerClientIdType: 3, partnerClientMaid: 'maid' });
        expect(url).to.not.include('&pcid=');
        expect(url).to.not.include('&idtype=');
        expect(url).to.not.include('&did=');
      });
    });

    it('does not send idtype from the server client type on the pixel', function () {
      const url = createPixelUrl({}, undefined, { ...baseParams, partnerClientId: 'abc', partnerClientIdType: 1 }, { clientType: 2 }, {});
      expect(url.match(/&idtype=/g)).to.have.length(1);
      expect(url).to.include('&idtype=1');
    });

    it('does not send idtype when only the server client type is known', function () {
      const url = createPixelUrl({}, undefined, baseParams, { clientType: 2 }, {});
      expect(url).to.not.include('&idtype=');
    });

    it('sends third-party ids as one JSON param, in the given order', function () {
      const url = pixelUrl({
        thirdPartyIds: [{ '3rddpi': 2051551071, '3rdpcid': 'abc123' }, { '3rddpi': '53', '3rdpcid': 'xyz789' }]
      });
      expect(url).to.include('&3rdpartyPairs=' + encodeURIComponent('[{"3rddpi":2051551071,"3rdpcid":"abc123"},{"3rddpi":53,"3rdpcid":"xyz789"}]'));
      expect(url).to.not.match(/&3rddpi=|&3rdpcid=/);
    });

    it('skips incomplete, invalid and repeated pairs', function () {
      const url = pixelUrl({
        thirdPartyIds: [
          { '3rddpi': 1, '3rdpcid': 'a' },
          { '3rddpi': 2 },
          { '3rdpcid': 'b' },
          { '3rddpi': 'abc', '3rdpcid': 'c' },
          { '3rddpi': 0, '3rdpcid': 'd' },
          { '3rddpi': 1.5, '3rdpcid': 'e' },
          { '3rddpi': 3, '3rdpcid': '' },
          null,
          'junk',
          { '3rddpi': '1', '3rdpcid': 'a' },
          { '3rddpi': 1, '3rdpcid': 'other' }
        ]
      });
      expect(pairsFrom(url)).to.deep.equal([
        { '3rddpi': 1, '3rdpcid': 'a' },
        { '3rddpi': 1, '3rdpcid': 'other' }
      ]);
    });

    it('keeps platform ids that do not fit a safe integer as text', function () {
      const url = pixelUrl({ thirdPartyIds: [{ '3rddpi': '12345678901234567890', '3rdpcid': 'a' }] });
      expect(pairsFrom(url)).to.deep.equal([{ '3rddpi': '12345678901234567890', '3rdpcid': 'a' }]);
    });

    it('sends every valid pair, without a count limit', function () {
      const thirdPartyIds = Array.from({ length: 25 }, (_, i) => ({ '3rddpi': i + 1, '3rdpcid': 'u' + i }));
      const pairs = pairsFrom(pixelUrl({ thirdPartyIds }));
      expect(pairs).to.have.length(25);
      expect(pairs[24]).to.deep.equal({ '3rddpi': 25, '3rdpcid': 'u24' });
    });

    it('does not send the param when no pair is valid or thirdPartyIds is not an array', function () {
      expect(pixelUrl({ thirdPartyIds: [{ '3rddpi': 1 }] })).to.not.include('3rdpartyPairs');
      expect(pixelUrl({ thirdPartyIds: { '3rddpi': 1, '3rdpcid': 'a' } })).to.not.include('3rdpartyPairs');
      expect(pixelUrl({})).to.not.include('3rdpartyPairs');
    });

    it('sends type 3 ids and third-party ids in AT=39', async function () {
      const configParams = {
        params: {
          ...allConfigParams.params,
          partnerClientId: 'idfv',
          partnerClientIdType: 3,
          partnerClientMaid: 'maid',
          thirdPartyIds: [{ '3rddpi': 53, '3rdpcid': 'xyz789' }]
        }
      };
      const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();

      const request = server.requests[0];
      expect(request.url).to.include('?at=39');
      expect(request.url).to.include('&did=maid&pcid=idfv&idtype=3');
      expect(pairsFrom(request.url)).to.deep.equal([{ '3rddpi': 53, '3rdpcid': 'xyz789' }]);
    });
  });

  describe('appendCMPData via createPixelUrl', function () {
    const baseParams = { partner: 'testPartner', domainName: 'example.com' };

    it('should not include us_privacy in URL when uspString is null', function () {
      const cmpData = { uspString: null, gppString: null, gdprApplies: false, gdprString: null };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.not.include('us_privacy');
    });

    it('should not include us_privacy in URL when uspString is the string "undefined"', function () {
      const cmpData = { uspString: 'undefined', gppString: null, gdprApplies: false, gdprString: null };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.not.include('us_privacy');
    });

    it('should include us_privacy in URL when uspString is a valid string', function () {
      const cmpData = { uspString: '1NYN', gppString: null, gdprApplies: false, gdprString: null };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.include(`&us_privacy=${encodeURIComponent('1NYN')}`);
    });

    it('should not include gpp in URL when gppString is null', function () {
      const cmpData = { uspString: null, gppString: null, gdprApplies: false, gdprString: null };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.not.include('&gpp=');
    });

    it('should not include gpp in URL when gppString is the string "undefined"', function () {
      const cmpData = { uspString: null, gppString: 'undefined', gdprApplies: false, gdprString: null };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.not.include('&gpp=');
    });

    it('should include gdpr=1 without gdpr_consent when gdprApplies is true and gdprString is null', function () {
      const cmpData = { uspString: null, gppString: null, gdprApplies: true, gdprString: null };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.include('&gdpr=1');
      expect(url).to.not.include('gdpr_consent');
    });

    it('should include gdpr=1 without gdpr_consent when gdprApplies is true and gdprString is "undefined"', function () {
      const cmpData = { uspString: null, gppString: null, gdprApplies: true, gdprString: 'undefined' };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.include('&gdpr=1');
      expect(url).to.not.include('gdpr_consent');
    });

    it('should include gdpr=1 and gdpr_consent when gdprApplies is true and gdprString is valid', function () {
      const cmpData = { uspString: null, gppString: null, gdprApplies: true, gdprString: 'validConsent' };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.include('&gdpr=1');
      expect(url).to.include(`&gdpr_consent=${encodeURIComponent('validConsent')}`);
    });

    it('should include gdpr=0 and no gdpr_consent when gdprApplies is false', function () {
      const cmpData = { uspString: null, gppString: null, gdprApplies: false, gdprString: null };
      const url = createPixelUrl({}, undefined, baseParams, {}, cmpData);
      expect(url).to.include('&gdpr=0');
      expect(url).to.not.include('gdpr_consent');
    });
  });

  it('should run callback from params', async () => {
    let wasCallbackCalled = false;
    const callbackConfigParams = {
      params: {
        partner: partner,
        pai,
        partnerClientIdType,
        partnerClientId,
        browserBlackList: 'Chrome',
        callback: () => {
          wasCallbackCalled = true;
        }
      }
    };

    await intentIqIdSubmodule.getId(callbackConfigParams);
    expect(wasCallbackCalled).to.equal(true);
  });

  it('should send sourceMetaData in AT=39 if it exists in configParams', async function () {
    const translatedMetaDataValue = translateMetadata(sourceMetaData);
    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(allConfigParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];

    expect(request.url).to.include('?at=39');
    expect(request.url).to.include(`fbp=${translatedMetaDataValue}`);
  });

  it('should NOT send sourceMetaData and sourceMetaDataExternal in AT=39 if it is undefined', async function () {
    const callBackSpy = sinon.spy();
    const configParams = { params: { ...allConfigParams.params, sourceMetaData: undefined } };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];

    expect(request.url).to.include('?at=39');
    expect(request.url).not.to.include('fbp=');
  });

  it('should NOT send sourceMetaData in AT=39 if value is NAN', async function () {
    const callBackSpy = sinon.spy();
    const configParams = { params: { ...allConfigParams.params, sourceMetaData: NaN } };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.include('?at=39');
    expect(request.url).not.to.include('fbp=');
  });

  it('should send sourceMetaData in AT=20 if it exists in configParams', async function () {
    const translatedMetaDataValue = translateMetadata(sourceMetaData);
    const configParams = { params: { ...allConfigParams.params, browserBlackList: 'chrome' } };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const request = syncPixels()[0];

    expect(request.url).to.include('?at=20');
    expect(request.url).to.include(`fbp=${translatedMetaDataValue}`);
  });

  it('should NOT send sourceMetaData in AT=20 if value is NAN', async function () {
    const configParams = { params: { ...allConfigParams.params, sourceMetaData: NaN, browserBlackList: 'chrome' } };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const request = syncPixels()[0];

    expect(request.url).to.include('?at=20');
    expect(request.url).to.not.include('&fbp=');
  });

  it('should send pcid and idtype in AT=20 if it provided in config', async function () {
    const partnerClientId = 'partnerClientId 123';
    const partnerClientIdType = 0;
    const configParams = { params: { ...allConfigParams.params, browserBlackList: 'chrome', partnerClientId, partnerClientIdType } };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const request = syncPixels()[0];

    expect(request.url).to.include('?at=20');
    expect(request.url).to.include(`&pcid=${encodeURIComponent(partnerClientId)}`);
    expect(request.url).to.include(`&idtype=${partnerClientIdType}`);
  });

  it('should NOT send pcid and idtype in AT=20 if partnerClientId is neither a string nor a number', async function () {
    const partnerClientId = { id: 123 };
    const partnerClientIdType = 0;
    const configParams = { params: { ...allConfigParams.params, browserBlackList: 'chrome', partnerClientId, partnerClientIdType } };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const request = syncPixels()[0];

    expect(request.url).to.include('?at=20');
    expect(request.url).not.to.include(`&pcid=`);
    expect(request.url).not.to.include(`&idtype=`);
  });

  it('should NOT send pcid and idtype in AT=20 if partnerClientIdType is NOT a number', async function () {
    const partnerClientId = 'partnerClientId 123';
    const partnerClientIdType = 'wrong';
    const configParams = { params: { ...allConfigParams.params, browserBlackList: 'chrome', partnerClientId, partnerClientIdType } };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const request = syncPixels()[0];

    expect(request.url).to.include('?at=20');
    expect(request.url).not.to.include(`&pcid=`);
    expect(request.url).not.to.include(`&idtype=`);
  });

  it('should send partnerClientId and partnerClientIdType in AT=39 if it provided in config', async function () {
    const partnerClientId = 'partnerClientId 123';
    const partnerClientIdType = 0;
    const callBackSpy = sinon.spy();
    const configParams = { params: { ...allConfigParams.params, partnerClientId, partnerClientIdType } };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];

    expect(request.url).to.include('?at=39');
    expect(request.url).to.include(`&pcid=${encodeURIComponent(partnerClientId)}`);
    expect(request.url).to.include(`&idtype=${partnerClientIdType}`);
  });

  it('should NOT send partnerClientId and partnerClientIdType in AT=39 if partnerClientId is neither a string nor a number', async function () {
    const partnerClientId = true;
    const partnerClientIdType = 0;
    const callBackSpy = sinon.spy();
    const configParams = { params: { ...allConfigParams.params, partnerClientId, partnerClientIdType } };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];

    expect(request.url).to.include('?at=39');
    expect(request.url).not.to.include(`&pcid=${partnerClientId}`);
    expect(request.url).not.to.include(`&idtype=${partnerClientIdType}`);
  });

  it('should NOT send partnerClientId and partnerClientIdType in AT=39 if partnerClientIdType is not a number', async function () {
    const partnerClientId = 'partnerClientId-123';
    const partnerClientIdType = 'wrong';
    const callBackSpy = sinon.spy();
    const configParams = { params: { ...allConfigParams.params, partnerClientId, partnerClientIdType } };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];

    expect(request.url).to.include('?at=39');
    expect(request.url).not.to.include(`&pcid=${partnerClientId}`);
    expect(request.url).not.to.include(`&idtype=${partnerClientIdType}`);
  });

  it('should NOT send sourceMetaData in AT=20 if sourceMetaDataExternal provided', async function () {
    const configParams = { params: { ...allConfigParams.params, browserBlackList: 'chrome', sourceMetaDataExternal: 123 } };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const request = syncPixels()[0];

    expect(request.url).to.include('?at=20');
    expect(request.url).to.include('&fbp=123');
  });

  it('should send sourceMetaDataExternal=0 as fbp=0 in AT=39', async function () {
    const configParams = { params: { partner, sourceMetaDataExternal: 0 } };
    intentIqIdSubmodule.getId(configParams).callback(sinon.spy());
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.include('?at=39');
    expect(request.url).to.match(/&fbp=0(&|$)/);
  });

  it('should send sourceMetaDataExternal=0 as fbp=0 in AT=20', async function () {
    const configParams = { params: { partner, sourceMetaDataExternal: 0, browserBlackList: detectBrowser() } };
    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const request = syncPixels()[0];

    expect(request.url).to.include('?at=20');
    expect(request.url).to.match(/&fbp=0(&|$)/);
  });

  it('should send sourceMetaDataExternal=0 instead of sourceMetaData in AT=39', async function () {
    const configParams = { params: { ...allConfigParams.params, sourceMetaDataExternal: 0 } };
    intentIqIdSubmodule.getId(configParams).callback(sinon.spy());
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.match(/&fbp=0(&|$)/);
    expect(request.url).to.not.include(`fbp=${translateMetadata(sourceMetaData)}`);
  });

  it('should send sourceMetaData in AT=39 if sourceMetaDataExternal is NaN', async function () {
    const configParams = { params: { ...allConfigParams.params, sourceMetaDataExternal: NaN } };
    intentIqIdSubmodule.getId(configParams).callback(sinon.spy());
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.include('?at=39');
    expect(request.url).to.match(new RegExp(`&fbp=${translateMetadata(sourceMetaData)}(&|$)`));
  });

  it('should store first party data under the silo key when siloEnabled is true', async function () {
    const configParams = { params: { ...allConfigParams.params, siloEnabled: true } };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const expectedKey = FIRST_PARTY_KEY + '_p_' + configParams.params.partner;
    const storedData = localStorage.getItem(expectedKey);
    const parsed = JSON.parse(storedData);

    expect(storedData).to.be.a('string');
    expect(localStorage.getItem(FIRST_PARTY_KEY)).to.be.null;
    expect(parsed).to.have.property('pcid');
  });

  it('should send siloEnabled value in the request', async function () {
    const callBackSpy = sinon.spy();
    const configParams = { params: { ...allConfigParams.params, siloEnabled: true } };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];

    expect(request.url).to.contain(`&japs=${configParams.params.siloEnabled}`);
  });

  it('should increment callCount when valid eids are returned', async function () {
    const firstPartyDataKey = '_iiq_fdata_' + partner;
    const partnerData = { callCount: 0, failCount: 0, noDataCounter: 0 };
    localStorage.setItem(firstPartyDataKey, JSON.stringify(partnerData));
    localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'abc', cttl: 9999999, group: 'with_iiq' }));

    const responseData = { data: { eids: ['abc'] }, ls: true };

    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    const callBackSpy = sinon.spy();
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];
    request.respond(200, responseHeader, JSON.stringify(responseData));

    const updatedData = JSON.parse(localStorage.getItem(firstPartyDataKey));
    expect(updatedData.callCount).to.equal(1);
  });

  it('should increment failCount when request fails', async function () {
    const firstPartyDataKey = '_iiq_fdata_' + partner;
    const partnerData = { callCount: 0, failCount: 0, noDataCounter: 0 };
    localStorage.setItem(firstPartyDataKey, JSON.stringify(partnerData));
    localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'abc', cttl: 9999999, group: 'with_iiq' }));

    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    const callBackSpy = sinon.spy();
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];
    request.respond(503, responseHeader, 'Service Unavailable');

    const updatedData = JSON.parse(localStorage.getItem(firstPartyDataKey));
    expect(updatedData.failCount).to.equal(1);
  });

  it('should increment noDataCounter when eids are empty', async function () {
    const firstPartyDataKey = '_iiq_fdata_' + partner;
    const partnerData = { callCount: 0, failCount: 0, noDataCounter: 0 };
    localStorage.setItem(firstPartyDataKey, JSON.stringify(partnerData));
    localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'abc', cttl: 9999999, group: 'with_iiq' }));

    const responseData = { data: { eids: [] }, ls: true };

    const submoduleCallback = intentIqIdSubmodule.getId(defaultConfigParams).callback;
    const callBackSpy = sinon.spy();
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];
    request.respond(200, responseHeader, JSON.stringify(responseData));

    const updatedData = JSON.parse(localStorage.getItem(firstPartyDataKey));
    expect(updatedData.noDataCounter).to.equal(1);
  });

  it('should send additional parameters in sync request due to configuration', async function () {
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        browserBlackList: 'chrome',
        additionalParams: [{
          parameterName: 'general',
          parameterValue: 'Lee',
          destination: [1, 0, 0]
        }]
      }
    };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();
    const syncRequest = syncPixels()[0];

    expect(syncRequest.url).to.include('general=Lee');
  });
  it('should send additionalParams in VR request', async function () {
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        additionalParams: [{
          parameterName: 'general',
          parameterValue: 'Lee',
          destination: [0, 1, 0]
        }]
      }
    };

    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const vrRequest = server.requests[0];

    expect(vrRequest.url).to.include('general=Lee');
  });

  it('should not send additionalParams in case it is not an array', async function () {
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        additionalParams: {
          parameterName: 'general',
          parameterValue: 'Lee',
          destination: [0, 1, 0]
        }
      }
    };

    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const vrRequest = server.requests[0];

    expect(vrRequest.url).not.to.include('general=');
  });

  it('should not send additionalParams in case request url is too long', async function () {
    const longValue = 'x'.repeat(5000000); // simulate long parameter
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        additionalParams: [{
          parameterName: 'general',
          parameterValue: longValue,
          destination: [0, 1, 0]
        }]
      }
    };

    const callBackSpy = sinon.spy();
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const vrRequest = server.requests[0];

    expect(vrRequest.url).not.to.include('general=');
  });

  it('should call groupChanged with "withoutIIQ" when terminationCause is 41', async function () {
    const groupChangedSpy = sinon.spy();
    const callBackSpy = sinon.spy();
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        groupChanged: groupChangedSpy
      }
    };

    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];
    request.respond(
      200,
      responseHeader,
      JSON.stringify({
        tc: 41,
        isOptedOut: false,
        data: { eids: [] }
      })
    );

    expect(callBackSpy.calledOnce).to.be.true;
    expect(groupChangedSpy.calledWith(WITHOUT_IIQ)).to.be.true;
  });

  it('should call groupChanged with "withIIQ" when terminationCause is NOT 41', async function () {
    const groupChangedSpy = sinon.spy();
    const callBackSpy = sinon.spy();
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        groupChanged: groupChangedSpy
      }
    };

    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();

    const request = server.requests[0];
    request.respond(
      200,
      responseHeader,
      JSON.stringify({
        tc: 35,
        isOptedOut: false,
        data: { eids: [] }
      })
    );

    expect(callBackSpy.calledOnce).to.be.true;
    expect(groupChangedSpy.calledWith(WITH_IIQ)).to.be.true;
  });

  it('should use group provided by partner', async function () {
    const groupChangedSpy = sinon.spy();
    const callBackSpy = sinon.spy();
    const usedGroup = 'B';
    const ABTestingConfigurationSource = 'group';
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        ABTestingConfigurationSource,
        group: usedGroup,
        groupChanged: groupChangedSpy
      }
    };

    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];
    request.respond(
      200,
      responseHeader,
      JSON.stringify({ pid: 'test_pid', data: 'test_personid', ls: true })
    );

    expect(request.url).to.contain(`abtg=${usedGroup}`);
    expect(request.url).to.contain(`ABTestingConfigurationSource=${ABTestingConfigurationSource}`);
    expect(request.url).to.contain(`testGroup=${usedGroup}`);
    expect(callBackSpy.calledOnce).to.be.true;
    expect(groupChangedSpy.calledWith(usedGroup)).to.be.true;
  });

  it('should NOT call groupChanged when the current browser is blacklisted', async function () {
    const groupChangedSpy = sinon.spy();
    const blk = detectBrowser();
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        browserBlackList: blk,
        groupChanged: groupChangedSpy
      }
    };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();

    expect(groupChangedSpy.called).to.be.false;
  });

  it('should not mark a test group on the sync pixel when the current browser is blacklisted', async function () {
    const blk = detectBrowser();
    const configParams = {
      params: {
        ...defaultConfigParams.params,
        browserBlackList: blk
      }
    };

    intentIqIdSubmodule.getId(configParams);
    await waitForClientHints();

    const pixelRequest = syncPixels()[0];
    expect(pixelRequest).to.exist;
    expect(pixelRequest.url).to.include('at=20');
    expect(pixelRequest.url).to.not.include('testGroup=');
    expect(pixelRequest.url).to.include('isInTestGroup=false');
  });

  it('should include testPercentage with configured abPercentage in AT=39 URL', async function () {
    const callBackSpy = sinon.spy();
    const configParams = {
      params: { ...defaultConfigParams.params, abPercentage: 70 }
    };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.contain('testPercentage=70');
  });

  it('should not include testPercentage in AT=39 URL when abPercentage is not configured', async function () {
    const callBackSpy = sinon.spy();
    const configParams = { params: { partner } };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.not.contain('testPercentage');
  });

  it('should include testPercentage=0 when abPercentage is explicitly 0 in AT=39 URL', async function () {
    const callBackSpy = sinon.spy();
    const configParams = {
      params: { ...defaultConfigParams.params, abPercentage: 0 }
    };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.contain('testPercentage=0');
  });

  it('should clamp abPercentage out of range in AT=39 URL', async function () {
    const callBackSpy = sinon.spy();
    const configParams = {
      params: { ...defaultConfigParams.params, abPercentage: 150 }
    };
    const submoduleCallback = intentIqIdSubmodule.getId(configParams).callback;
    submoduleCallback(callBackSpy);
    await waitForClientHints();
    const request = server.requests[0];

    expect(request.url).to.contain('testPercentage=100');
  });

  describe('partnerClientIdSource', function () {
    const sharedId = 'shared id/1';
    const sharedIdEid = { source: 'pubcid.org', uids: [{ id: sharedId, atype: 1 }] };
    const otherEid = { source: 'other.com', uids: [{ id: 'other-id', atype: 1 }] };
    const sourceConfig = (extra = {}) => ({ params: { partner, partnerClientIdSource: 'pubcid.org', ...extra } });
    let pbjs, originalGetEids, currentEids, unregisterRule;

    beforeEach(function () {
      pbjs = getGlobal();
      originalGetEids = pbjs.getUserIdsAsEids;
      currentEids = [otherEid, sharedIdEid];
      pbjs.getUserIdsAsEids = sinon.spy(() => currentEids);
    });

    afterEach(function () {
      unregisterRule?.();
      unregisterRule = undefined;
      if (originalGetEids) {
        pbjs.getUserIdsAsEids = originalGetEids;
      } else {
        delete pbjs.getUserIdsAsEids;
      }
    });

    async function requestUrl(config) {
      const submoduleCallback = intentIqIdSubmodule.getId(config).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      return server.requests[0].url;
    }

    it('sends the EID for that source as pcid with idtype 0 (first-party) by default', async function () {
      const url = await requestUrl(sourceConfig());
      expect(url).to.include('?at=39');
      expect(url).to.include(`&pcid=${encodeURIComponent(sharedId)}&idtype=0`);
    });

    it('reads the EIDs when the request is made, not when getId runs', async function () {
      currentEids = [];
      const submoduleCallback = intentIqIdSubmodule.getId(sourceConfig()).callback;
      currentEids = [sharedIdEid];
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      expect(server.requests[0].url).to.include(`&pcid=${encodeURIComponent(sharedId)}&idtype=0`);
    });

    it('sends the source ID again when IntentIQ storage has been cleared', async function () {
      const first = await requestUrl(sourceConfig());
      server.requests[0].respond(200, responseHeader, JSON.stringify({ ls: true, data: { eids: ['abc'] } }));
      await waitForClientHints();
      localStorage.clear();

      const submoduleCallback = intentIqIdSubmodule.getId(sourceConfig()).callback;
      submoduleCallback(sinon.spy());
      await waitForClientHints();
      const second = server.requests[1].url;

      const iiqpcid = (url) => new URL(url).searchParams.get('iiqpcid');
      expect(iiqpcid(second)).to.not.equal(iiqpcid(first));
      expect(second).to.include(`&pcid=${encodeURIComponent(sharedId)}&idtype=0`);
    });

    it('uses an explicit partnerClientIdType', async function () {
      const url = await requestUrl(sourceConfig({ partnerClientIdType: 4 }));
      expect(url).to.include(`&pcid=${encodeURIComponent(sharedId)}&idtype=4`);
    });

    it('prefers an explicit partnerClientId', async function () {
      const url = await requestUrl(sourceConfig({ partnerClientId: 'static', partnerClientIdType: 0 }));
      expect(url).to.include('&pcid=static&idtype=0');
      expect(url).to.not.include(encodeURIComponent(sharedId));
      expect(pbjs.getUserIdsAsEids.called).to.be.false;
    });

    it('sends no pcid when no EID for that source is available', async function () {
      currentEids = [otherEid];
      const url = await requestUrl(sourceConfig());
      expect(url).to.not.include('&pcid=');
      expect(url).to.not.include('&idtype=');
    });

    it('sends no pcid when the User ID module API is not available', async function () {
      delete pbjs.getUserIdsAsEids;
      const url = await requestUrl(sourceConfig());
      expect(url).to.not.include('&pcid=');
    });

    it('sends no pcid when EIDs may not be transmitted to IntentIQ', async function () {
      unregisterRule = registerActivityControl(ACTIVITY_TRANSMIT_EIDS, 'iiq test', (params) => {
        if (params[ACTIVITY_PARAM_COMPONENT_NAME] === 'intentIqId') return { allow: false };
      });
      const url = await requestUrl(sourceConfig());
      expect(url).to.not.include('&pcid=');
      expect(pbjs.getUserIdsAsEids.called).to.be.false;
    });

    it('ignores a source that is not a string, with a warning', async function () {
      const logWarnStub = sandbox.stub(utils, 'logWarn');
      const url = await requestUrl(sourceConfig({ partnerClientIdSource: 123 }));
      expect(url).to.not.include('&pcid=');
      expect(logWarnStub.calledWithMatch(sinon.match('partnerClientIdSource'))).to.be.true;
    });

    it('sends the source ID in the AT=20 pixel when client hints are already stored', async function () {
      localStorage.setItem(CLIENT_HINTS_KEY, 'STORED_CH');
      currentEids = [];
      intentIqIdSubmodule.getId(sourceConfig({ browserBlackList: 'chrome' }));
      currentEids = [sharedIdEid];
      await waitForClientHints();
      const request = syncPixels()[0];
      expect(request.url).to.include('?at=20');
      expect(request.url).to.include(`&pcid=${encodeURIComponent(sharedId)}&idtype=0`);
    });
  });
});
