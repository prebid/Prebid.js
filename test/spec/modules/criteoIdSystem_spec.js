import { criteoIdSubmodule, storage } from 'modules/criteoIdSystem.js';
import * as utils from 'src/utils.js';
import { gdprDataHandler, uspDataHandler, gppDataHandler } from '../../../src/adapterManager.js';
import { server } from '../../mocks/xhr.js';
import { attachIdSystem } from '../../../modules/userId/index.js';
import { createEidsArray } from '../../../modules/userId/eids.js';
import { expect } from 'chai/index.mjs';
import * as refererDetection from '../../../src/refererDetection.js';
import { config } from '../../../src/config.js';

const pastDateString = new Date(0).toString();

function wrapCriteoId(value, depth) {
  let wrappedValue = value;

  for (let i = 0; i < depth; i++) {
    wrappedValue = JSON.stringify({ criteoId: wrappedValue });
  }

  return wrappedValue;
}

describe('CriteoId module', function () {
  const cookiesMaxAge = 13 * 30 * 24 * 60 * 60 * 1000;

  const nowTimestamp = new Date().getTime();
  // the module computes the expiry when it writes, from utils.timestamp() (stubbed below)
  const expirationTs = new Date(nowTimestamp + cookiesMaxAge).toString();

  let getCookieStub;
  let setCookieStub;
  let getLocalStorageStub;
  let setLocalStorageStub;
  let removeFromLocalStorageStub;
  let cookiesAreEnabledStub;
  let localStorageIsEnabledStub;
  let timeStampStub;
  let parseUrlStub;
  let triggerPixelStub;
  let gdprConsentDataStub;
  let uspConsentDataStub;
  let gppConsentDataStub;

  beforeEach(function (done) {
    getCookieStub = sinon.stub(storage, 'getCookie');
    setCookieStub = sinon.stub(storage, 'setCookie');
    getLocalStorageStub = sinon.stub(storage, 'getDataFromLocalStorage');
    setLocalStorageStub = sinon.stub(storage, 'setDataInLocalStorage');
    removeFromLocalStorageStub = sinon.stub(storage, 'removeDataFromLocalStorage');
    cookiesAreEnabledStub = sinon.stub(storage, 'cookiesAreEnabled').returns(true);
    localStorageIsEnabledStub = sinon.stub(storage, 'localStorageIsEnabled').returns(true);
    timeStampStub = sinon.stub(utils, 'timestamp').returns(nowTimestamp);
    parseUrlStub = sinon.stub(utils, 'parseUrl').returns({ protocol: 'https', hostname: 'testdev.com' });
    triggerPixelStub = sinon.stub(utils, 'triggerPixel');
    gdprConsentDataStub = sinon.stub(gdprDataHandler, 'getConsentData');
    uspConsentDataStub = sinon.stub(uspDataHandler, 'getConsentData');
    gppConsentDataStub = sinon.stub(gppDataHandler, 'getConsentData');
    done();
  });

  afterEach(function () {
    getCookieStub.restore();
    setCookieStub.restore();
    getLocalStorageStub.restore();
    setLocalStorageStub.restore();
    removeFromLocalStorageStub.restore();
    cookiesAreEnabledStub.restore();
    localStorageIsEnabledStub.restore();
    timeStampStub.restore();
    triggerPixelStub.restore();
    parseUrlStub.restore();
    gdprConsentDataStub.restore();
    uspConsentDataStub.restore();
    gppConsentDataStub.restore();
  });

  const storageTestCases = [
    { submoduleConfig: undefined, cookie: 'bidId', localStorage: 'bidId2', expected: 'bidId' },
    { submoduleConfig: undefined, cookie: 'bidId', localStorage: undefined, expected: 'bidId' },
    { submoduleConfig: undefined, cookie: undefined, localStorage: 'bidId', expected: 'bidId' },
    { submoduleConfig: undefined, cookie: undefined, localStorage: undefined, expected: undefined },
    { submoduleConfig: { storage: { type: 'cookie' } }, cookie: 'bidId', localStorage: 'bidId2', expected: 'bidId' },
    { submoduleConfig: { storage: { type: 'cookie' } }, cookie: undefined, localStorage: 'bidId2', expected: undefined },
    { submoduleConfig: { storage: { type: 'html5' } }, cookie: 'bidId', localStorage: 'bidId2', expected: 'bidId2' },
    { submoduleConfig: { storage: { type: 'html5' } }, cookie: 'bidId', localStorage: undefined, expected: undefined },
    { submoduleConfig: undefined, cookie: '{"criteoId":"bidId"}', localStorage: undefined, expected: 'bidId' },
    { submoduleConfig: undefined, cookie: '{"criteoId":"{\\"criteoId\\":\\"bidId\\"}"}', localStorage: undefined, expected: 'bidId' },
    { submoduleConfig: undefined, cookie: wrapCriteoId('bidId', 11), localStorage: undefined, expected: 'bidId' },
    { submoduleConfig: { storage: { type: 'html5' } }, cookie: 'bidId', localStorage: { criteoId: 'bidId2' }, expected: 'bidId2' },
  ];

  storageTestCases.forEach(testCase => it('getId() should return the user id depending on the storage type enabled and the data available', function () {
    getCookieStub.withArgs('cto_bidid').returns(testCase.cookie);
    getLocalStorageStub.withArgs('cto_bidid').returns(testCase.localStorage);

    const result = criteoIdSubmodule.getId(testCase.submoduleConfig);
    expect(result.id).to.equal(testCase.expected);
    expect(result.callback).to.be.a('function');
  }));

  it('decode() should return the bidId when it exists in local storages', function () {
    const id = criteoIdSubmodule.decode('testDecode');
    expect(id).to.deep.equal({ criteoId: 'testDecode' });
  });

  it('decode() should unwrap serialized bidId values', function () {
    const id = criteoIdSubmodule.decode('{"criteoId":"rawBidId"}');
    expect(id).to.deep.equal({ criteoId: 'rawBidId' });
  });

  it('decode() should unwrap deeply nested serialized bidId values', function () {
    const id = criteoIdSubmodule.decode(wrapCriteoId('rawBidId', 11));
    expect(id).to.deep.equal({ criteoId: 'rawBidId' });
  });

  it('decode() should not throw on invalid serialized bidId values', function () {
    const id = criteoIdSubmodule.decode('{"criteoId":');
    expect(id).to.deep.equal({ criteoId: '{"criteoId":' });
  });

  it('should call user sync url with the right params', function () {
    getCookieStub.withArgs('cto_bundle').returns('bundle');
    getCookieStub.withArgs('cto_dna_bundle').returns('info');
    window.criteo_pubtag = {};

    const callBackSpy = sinon.spy();
    const result = criteoIdSubmodule.getId();
    result.callback(callBackSpy);

    const expectedUrl = `https://gum.criteo.com/sid/json?origin=prebid&topUrl=https%3A%2F%2Ftestdev.com%2F&domain=testdev.com&bundle=bundle&info=info&cw=1&pbt=1&lsw=1`;

    const request = server.requests[0];
    expect(request.url).to.be.eq(expectedUrl);

    request.respond(
      200,
      { 'Content-Type': 'application/json' },
      JSON.stringify({})
    );
    expect(callBackSpy.calledOnce).to.be.true;
  });

  [
    ['no storage', undefined, true, true],
    ['cookie', { storage: { type: 'cookie', name: 'criteoId' } }, true, false],
    ['html5', { storage: { type: 'html5', name: 'criteoId' } }, false, true],
    ['cookie&html5', { storage: { type: 'cookie&html5', name: 'criteoId' } }, true, true],
    ['html5&cookie', { storage: { type: 'html5&cookie', name: 'criteoId' } }, true, true],
  ].forEach(([desc, submoduleConfig, cw, lsw]) => it(`should tell Criteo which storages it can write with ${desc}`, function () {
    criteoIdSubmodule.getId(submoduleConfig).callback(sinon.spy());
    const params = new URL(server.requests[0].url).searchParams;
    expect(params.get('cw')).to.equal(cw ? '1' : null);
    expect(params.get('lsw')).to.equal(lsw ? '1' : null);
  }));

  it('should take the domain from refererInfo.frameLocation', function () {
    const getRefererInfo = refererDetection.getRefererInfo;
    const refererStub = sinon.stub(refererDetection, 'getRefererInfo').callsFake((params) => ({
      ...getRefererInfo(params),
      page: 'https://page.example/article',
      frameLocation: 'https://frame.example/iframe.html'
    }));
    try {
      criteoIdSubmodule.getId().callback(sinon.spy());
      expect(parseUrlStub.calledWith('https://page.example/article')).to.be.true;
      expect(parseUrlStub.calledWith('https://frame.example/iframe.html')).to.be.true;
    } finally {
      refererStub.restore();
    }
  });

  it('should send no domain when refererInfo.frameLocation is null', function () {
    const getRefererInfo = refererDetection.getRefererInfo;
    const refererStub = sinon.stub(refererDetection, 'getRefererInfo').callsFake((params) => ({
      ...getRefererInfo(params),
      frameLocation: null
    }));
    try {
      criteoIdSubmodule.getId().callback(sinon.spy());
      expect(parseUrlStub.calledWith(null)).to.be.false;
      expect(new URL(server.requests[0].url).searchParams.has('domain')).to.be.false;
    } finally {
      refererStub.restore();
    }
  });

  it('should read only the origin of the frame location when transmitPageDetail is denied', function () {
    config.setConfig({ pageDetail: { reduce: true } });
    try {
      criteoIdSubmodule.getId().callback(sinon.spy());
      const parsed = parseUrlStub.getCalls().map(call => call.args[0]);
      expect(parsed).to.not.include(window.location.href);
      expect(parsed).to.include(`${window.location.origin}/`);
    } finally {
      config.setConfig({ pageDetail: { reduce: false } });
    }
  });

  const responses = [
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: 'bundle', bidId: 'bidId', acwsUrl: 'acwsUrl' },
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: 'bundle', bidId: undefined, acwsUrl: 'acwsUrl' },
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: 'bundle', bidId: 'bidId', acwsUrl: undefined },
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: undefined, bidId: 'bidId', acwsUrl: 'acwsUrl' },
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: 'bundle', bidId: undefined, acwsUrl: undefined },
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: undefined, bidId: 'bidId', acwsUrl: undefined },
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: undefined, bidId: undefined, acwsUrl: 'acwsUrl' },
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: undefined, bidId: undefined, acwsUrl: ['acwsUrl', 'acwsUrl2'] },
    { submoduleConfig: undefined, shouldWriteCookie: true, shouldWriteLocalStorage: true, bundle: undefined, bidId: undefined, acwsUrl: undefined },
    { submoduleConfig: { storage: { type: 'cookie' } }, shouldWriteCookie: true, shouldWriteLocalStorage: false, bundle: 'bundle', bidId: 'bidId', acwsUrl: undefined },
    { submoduleConfig: { storage: { type: 'html5' } }, shouldWriteCookie: false, shouldWriteLocalStorage: true, bundle: 'bundle', bidId: 'bidId', acwsUrl: undefined },
  ];

  responses.forEach(response => describe('test user sync response behavior', function () {
    it('should save bidId if it exists', function () {
      const result = criteoIdSubmodule.getId(response.submoduleConfig);
      result.callback((id) => {
        expect(id).to.equal(response.bidId);
      });

      const request = server.requests[0];
      request.respond(
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(response)
      );

      if (response.acwsUrl) {
        expect(triggerPixelStub.called).to.be.true;
        expect(setCookieStub.calledWith('cto_bundle')).to.be.false;
        expect(setLocalStorageStub.calledWith('cto_bundle')).to.be.false;
      } else if (response.bundle) {
        if (response.shouldWriteCookie) {
          expect(setCookieStub.calledWith('cto_bundle', response.bundle, expirationTs, null, '.com')).to.be.true;
          expect(setCookieStub.calledWith('cto_bundle', response.bundle, expirationTs, null, '.testdev.com')).to.be.true;
        } else {
          expect(setCookieStub.calledWith('cto_bundle', response.bundle, expirationTs, null, '.com')).to.be.false;
          expect(setCookieStub.calledWith('cto_bundle', response.bundle, expirationTs, null, '.testdev.com')).to.be.false;
        }

        if (response.shouldWriteLocalStorage) {
          expect(setLocalStorageStub.calledWith('cto_bundle', response.bundle)).to.be.true;
        } else {
          expect(setLocalStorageStub.calledWith('cto_bundle', response.bundle)).to.be.false;
        }
        expect(triggerPixelStub.called).to.be.false;
      }

      if (response.bidId) {
        if (response.shouldWriteCookie) {
          expect(setCookieStub.calledWith('cto_bidid', response.bidId, expirationTs, null, '.com')).to.be.true;
          expect(setCookieStub.calledWith('cto_bidid', response.bidId, expirationTs, null, '.testdev.com')).to.be.true;
        } else {
          expect(setCookieStub.calledWith('cto_bidid', response.bidId, expirationTs, null, '.com')).to.be.false;
          expect(setCookieStub.calledWith('cto_bidid', response.bidId, expirationTs, null, '.testdev.com')).to.be.false;
        }
        if (response.shouldWriteLocalStorage) {
          expect(setLocalStorageStub.calledWith('cto_bidid', response.bidId)).to.be.true;
        } else {
          expect(setLocalStorageStub.calledWith('cto_bidid', response.bidId)).to.be.false;
        }
      } else {
        expect(setCookieStub.calledWith('cto_bidid', '', pastDateString, null, '.com')).to.be.true;
        expect(setCookieStub.calledWith('cto_bidid', '', pastDateString, null, '.testdev.com')).to.be.true;
        expect(removeFromLocalStorageStub.calledWith('cto_bidid')).to.be.true;
      }
    });
  }));

  describe('storage.serverSet', function () {
    const BID_ID = 'stored-bid-id';
    const BUNDLE = 'stored-bundle';
    const SERVER_SET = { storage: { type: 'cookie', name: 'criteoId', serverSet: true } };

    function newHandle() {
      return { get: sinon.stub(), manage: sinon.spy(), set: sinon.spy(), touch: sinon.spy(), remove: sinon.spy() };
    }

    function sync(submoduleConfig, response, handle = newHandle()) {
      const callback = sinon.spy();
      criteoIdSubmodule.getId(submoduleConfig, undefined, undefined, handle).callback(callback);
      server.requests[0].respond(200, { 'Content-Type': 'application/json' }, JSON.stringify(response));
      return callback;
    }

    function storeCookies(bidId, bundle) {
      getCookieStub.withArgs('cto_bidid').returns(bidId);
      getCookieStub.withArgs('cto_bundle').returns(bundle);
    }

    function cookieWritesOf(key) {
      return setCookieStub.getCalls().filter(call => call.args[0] === key);
    }

    describe('when true', function () {
      it('should not rewrite cto_bidid or cto_bundle cookies that already hold the values', function () {
        storeCookies(BID_ID, BUNDLE);
        const callback = sync(SERVER_SET, { bidId: BID_ID, bundle: BUNDLE });
        expect(cookieWritesOf('cto_bidid')).to.have.length(0);
        expect(cookieWritesOf('cto_bundle')).to.have.length(0);
        sinon.assert.calledWith(callback, BID_ID);
      });

      it('should write changed values', function () {
        storeCookies('old-bid-id', 'old-bundle');
        sync(SERVER_SET, { bidId: BID_ID, bundle: BUNDLE });
        expect(setCookieStub.calledWith('cto_bidid', BID_ID, expirationTs, null, '.testdev.com')).to.be.true;
        expect(setCookieStub.calledWith('cto_bundle', BUNDLE, expirationTs, null, '.testdev.com')).to.be.true;
      });

      it('should write values when no cookie is stored', function () {
        sync(SERVER_SET, { bidId: BID_ID, bundle: BUNDLE });
        expect(setCookieStub.calledWith('cto_bidid', BID_ID, expirationTs, null, '.testdev.com')).to.be.true;
        expect(setCookieStub.calledWith('cto_bundle', BUNDLE, expirationTs, null, '.testdev.com')).to.be.true;
      });

      it('should replace a cookie that cannot be decoded', function () {
        ['cto_bidid', 'cto_bundle'].forEach(key => {
          getCookieStub.withArgs(key)
            .onFirstCall().returns(null)
            .onSecondCall().throws(new URIError('URI malformed'));
        });
        sync(SERVER_SET, { bidId: BID_ID, bundle: BUNDLE });
        expect(setCookieStub.calledWith('cto_bidid', BID_ID, expirationTs, null, '.com')).to.be.true;
        expect(setCookieStub.calledWith('cto_bundle', BUNDLE, expirationTs, null, '.com')).to.be.true;
      });

      it('should still write localStorage', function () {
        storeCookies(BID_ID, BUNDLE);
        sync({ storage: { ...SERVER_SET.storage, type: 'cookie&html5' } }, { bidId: BID_ID, bundle: BUNDLE });
        expect(cookieWritesOf('cto_bidid')).to.have.length(0);
        expect(cookieWritesOf('cto_bundle')).to.have.length(0);
        sinon.assert.calledWith(setLocalStorageStub, 'cto_bidid', BID_ID);
        sinon.assert.calledWith(setLocalStorageStub, 'cto_bundle', BUNDLE);
      });

      it('should still delete cto_bidid when the response has no bidId', function () {
        storeCookies(BID_ID, BUNDLE);
        const callback = sync(SERVER_SET, { bundle: BUNDLE });
        expect(setCookieStub.calledWith('cto_bidid', '', pastDateString, null, '.com')).to.be.true;
        expect(cookieWritesOf('cto_bundle')).to.have.length(0);
        sinon.assert.calledWithExactly(callback);
      });

      it('should leave cto_bundle to acwsUrl when the response has one', function () {
        storeCookies(BID_ID, BUNDLE);
        sync(SERVER_SET, { bidId: BID_ID, bundle: 'new-bundle', acwsUrl: 'acwsUrl' });
        sinon.assert.calledWith(triggerPixelStub, 'acwsUrl');
        expect(cookieWritesOf('cto_bundle')).to.have.length(0);
      });

      it('should manage storage, so that the User ID module keeps no copy and calls getId on every page view', function () {
        const handle = newHandle();
        criteoIdSubmodule.getId(SERVER_SET, undefined, undefined, handle);
        sinon.assert.calledOnce(handle.manage);
        sinon.assert.notCalled(handle.set);
      });

      it('should remove a copy the User ID module stored before, when it calls getId', function () {
        const handle = newHandle();
        handle.get.returns(BID_ID);
        criteoIdSubmodule.getId(SERVER_SET, undefined, BID_ID, handle);
        sinon.assert.calledOnce(handle.remove);
        sinon.assert.notCalled(handle.set);
      });

      ['cto_bidid', 'cto_bundle'].forEach(name => it(`should leave ${name} alone when the User ID module stores its copy there too`, function () {
        const config = { storage: { ...SERVER_SET.storage, name } };
        const handle = newHandle();
        handle.get.returns(BID_ID);
        criteoIdSubmodule.getId(config, undefined, BID_ID, handle);
        expect(criteoIdSubmodule.extendId(config, undefined, BID_ID, handle)).to.be.undefined;
        sinon.assert.notCalled(handle.remove);
        sinon.assert.calledOnce(handle.manage);
      }));

      it('should report the stored ID when the sync fails', function () {
        storeCookies(BID_ID, BUNDLE);
        const callback = sinon.spy();
        criteoIdSubmodule.getId(SERVER_SET, undefined, undefined, newHandle()).callback(callback);
        server.requests[0].respond(500, {}, '');
        sinon.assert.calledWith(callback, BID_ID);
      });

      it('should report the stored ID when the sync response is not JSON', function () {
        storeCookies(BID_ID, BUNDLE);
        const callback = sinon.spy();
        criteoIdSubmodule.getId(SERVER_SET, undefined, undefined, newHandle()).callback(callback);
        server.requests[0].respond(200, { 'Content-Type': 'application/json' }, 'not json');
        sinon.assert.calledWith(callback, BID_ID);
      });

      it('should remove a copy the User ID module stored before, without a request', function () {
        const handle = newHandle();
        const result = criteoIdSubmodule.extendId(SERVER_SET, undefined, BID_ID, handle);
        sinon.assert.calledOnce(handle.remove);
        expect(result).to.eql({ id: BID_ID });
        expect(server.requests).to.have.length(0);
      });
    });

    [
      ['not set', { storage: { type: 'cookie', name: 'criteoId' } }],
      ['not true', { storage: { type: 'cookie', name: 'criteoId', serverSet: 'true' } }],
      ['there is no storage config', undefined],
    ].forEach(([desc, submoduleConfig]) => {
      it(`should rewrite unchanged cookies when ${desc}`, function () {
        storeCookies(BID_ID, BUNDLE);
        const handle = newHandle();
        sync(submoduleConfig, { bidId: BID_ID, bundle: BUNDLE }, handle);
        expect(cookieWritesOf('cto_bidid').map(call => call.args[1])).to.eql([BID_ID]);
        expect(cookieWritesOf('cto_bundle').map(call => call.args[1])).to.eql([BUNDLE]);
        sinon.assert.notCalled(handle.manage);
      });

      it(`should leave the User ID module's copy alone when ${desc}`, function () {
        const handle = newHandle();
        expect(criteoIdSubmodule.extendId(submoduleConfig, undefined, BID_ID, handle)).to.be.undefined;
        sinon.assert.notCalled(handle.remove);
      });
    });
  });

  const gdprConsentTestCases = [
    { consentData: { gdprApplies: true, consentString: 'expectedConsentString' }, expectedGdprConsent: 'expectedConsentString', expectedGdpr: '1' },
    { consentData: { gdprApplies: false, consentString: 'expectedConsentString' }, expectedGdprConsent: 'expectedConsentString', expectedGdpr: '0' },
    { consentData: { gdprApplies: true, consentString: undefined }, expectedGdprConsent: undefined, expectedGdpr: '1' },
    { consentData: { gdprApplies: 'oui', consentString: 'expectedConsentString' }, expectedGdprConsent: 'expectedConsentString', expectedGdpr: '0' },
    { consentData: undefined, expectedGdprConsent: undefined, expectedGdpr: undefined }
  ];

  it('should call sync pixels if request by backend', function () {
    const result = criteoIdSubmodule.getId();
    result.callback((id) => {

    });

    const response = {
      pixels: [
        {
          pixelUrl: 'pixelUrlWithBundle',
          writeBundleInStorage: true,
          bundlePropertyName: 'abc',
          storageKeyName: 'cto_pixel_test'
        },
        {
          pixelUrl: 'pixelUrl'
        }
      ]
    };

    server.requests[0].respond(
      200,
      { 'Content-Type': 'application/json' },
      JSON.stringify(response)
    );

    server.requests[1].respond(
      200,
      { 'Content-Type': 'application/json' },
      JSON.stringify({
        abc: 'ok'
      })
    );

    expect(triggerPixelStub.called).to.be.true;
    expect(setCookieStub.calledWith('cto_pixel_test', 'ok', expirationTs, null, '.com')).to.be.true;
    expect(setCookieStub.calledWith('cto_pixel_test', 'ok', expirationTs, null, '.testdev.com')).to.be.true;
    expect(setLocalStorageStub.calledWith('cto_pixel_test', 'ok')).to.be.true;
  });

  ['', 'not json', '"a string"', 'null'].forEach(body => it(`should not throw on a sync response that is not a JSON object (${JSON.stringify(body)})`, function () {
    const callback = sinon.spy();
    criteoIdSubmodule.getId().callback(callback);

    expect(() => server.requests[0].respond(200, { 'Content-Type': 'application/json' }, body)).to.not.throw();

    expect(callback.calledOnce).to.be.true;
    expect(callback.firstCall.args[0]).to.be.undefined;
    expect(setCookieStub.calledWith('cto_bidid')).to.be.false;
    expect(removeFromLocalStorageStub.calledWith('cto_bidid')).to.be.false;
    expect(triggerPixelStub.called).to.be.false;
  }));

  ['not json', '"a string"', 'null'].forEach(body => it(`should log and store nothing on a sync pixel response that is not a JSON object (${JSON.stringify(body)})`, function () {
    const logErrorStub = sinon.stub(utils, 'logError');
    try {
      criteoIdSubmodule.getId().callback(() => {});

      server.requests[0].respond(
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify({ pixels: [{ pixelUrl: 'pixelUrlWithBundle', writeBundleInStorage: true, bundlePropertyName: 'abc', storageKeyName: 'cto_pixel_test' }] })
      );
      server.requests[1].respond(200, { 'Content-Type': 'application/json' }, body);

      expect(logErrorStub.calledWithMatch(/invalid sync pixel response/)).to.be.true;
      expect(setCookieStub.calledWith('cto_pixel_test')).to.be.false;
      expect(setLocalStorageStub.calledWith('cto_pixel_test')).to.be.false;
    } finally {
      logErrorStub.restore();
    }
  }));

  it('should call sync pixels and use error handler', function () {
    const result = criteoIdSubmodule.getId();
    result.callback((id) => {
    });

    const response = {
      pixels: [
        {
          pixelUrl: 'pixelUrlWithBundle',
          writeBundleInStorage: true,
          bundlePropertyName: 'abc',
          storageKeyName: 'cto_pixel_test'
        }
      ]
    };

    server.requests[0].respond(
      200,
      { 'Content-Type': 'application/json' },
      JSON.stringify(response)
    );

    server.requests[1].respond(
      500,
      { 'Content-Type': 'application/json' },
      JSON.stringify({
        abc: 'ok'
      })
    );

    expect(triggerPixelStub.called).to.be.false;
    expect(setCookieStub.calledWith('cto_pixel_test', 'ok', expirationTs, null, '.com')).to.be.false;
    expect(setCookieStub.calledWith('cto_pixel_test', 'ok', expirationTs, null, '.testdev.com')).to.be.false;
    expect(setLocalStorageStub.calledWith('cto_pixel_test', 'ok')).to.be.false;
  });

  gdprConsentTestCases.forEach(testCase => it('should call user sync url with the gdprConsent', function () {
    const callBackSpy = sinon.spy();

    gdprConsentDataStub.returns(testCase.consentData);

    const result = criteoIdSubmodule.getId(undefined);
    result.callback(callBackSpy);

    const request = server.requests[0];

    if (testCase.expectedGdprConsent) {
      expect(request.url).to.have.string(`gdprString=${testCase.expectedGdprConsent}`);
    } else {
      expect(request.url).to.not.have.string('gdprString=');
    }

    if (testCase.expectedGdpr) {
      expect(request.url).to.have.string(`gdpr=${testCase.expectedGdpr}`);
    } else {
      expect(request.url).to.not.have.string('gdpr=');
    }

    request.respond(
      200,
      { 'Content-Type': 'application/json' },
      JSON.stringify({})
    );

    expect(callBackSpy.calledOnce).to.be.true;
  }));

  [undefined, 'abc'].forEach(usPrivacy => it('should call user sync url with the us privacy string', function () {
    const callBackSpy = sinon.spy();

    uspConsentDataStub.returns(usPrivacy);

    const result = criteoIdSubmodule.getId(undefined);
    result.callback(callBackSpy);

    const request = server.requests[0];

    if (usPrivacy) {
      expect(request.url).to.have.string(`us_privacy=${usPrivacy}`);
    } else {
      expect(request.url).to.not.have.string('us_privacy=');
    }

    request.respond(
      200,
      { 'Content-Type': 'application/json' },
      JSON.stringify({})
    );

    expect(callBackSpy.calledOnce).to.be.true;
  }));

  [
    {
      consentData: {
        gppString: 'abc',
        applicableSections: [1]
      },
      expectedGpp: 'abc',
      expectedGppSid: '1'
    },
    {
      consentData: undefined,
      expectedGpp: undefined,
      expectedGppSid: undefined
    }
  ].forEach(testCase => it('should call user sync url with the gpp string', function () {
    const callBackSpy = sinon.spy();

    gppConsentDataStub.returns(testCase.consentData);

    const result = criteoIdSubmodule.getId(undefined);
    result.callback(callBackSpy);

    const request = server.requests[0];

    if (testCase.expectedGpp) {
      expect(request.url).to.have.string(`gpp=${testCase.expectedGpp}`);
    } else {
      expect(request.url).to.not.have.string('gpp=');
    }

    if (testCase.expectedGppSid) {
      expect(request.url).to.have.string(`gpp_sid=${testCase.expectedGppSid}`);
    } else {
      expect(request.url).to.not.have.string('gpp_sid=');
    }

    request.respond(
      200,
      { 'Content-Type': 'application/json' },
      JSON.stringify({})
    );

    expect(callBackSpy.calledOnce).to.be.true;
  }));
  describe('eid', () => {
    before(() => {
      attachIdSystem(criteoIdSubmodule);
    });
    it('criteo', function() {
      const userId = {
        criteoId: 'some-random-id-value'
      };
      const newEids = createEidsArray(userId);
      expect(newEids.length).to.equal(1);
      expect(newEids[0]).to.deep.equal({
        source: 'criteo.com',
        uids: [{ id: 'some-random-id-value', atype: 1 }]
      });
    });
  });
});
