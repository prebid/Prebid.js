import {
  apiSuccessProcess,
  callImuidApi,
  cookieKey,
  getApiCallback,
  getApiUrl,
  getLocalData,
  imuIdSubmodule,
  storage,
  storageKey,
  storagePpKey
} from 'modules/imuIdSystem.js';

import * as utils from 'src/utils.js';
import { getUnredactedRefererInfo } from 'src/refererDetection.js';
import { attachIdSystem } from '../../../modules/userId/index.js';
import { createEidsArray } from '../../../modules/userId/eids.js';
import { expect } from 'chai/index.mjs';

describe('imuId module', function () {
  // let setLocalStorageStub;
  let getLocalStorageStub;
  let getCookieStub;
  // let ajaxBuilderStub;

  beforeEach(function (done) {
    // setLocalStorageStub = sinon.stub(storage, 'setDataInLocalStorage');
    getLocalStorageStub = sinon.stub(storage, 'getDataFromLocalStorage');
    getCookieStub = sinon.stub(storage, 'getCookie');
    // ajaxBuilderStub = sinon.stub(ajaxLib, 'ajaxBuilder').callsFake(mockResponse('{}'));
    done();
  });

  afterEach(function () {
    getLocalStorageStub.restore();
    getCookieStub.restore();
    // ajaxBuilderStub.restore();
  });

  const storageTestCasesForEmpty = [
    undefined,
    null,
    ''
  ];

  const configParamTestCase = {
    params: {
      cid: 5126
    }
  };

  describe('getId()', function () {
    it('should return the uid when it exists in local storages', function () {
      getLocalStorageStub.withArgs(storageKey).returns('testUid');
      getLocalStorageStub.withArgs(storagePpKey).returns('testPpid');
      const id = imuIdSubmodule.getId(configParamTestCase);
      expect(id).to.be.deep.equal({
        id: {
          imuid: 'testUid',
          imppid: 'testPpid'
        }
      });
    });

    storageTestCasesForEmpty.forEach(testCase => it('should return the callback when it not exists in local storages', function () {
      getLocalStorageStub.withArgs(storageKey).returns(testCase);
      getLocalStorageStub.withArgs(storagePpKey).returns(testCase);
      const id = imuIdSubmodule.getId(configParamTestCase);
      expect(id).have.all.keys('callback');
    }));

    it('should return "undefined" when empty param', function () {
      const id = imuIdSubmodule.getId();
      expect(id).to.be.deep.equal(undefined);
    });

    it('should return the callback when it not exists in local storages (and has vid)', function () {
      getCookieStub.withArgs(cookieKey).returns('test');
      const id = imuIdSubmodule.getId(configParamTestCase);
      expect(id).have.all.keys('callback');
    });
  });

  describe('getApiUrl()', function () {
    // the page's referrer: empty where the tests usually run, but not on every browser (a BrowserStack device)
    const ref = () => '&ref=' + encodeURIComponent(getUnredactedRefererInfo().ref || '');

    it('should return default url when cid only', function () {
      const url = getApiUrl(5126);
      expect(url).to.be.match(/^https:\/\/ups.im-apps.net\/5126\/pid\?page=.+&ref=/);
      expect(url.endsWith(ref())).to.equal(true);
    });

    it('should return param url when set url', function () {
      const url = getApiUrl(5126, 'testurl');
      expect(url).to.be.match(/^testurl\?cid=5126&page=.+&ref=/);
      expect(url.endsWith(ref())).to.equal(true);
    });
  });

  describe('decode()', function () {
    it('should return the uid when it exists in local storages', function () {
      const id = imuIdSubmodule.decode({
        imppid: 'imppid-value-imppid-value-imppid-value',
        imuid: 'testDecodeImPpid'
      });
      expect(id).to.be.deep.equal({
        imppid: 'imppid-value-imppid-value-imppid-value',
        imuid: 'testDecodeImPpid'
      });
    });

    it('should return the undefined when decode id is not "string"', function () {
      const id = imuIdSubmodule.decode(1);
      expect(id).to.equal(undefined);
    });
  });

  describe('getLocalData()', function () {
    it('always have the same key', function () {
      getLocalStorageStub.withArgs(storageKey).returns('testid');
      getLocalStorageStub.withArgs(storagePpKey).returns('imppid-value-imppid-value-imppid-value');
      getCookieStub.withArgs(cookieKey).returns('testvid');
      getLocalStorageStub.withArgs(`${storageKey}_mt`).returns(new Date(utils.timestamp()).toUTCString());
      const localData = getLocalData();
      expect(localData).to.be.deep.equal({
        id: 'testid',
        ppid: 'imppid-value-imppid-value-imppid-value',
        vid: 'testvid',
        expired: false
      });
    });

    it('should return expired is true', function () {
      getLocalStorageStub.withArgs(`${storageKey}_mt`).returns(0);
      const localData = getLocalData();
      expect(localData).to.be.deep.equal({
        id: undefined,
        ppid: undefined,
        vid: undefined,
        expired: true
      });
    });
  });

  describe('apiSuccessProcess()', function () {
    it('should return the undefined when success response', function () {
      const res = apiSuccessProcess({
        uid: 'test',
        ppid: 'imppid-value-imppid-value-imppid-value',
        vid: 'test'
      });
      expect(res).to.equal(undefined);
    });

    it('should return the undefined when empty response', function () {
      const res = apiSuccessProcess();
      expect(res).to.equal(undefined);
    });

    it('should return the undefined when error response', function () {
      const res = apiSuccessProcess({
        error: 'error response'
      });
      expect(res).to.equal(undefined);
    });
  });

  describe('callImuidApi()', function () {
    it('should return function when set url', function () {
      const res = callImuidApi(getApiUrl(5126));
      expect(res).to.exist.and.to.be.a('function');
    });
  });

  describe('getApiCallback()', function () {
    it('should return success and error functions', function () {
      const res = getApiCallback();
      expect(res.success).to.exist.and.to.be.a('function');
      expect(res.error).to.exist.and.to.be.a('function');
    });

    it('should return "undefined" success', function () {
      const res = getApiCallback(function(uid) { return uid; });
      expect(res.success('{"uid": "testid"}')).to.equal(undefined);
      expect(res.error()).to.equal(undefined);
    });

    it('should return "undefined" catch error response', function () {
      const res = getApiCallback(function(uid) { return uid; });
      expect(res.success('error response')).to.equal(undefined);
    });
  });
  describe('eid', () => {
    before(() => {
      attachIdSystem(imuIdSubmodule);
    });
    it('should return the correct EID schema with imuid', function() {
      const userId = {
        imuid: 'testimuid'
      };
      const newEids = createEidsArray(userId);
      expect(newEids.length).to.equal(1);
      expect(newEids[0]).to.deep.equal({
        source: 'intimatemerger.com',
        uids: [{
          id: 'testimuid',
          atype: 1
        }]
      });
    });

    it('should return the correct EID schema with imppid', function() {
      const userId = {
        imppid: 'imppid-value-imppid-value-imppid-value'
      };
      const newEids = createEidsArray(userId);
      expect(newEids.length).to.equal(1);
      expect(newEids[0]).to.deep.equal({
        source: 'ppid.intimatemerger.com',
        uids: [{
          id: 'imppid-value-imppid-value-imppid-value',
          atype: 1
        }]
      });
    });
  });
});
