import { expect } from 'chai';
import sinon from 'sinon';
import 'src/ajax.js';
import * as gptUtils from 'libraries/gptUtils/gptUtils.js';
import * as refererDetection from 'src/refererDetection.js';
import { config } from 'src/config.js';
import * as mobianProvider from 'modules/mobianRtdProvider.js';
import {
  CONTEXT_KEYS,
  AP_VALUES,
  CATEGORIES,
  EMOTIONS,
  GENRES,
  MAX_CACHE_SIZE,
  RISK,
  SENTIMENT,
  TQ,
  TG,
  THEMES,
  TONES,
  TRAFFIC_QUALITY_KEYS,
  VIEWABILITY_KEYS,
  VP,
  extendBidRequestConfig,
  fetchContextData,
  getPageUrl,
  getConfig,
  getContextData,
  makeMemoizedFetch,
  makeMemoizedViewabilityFetch,
  makeContextDataToKeyValuesReducer,
  makeDataFromResponse,
  makeViewabilityDataFromResponse,
  mobianBrandSafetySubmodule,
  pendingVpTargeting,
  resetVpGptTargeting,
  setTargeting,
  viewabilityTargetingData,
  dep,
} from 'modules/mobianRtdProvider.js';

describe('Mobian RTD Submodule', function () {
  let ajaxStub;
  let bidReqConfig;
  let setKeyValueSpy;

  const mockResponse = JSON.stringify({
    meta: {
      url: 'https://example.com',
      has_results: true
    },
    results: {
      ap: { a0: [], a1: [2313, 12], p0: [1231231, 212], p1: [231, 419] },
      mobianContentCategories: [],
      mobianEmotions: ['affection'],
      mobianGenres: [],
      mobianRisk: 'low',
      mobianSentiment: 'positive',
      mobian_tq: 1,
      mobian_tg: 3,
      mobianThemes: [],
      mobianTones: [],
    }
  });

  const mockContextData = {
    [AP_VALUES]: { a0: [], a1: [2313, 12], p0: [1231231, 212], p1: [231, 419] },
    [CATEGORIES]: [],
    [EMOTIONS]: ['affection'],
    [GENRES]: [],
    [RISK]: 'low',
    [SENTIMENT]: 'positive',
    [TG]: 3,
    [THEMES]: [],
    [TONES]: [],
  };

  const mockTrafficQualityData = {
    [TQ]: 1,
  };

  const trafficTargetingKeys = [...CONTEXT_KEYS, ...TRAFFIC_QUALITY_KEYS];
  const targetingKeys = [...trafficTargetingKeys, ...VIEWABILITY_KEYS];

  const mockCombinedData = {
    ...mockContextData,
    ...mockTrafficQualityData,
  };

  const mockContextKeyValues = {
    'mobian_ap_a1': ['2313', '12'],
    'mobian_ap_p0': ['1231231', '212'],
    'mobian_ap_p1': ['231', '419'],
    'mobian_emotions': ['affection'],
    'mobian_risk': 'low',
    'mobian_sentiment': 'positive',
    'mobian_tg': 3,
  };

  const mockKeyValues = {
    ...mockContextKeyValues,
    'mobian_tq': 1,
  };

  const mockConfig = {
    prefix: 'mobian',
    publisherTargeting: [AP_VALUES, EMOTIONS, RISK, SENTIMENT, TQ, TG, THEMES, TONES, GENRES],
    advertiserTargeting: [AP_VALUES, EMOTIONS, RISK, SENTIMENT, TQ, TG, THEMES, TONES, GENRES],
  };

  beforeEach(function () {
    bidReqConfig = {
      ortb2Fragments: {
        global: {
          site: {
            ext: {
              data: {}
            }
          }
        }
      }
    };

    setKeyValueSpy = sinon.spy(gptUtils, 'setKeyValue');
  });

  afterEach(function () {
    ajaxStub.restore();
    setKeyValueSpy.restore();
  });

  describe('fetchContextData', function () {
    it('should request context data using the full page URL', async function () {
      const originalHref = getPageUrl();
      let requestedUrl;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function(url, callbacks) {
        requestedUrl = url;
        callbacks.success(mockResponse);
      });

      try {
        history.pushState({}, '', '/context-page?ignored=true#ignored');
        const contextData = await fetchContextData();
        const pageUrl = encodeURIComponent(getPageUrl());
        expect(contextData).to.deep.equal(mockResponse);
        expect(requestedUrl).to.equal(`https://prebid.outcomes.net/api/prebid/v1/assessment/async?url=${pageUrl}`);
      } finally {
        history.replaceState({}, '', originalHref);
      }
    });
  });

  describe('getPageUrl', function () {
    it('returns refererInfo.frameLocation', function () {
      const getRefererInfoStub = sinon.stub(refererDetection, 'getRefererInfo').returns({ frameLocation: 'https://example.com/article?x=1' });
      try {
        expect(getPageUrl()).to.equal('https://example.com/article?x=1');
      } finally {
        getRefererInfoStub.restore();
      }
    });

    it('sends only the origin for context data when transmitPageDetail is denied', async function () {
      let requestedUrl;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function(url, callbacks) {
        requestedUrl = url;
        callbacks.success(mockResponse);
      });
      config.setConfig({ pageDetail: { reduce: true } });
      try {
        await fetchContextData();
        expect(requestedUrl).to.equal(`https://prebid.outcomes.net/api/prebid/v1/assessment/async?url=${encodeURIComponent(window.location.origin + '/')}`);
      } finally {
        config.resetConfig();
      }
    });
  });

  describe('fetchTrafficQualityData', function () {
    it('should request traffic quality using the full page URL', async function () {
      const originalHref = getPageUrl();
      const mockIvtResponse = JSON.stringify({ results: { mobian_tq: 1 } });
      let requestedUrl;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function(url, callbacks) {
        requestedUrl = url;
        callbacks.success(mockIvtResponse);
      });

      try {
        history.pushState({}, '', '/traffic-quality-page?ignored=true#ignored');
        const trafficQualityData = await mobianProvider.fetchTrafficQualityData();
        const pageUrl = encodeURIComponent(getPageUrl());
        expect(trafficQualityData).to.equal(mockIvtResponse);
        expect(requestedUrl).to.equal(`https://quality.outcomes.net/api/prebid/v1/ivt?url=${pageUrl}`);
      } finally {
        history.replaceState({}, '', originalHref);
      }
    });
  });

  describe('makeDataFromResponse', function () {
    it('should format context data response', async function () {
      const data = makeDataFromResponse(mockResponse);
      expect(data).to.deep.equal(mockContextData);
    });

    it('should ignore traffic quality returned by the contextual endpoint', function () {
      const data = makeDataFromResponse(mockResponse);
      expect(data).not.to.have.property(TQ);
    });
  });

  describe('makeTrafficQualityDataFromResponse', function () {
    [
      { response: JSON.stringify({ results: { mobian_tq: 1 } }), description: 'JSON text' },
      { response: { results: { mobian_tq: 1 } }, description: 'an object' },
    ].forEach(({ response, description }) => {
      it(`should format traffic quality data from ${description}`, function () {
        const data = mobianProvider.makeTrafficQualityDataFromResponse(response);
        expect(data).to.deep.equal(mockTrafficQualityData);
      });
    });

    [
      { response: {}, description: 'a response without results' },
      { response: { results: {} }, description: 'a response with empty results' },
      { response: JSON.stringify({ results: {} }), description: 'JSON text with empty results' },
    ].forEach(({ response, description }) => {
      it(`should return no targeting data for ${description}`, function () {
        const data = mobianProvider.makeTrafficQualityDataFromResponse(response);
        expect(data).to.deep.equal({});
      });
    });
  });

  describe('makeViewabilityDataFromResponse', function () {
    const rows = { '/1/site/atf': { d: [0.3, 30, 'high'] } };

    [
      { response: JSON.stringify({ rows }), description: 'JSON text' },
      { response: { rows }, description: 'an object' },
    ].forEach(({ response, description }) => {
      it(`should return rows from ${description}`, function () {
        expect(makeViewabilityDataFromResponse(response)).to.deep.equal(rows);
      });
    });

    it('should lower-case the row keys', function () {
      expect(makeViewabilityDataFromResponse({ rows: { '/1/Site/ATF/Gpt_X': rows['/1/site/atf'] } }))
        .to.deep.equal({ '/1/site/atf/gpt_x': rows['/1/site/atf'] });
    });

    [
      { response: '{invalid', description: 'invalid JSON' },
      { response: {}, description: 'a response without rows' },
      { response: { rows: null }, description: 'null rows' },
      { response: { rows: [] }, description: 'array rows' },
    ].forEach(({ response, description }) => {
      it(`should throw for ${description}`, function () {
        expect(() => makeViewabilityDataFromResponse(response)).to.throw();
      });
    });
  });

  describe('getContextData', function () {
    it('should return formatted context data', async function () {
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function(url, callbacks) {
        callbacks.success(mockResponse);
      });

      const data = await getContextData();
      expect(data).to.deep.equal(mockContextData);
    });
  });

  describe('setTargeting', function () {
    it('should set targeting key-value pairs as per config', function () {
      const parsedConfig = {
        prefix: 'mobian',
        publisherTargeting: [AP_VALUES, EMOTIONS, RISK, SENTIMENT, TQ, TG, THEMES, TONES, GENRES],
      };
      setTargeting(parsedConfig, mockCombinedData);

      expect(setKeyValueSpy.callCount).to.equal(8);
      expect(setKeyValueSpy.calledWith('mobian_ap_a1', ['2313', '12'])).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_ap_p0', ['1231231', '212'])).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_ap_p1', ['231', '419'])).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_emotions', ['affection'])).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_risk', 'low')).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_sentiment', 'positive')).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_tq', 1)).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_tg', 3)).to.equal(true);

      expect(setKeyValueSpy.calledWith('mobian_ap_a0')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_themes')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_tones')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_genres')).to.equal(false);
    });

    it('should not set key-value pairs if context data is empty', function () {
      const parsedConfig = {
        prefix: 'mobian',
        publisherTargeting: [AP_VALUES, EMOTIONS, RISK, SENTIMENT, TQ, TG, THEMES, TONES, GENRES],
      };
      setTargeting(parsedConfig, {});

      expect(setKeyValueSpy.callCount).to.equal(0);
    });

    it('should only set key-value pairs for the keys specified in config', function () {
      const parsedConfig = {
        prefix: 'mobian',
        publisherTargeting: [EMOTIONS, RISK, TQ],
      };

      setTargeting(parsedConfig, mockCombinedData);

      expect(setKeyValueSpy.callCount).to.equal(3);
      expect(setKeyValueSpy.calledWith('mobian_emotions', ['affection'])).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_risk', 'low')).to.equal(true);
      expect(setKeyValueSpy.calledWith('mobian_tq', 1)).to.equal(true);

      expect(setKeyValueSpy.calledWith('mobian_ap_a0')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_ap_a1')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_ap_p0')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_ap_p1')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_themes')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_tones')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_genres')).to.equal(false);
      expect(setKeyValueSpy.calledWith('mobian_tg')).to.equal(false);
    });
  });

  describe('extendBidRequestConfig', function () {
    it('should extend bid request config with context data', function () {
      const extendedConfig = extendBidRequestConfig(bidReqConfig, mockCombinedData, mockConfig);
      expect(extendedConfig.ortb2Fragments.global.site.ext.data).to.deep.equal(mockKeyValues);
    });

    it('should not override existing data', function () {
      bidReqConfig.ortb2Fragments.global.site.ext.data = {
        existing: 'data'
      };

      const extendedConfig = extendBidRequestConfig(bidReqConfig, mockCombinedData, mockConfig);
      expect(extendedConfig.ortb2Fragments.global.site.ext.data).to.deep.equal({
        existing: 'data',
        ...mockKeyValues
      });
    });

    it('should create data object if missing', function () {
      delete bidReqConfig.ortb2Fragments.global.site.ext.data;
      const extendedConfig = extendBidRequestConfig(bidReqConfig, mockCombinedData, mockConfig);
      expect(extendedConfig.ortb2Fragments.global.site.ext.data).to.deep.equal(mockKeyValues);
    });
  });

  describe('getConfig', function () {
    it('should return config with correct keys', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          prefix: 'mobiantest',
          publisherTargeting: [AP_VALUES],
          advertiserTargeting: [EMOTIONS],
        }
      });
      expect(config).to.deep.equal({
        prefix: 'mobiantest',
        publisherTargeting: [AP_VALUES],
        advertiserTargeting: [EMOTIONS],
      });
    });

    it('should set default values for configs not set', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          publisherTargeting: [AP_VALUES],
        }
      });
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: [AP_VALUES],
        advertiserTargeting: [],
      });
    });

    it('should set default values if not provided', function () {
      const config = getConfig({});
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: [],
        advertiserTargeting: [],
      });
    });

    it('should set default values if no config is provided', function () {
      const config = getConfig();
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: [],
        advertiserTargeting: [],
      });
    });

    it('should exclude traffic quality from boolean targeting when it is not included', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      });
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: CONTEXT_KEYS,
        advertiserTargeting: CONTEXT_KEYS,
      });
    });

    it('should add traffic quality to boolean targeting when it is included', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          includeTrafficQuality: true,
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      });
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: trafficTargetingKeys,
        advertiserTargeting: trafficTargetingKeys,
      });
    });

    it('should add viewability to boolean targeting when it is included', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          includeViewabilityTargeting: true,
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      });
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: CONTEXT_KEYS,
        advertiserTargeting: [...CONTEXT_KEYS, ...VIEWABILITY_KEYS],
      });
    });

    it('should not add traffic quality when only viewability is included', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          includeViewabilityTargeting: true,
          publisherTargeting: true,
        }
      });
      expect(config.publisherTargeting).to.deep.equal(CONTEXT_KEYS);
    });

    it('should add both traffic quality and viewability when both are included', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          includeTrafficQuality: true,
          includeViewabilityTargeting: true,
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      });
      expect(config.publisherTargeting).to.deep.equal(trafficTargetingKeys);
      expect(config.advertiserTargeting).to.deep.equal(targetingKeys);
    });

    it('should return independent targeting arrays for boolean targeting', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          includeTrafficQuality: true,
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      });

      expect(config.publisherTargeting).not.to.equal(config.advertiserTargeting);
      config.advertiserTargeting.pop();
      expect(config.publisherTargeting).to.deep.equal(trafficTargetingKeys);
      const nextConfig = getConfig({ params: { publisherTargeting: true, includeTrafficQuality: true } });
      expect(nextConfig.publisherTargeting).to.deep.equal(trafficTargetingKeys);
    });

    it('should ignore includeTrafficQuality for explicit targeting arrays', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          includeTrafficQuality: true,
          publisherTargeting: [RISK],
          advertiserTargeting: [TQ],
        }
      });
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: [RISK],
        advertiserTargeting: [TQ],
      });
    });

    it('should retain explicitly targeted traffic quality when includeTrafficQuality is missing', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          publisherTargeting: [TQ],
          advertiserTargeting: false,
        }
      });
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: [TQ],
        advertiserTargeting: [],
      });
    });
  });

  describe('makeContextDataToKeyValuesReducer', function () {
    it('should format context data to key-value pairs', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          prefix: 'mobian',
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      });
      const keyValues = Object.entries(mockCombinedData).reduce(makeContextDataToKeyValuesReducer(config), []);
      const keyValuesObject = Object.fromEntries(keyValues);
      expect(keyValuesObject).to.deep.equal(mockKeyValues);
    });

    it('should add scalar tq and tg values when called directly with those entries', function () {
      const config = getConfig({
        name: 'mobianBrandSafety',
        params: {
          prefix: 'mobian',
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      });
      const reducer = makeContextDataToKeyValuesReducer(config);

      const keyValues = [
        [TQ, 1],
        [TG, 3],
        [TG, null],
      ].reduce(reducer, []);

      expect(keyValues).to.deep.equal([
        ['mobian_tq', 1],
        ['mobian_tg', 3],
      ]);
    });
  });

  describe('getContextAndTrafficQualityData', function () {
    let getContextDataStub;
    let getTrafficQualityDataStub;

    beforeEach(function () {
      getContextDataStub = sinon.stub(dep, 'getContextData');
      getTrafficQualityDataStub = sinon.stub(dep, 'getTrafficQualityData');
    });

    afterEach(function () {
      getContextDataStub.restore();
      getTrafficQualityDataStub.restore();
    });

    [
      {
        description: 'request nothing when there are no targeting keys',
        targetingKeys: [],
        expectedContextCalls: 0,
        expectedTrafficQualityCalls: 0,
        expectedData: {},
      },
      {
        description: 'request only IVT when traffic quality is the only targeting key',
        targetingKeys: [TQ],
        expectedContextCalls: 0,
        expectedTrafficQualityCalls: 1,
        expectedData: mockTrafficQualityData,
      },
      {
        description: 'request only context when there are no traffic quality targeting keys',
        targetingKeys: [RISK],
        expectedContextCalls: 1,
        expectedTrafficQualityCalls: 0,
        expectedData: mockContextData,
      },
      {
        description: 'request both sources when both kinds of targeting key are present',
        targetingKeys: [RISK, TQ],
        expectedContextCalls: 1,
        expectedTrafficQualityCalls: 1,
        expectedData: mockCombinedData,
      },
    ].forEach((testCase) => {
      it(`should ${testCase.description}`, async function () {
        getContextDataStub.resolves(mockContextData);
        getTrafficQualityDataStub.resolves(mockTrafficQualityData);

        const data = await mobianProvider.getContextAndTrafficQualityData(testCase.targetingKeys);

        expect(getContextDataStub.callCount).to.equal(testCase.expectedContextCalls);
        expect(getTrafficQualityDataStub.callCount).to.equal(testCase.expectedTrafficQualityCalls);
        expect(data).to.deep.equal(testCase.expectedData);
      });
    });

    it('should start both requests in parallel and wait for both to settle', async function () {
      let resolveContext;
      let resolveTrafficQuality;
      let settled = false;
      getContextDataStub.returns(new Promise((resolve) => {
        resolveContext = resolve;
      }));
      getTrafficQualityDataStub.returns(new Promise((resolve) => {
        resolveTrafficQuality = resolve;
      }));

      const pending = mobianProvider.getContextAndTrafficQualityData([RISK, TQ]);
      pending.then(() => {
        settled = true;
      });

      expect(getContextDataStub.calledOnce).to.equal(true);
      expect(getTrafficQualityDataStub.calledOnce).to.equal(true);

      resolveTrafficQuality(mockTrafficQualityData);
      await Promise.resolve();
      expect(settled).to.equal(false);

      resolveContext(mockContextData);
      expect(await pending).to.deep.equal(mockCombinedData);
      expect(settled).to.equal(true);
    });

    [
      {
        description: 'use all data when both requests succeed',
        contextResult: mockContextData,
        trafficQualityResult: mockTrafficQualityData,
        expectedData: mockCombinedData,
      },
      {
        description: 'use only traffic quality when context fails',
        contextError: new Error('context failure'),
        trafficQualityResult: mockTrafficQualityData,
        expectedData: mockTrafficQualityData,
      },
      {
        description: 'use only context when IVT fails',
        contextResult: mockContextData,
        trafficQualityError: new Error('IVT failure'),
        expectedData: mockContextData,
      },
      {
        description: 'return no data when both requests fail',
        contextError: new Error('context failure'),
        trafficQualityError: new Error('IVT failure'),
        expectedData: {},
      },
    ].forEach((testCase) => {
      it(`should ${testCase.description}`, async function () {
        if (testCase.contextError) {
          getContextDataStub.rejects(testCase.contextError);
        } else {
          getContextDataStub.resolves(testCase.contextResult);
        }
        if (testCase.trafficQualityError) {
          getTrafficQualityDataStub.rejects(testCase.trafficQualityError);
        } else {
          getTrafficQualityDataStub.resolves(testCase.trafficQualityResult);
        }

        const data = await mobianProvider.getContextAndTrafficQualityData([RISK, TQ]);

        expect(data).to.deep.equal(testCase.expectedData);
      });
    });
  });

  describe('RTD lifecycle', function () {
    let getContextDataStub;
    let getTrafficQualityDataStub;

    beforeEach(function () {
      getContextDataStub = sinon.stub(dep, 'getContextData');
      getTrafficQualityDataStub = sinon.stub(dep, 'getTrafficQualityData');
    });

    afterEach(function () {
      getContextDataStub.restore();
      getTrafficQualityDataStub.restore();
    });

    it('should make no requests when publisher and advertiser targeting are disabled', async function () {
      const rawConfig = {
        params: {
          includeTrafficQuality: true,
          publisherTargeting: false,
          advertiserTargeting: false,
        }
      };
      const callback = sinon.spy();

      mobianBrandSafetySubmodule.init(rawConfig);
      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await Promise.resolve();

      expect(getContextDataStub.called).to.equal(false);
      expect(getTrafficQualityDataStub.called).to.equal(false);
      expect(setKeyValueSpy.called).to.equal(false);
      expect(bidReqConfig.ortb2Fragments.global.site.ext.data).to.deep.equal({});
      expect(callback.calledOnce).to.equal(true);
    });

    it('should apply no data and always invoke the bid request callback when both requests fail', async function () {
      const rawConfig = {
        params: {
          publisherTargeting: [RISK, TQ],
          advertiserTargeting: [RISK, TQ],
        }
      };
      getContextDataStub.rejects(new Error('context failure'));
      getTrafficQualityDataStub.rejects(new Error('IVT failure'));

      mobianBrandSafetySubmodule.init(rawConfig);
      await new Promise((resolve) => {
        mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, resolve, rawConfig);
      });
      await Promise.resolve();

      expect(setKeyValueSpy.called).to.equal(false);
      expect(bidReqConfig.ortb2Fragments.global.site.ext.data).to.deep.equal({});
    });
  });

  describe('makeMemoizedTrafficQualityFetch', function () {
    it('should retry after a failed IVT request', async function () {
      let fetchCount = 0;
      const mockIvtResponse = JSON.stringify({ results: { mobian_tq: 1 } });
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        if (fetchCount === 1) {
          callbacks.error(new Error('IVT failure'));
        } else {
          callbacks.success(mockIvtResponse);
        }
      });
      const memoizedFetch = mobianProvider.makeMemoizedTrafficQualityFetch();

      expect(await memoizedFetch()).to.deep.equal({});
      expect(await memoizedFetch()).to.deep.equal(mockTrafficQualityData);
      expect(fetchCount).to.equal(2);
    });

    it('should retry after an invalid IVT JSON response', async function () {
      let fetchCount = 0;
      const mockIvtResponse = JSON.stringify({ results: { mobian_tq: 1 } });
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.success(fetchCount === 1 ? '{invalid' : mockIvtResponse);
      });
      const memoizedFetch = mobianProvider.makeMemoizedTrafficQualityFetch();

      expect(await memoizedFetch()).to.deep.equal({});
      expect(await memoizedFetch()).to.deep.equal(mockTrafficQualityData);
      expect(fetchCount).to.equal(2);
    });
  });

  describe('makeMemoizedViewabilityFetch', function () {
    const response = JSON.stringify({ rows: {} });
    const fileUrl = (suffix) => `https://vp-data.themobianprebid.ai/1/site-${suffix}.json`;

    it('should evict the oldest file at the configured cache size', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.success(response);
      });
      const maxSize = 3;
      const memoizedFetch = makeMemoizedViewabilityFetch(maxSize);

      for (let i = 0; i < maxSize; i++) {
        await memoizedFetch(fileUrl(i));
      }
      await memoizedFetch(fileUrl(0));
      expect(fetchCount).to.equal(maxSize);

      await memoizedFetch(fileUrl('overflow'));
      await memoizedFetch(fileUrl(0));
      expect(fetchCount).to.equal(maxSize + 2);
    });

    it('should share one request between concurrent calls for the same file', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        setTimeout(() => callbacks.success(response), 0);
      });
      const memoizedFetch = makeMemoizedViewabilityFetch();

      const first = memoizedFetch(fileUrl(1));
      const second = memoizedFetch(fileUrl(1));
      expect(second).to.equal(first);
      expect(await first).to.deep.equal({});
      expect(fetchCount).to.equal(1);
    });

    it('should resolve undefined for a failed request and retry on the next call', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        if (fetchCount === 1) {
          callbacks.error(new Error('viewability failure'));
        } else {
          callbacks.success(response);
        }
      });
      const memoizedFetch = makeMemoizedViewabilityFetch();

      expect(await memoizedFetch(fileUrl(1))).to.equal(undefined);
      expect(await memoizedFetch(fileUrl(1))).to.deep.equal({});
      expect(fetchCount).to.equal(2);
    });
  });

  describe('viewability targeting', function () {
    const COSMO_URL = 'https://vp-data.themobianprebid.ai/36117602/hdm-cosmopolitan.json';
    const SEATTLE_URL = 'https://vp-data.themobianprebid.ai/36117602/hnp-seattlepi.com.json';
    const ATF = '/36117602/hdm-cosmopolitan/homepage/atf';
    const COSMO_ROWS = {
      [ATF]: { d: [0.3041, 30, 'high'], m: [0.2453, 20, 'high'] },
      [`${ATF}/gpt_lb_a`]: { d: [0.4291, 40, 'high'] },
    };
    const SEATTLE_ROWS = {
      '/36117602/hnp-seattlepi.com/news/atf/gpt_x': { d: [0.6, 60, 'low'] },
    };
    const rawConfig = { params: { advertiserTargeting: [VP] } };

    let originalGoogletag;
    let slots;
    let responses;
    let requestedUrls;
    let detectDeviceTypeStub;
    let getViewabilityDataStub;
    let callback;

    function setSlots(...paths) {
      slots = paths.map(([path, elementId]) => ({ getAdUnitPath: () => path, getSlotElementId: () => elementId }));
    }

    async function runAuction(adUnitCodes, config = rawConfig) {
      bidReqConfig.adUnits = adUnitCodes.map((code) => ({ code }));
      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, config);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    function prediction(result, [probability, bucketPercent, confidence], prefix = 'mobian') {
      return {
        [`${prefix}_vp_result`]: result,
        [`${prefix}_vp_likely_viewable`]: String(probability >= 0.5),
        [`${prefix}_vp_probability`]: String(probability),
        [`${prefix}_vp_bucket_percent`]: String(bucketPercent),
        [`${prefix}_vp_confidence`]: confidence,
      };
    }

    beforeEach(function () {
      originalGoogletag = window.googletag;
      gptUtils.clearSlotInfoCache();
      window.googletag = { pubads: () => ({ getSlots: () => slots }) };
      setSlots([ATF, 'gpt_lb_a'], [ATF, 'gpt_gal_a'], ['/36117602/hnp-seattlepi.com/news/atf', 'gpt_x']);
      responses = {
        [COSMO_URL]: JSON.stringify({ rows: COSMO_ROWS }),
        [SEATTLE_URL]: JSON.stringify({ rows: SEATTLE_ROWS }),
      };
      requestedUrls = [];
      // a URL missing from `responses` stays pending
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        requestedUrls.push(url);
        const response = responses[url];
        if (response instanceof Error) {
          callbacks.error(response);
        } else if (response !== undefined) {
          callbacks.success(response);
        }
      });
      detectDeviceTypeStub = sinon.stub(dep, 'detectDeviceType').returns(2);
      getViewabilityDataStub = sinon.stub(dep, 'getViewabilityData').callsFake(makeMemoizedViewabilityFetch());
      viewabilityTargetingData.clear();
      callback = sinon.spy();
    });

    afterEach(function () {
      window.googletag = originalGoogletag;
      gptUtils.clearSlotInfoCache();
      detectDeviceTypeStub.restore();
      getViewabilityDataStub.restore();
      viewabilityTargetingData.clear();
    });

    it('should request one file per GAM network and site', async function () {
      await runAuction(['gpt_lb_a', 'gpt_gal_a', 'gpt_lb_a', 'gpt_x']);

      expect(requestedUrls).to.deep.equal([COSMO_URL, SEATTLE_URL]);
      expect(callback.calledOnce).to.equal(true);
    });

    it('should set string targeting from the slot row', async function () {
      await runAuction(['gpt_lb_a']);

      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig)).to.deep.equal({
        gpt_lb_a: {
          mobian_vp_result: '3',
          mobian_vp_likely_viewable: 'false',
          mobian_vp_probability: '0.4291',
          mobian_vp_bucket_percent: '40',
          mobian_vp_confidence: 'high',
        },
      });
      expect(setKeyValueSpy.called).to.equal(false);
    });

    [
      { code: 'gpt_lb_a', device: 2, expected: prediction('3', [0.4291, 40, 'high']), description: 'slot row has the device' },
      { code: 'gpt_gal_a', device: 2, expected: prediction('2', [0.3041, 30, 'high']), description: 'no slot row, path row has the device' },
      { code: 'gpt_lb_a', device: 4, expected: prediction('4', [0.2453, 20, 'high']), description: 'slot row lacks the device, path row has it' },
      { code: 'gpt_lb_a', device: 5, expected: { mobian_vp_result: '5' }, description: 'slot row exists, neither row has the device' },
      { code: 'gpt_gal_a', device: 5, expected: { mobian_vp_result: '5' }, description: 'no slot row, path row lacks the device' },
      { code: 'gpt_gal_a', device: 3, expected: { mobian_vp_result: '5' }, description: 'other device with no o predictions' },
    ].forEach(({ code, device, expected, description }) => {
      it(`should return result ${expected.mobian_vp_result} when ${description}`, async function () {
        detectDeviceTypeStub.returns(device);
        await runAuction([code]);

        expect(mobianBrandSafetySubmodule.getTargetingData([code], rawConfig)).to.deep.equal({ [code]: expected });
      });
    });

    it('should request the file in lower case and match rows whatever the case', async function () {
      const path = '/36117602/HDM-Cosmopolitan/Homepage/ATF';
      setSlots([path, 'GPT_LB_A'], [path, 'gpt_gal_a']);
      responses[COSMO_URL] = JSON.stringify({ rows: { [ATF.toUpperCase()]: COSMO_ROWS[ATF], [`${ATF}/Gpt_Lb_A`]: COSMO_ROWS[`${ATF}/gpt_lb_a`] } });
      await runAuction(['GPT_LB_A', 'gpt_gal_a']);

      expect(requestedUrls).to.deep.equal([COSMO_URL]);
      expect(mobianBrandSafetySubmodule.getTargetingData(['GPT_LB_A', 'gpt_gal_a'], rawConfig)).to.deep.equal({
        GPT_LB_A: prediction('3', [0.4291, 40, 'high']),
        gpt_gal_a: prediction('2', [0.3041, 30, 'high']),
      });
    });

    it('should return result 5 when neither row exists', async function () {
      setSlots(['/36117602/hdm-cosmopolitan/article/atf', 'gpt_lb_a']);
      await runAuction(['gpt_lb_a']);

      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig)).to.deep.equal({
        gpt_lb_a: { mobian_vp_result: '5' },
      });
    });

    [[2, 'd'], [4, 'm'], [5, 't'], [3, 'o']].forEach(([deviceType, device]) => {
      it(`should map device type ${deviceType} to ${device}`, async function () {
        const rows = { [ATF]: { d: [0.1, 10, 'd'], m: [0.2, 20, 'm'], t: [0.3, 30, 't'], o: [0.4, 40, 'o'] } };
        responses[COSMO_URL] = JSON.stringify({ rows });
        detectDeviceTypeStub.returns(deviceType);
        await runAuction(['gpt_gal_a']);

        expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_gal_a'], rawConfig)).to.deep.equal({
          gpt_gal_a: prediction('2', rows[ATF][device]),
        });
      });
    });

    [
      { tuple: [0, 0, 'low'], likelyViewable: 'false' },
      { tuple: [0.4999, 45, 'low'], likelyViewable: 'false' },
      { tuple: [0.5, 50, 'low'], likelyViewable: 'true' },
    ].forEach(({ tuple, likelyViewable }) => {
      it(`should set likely_viewable to ${likelyViewable} for probability ${tuple[0]} with a custom prefix`, async function () {
        const config = { params: { prefix: 'custom', advertiserTargeting: [VP] } };
        responses[COSMO_URL] = JSON.stringify({ rows: { [ATF]: { d: tuple } } });
        await runAuction(['gpt_gal_a'], config);

        const targeting = mobianBrandSafetySubmodule.getTargetingData(['gpt_gal_a'], config);
        expect(targeting).to.deep.equal({ gpt_gal_a: prediction('2', tuple, 'custom') });
        expect(targeting.gpt_gal_a.custom_vp_likely_viewable).to.equal(likelyViewable);
      });
    });

    [
      { setup: () => { window.googletag = undefined; }, description: 'GPT is unavailable' },
      { setup: () => setSlots(), description: 'no slot matches the code' },
      { setup: () => setSlots(['/36117602', 'gpt_lb_a']), description: 'the path has no site' },
    ].forEach(({ setup, description }) => {
      it(`should make no request and return result 6 when ${description}`, async function () {
        setup();
        await runAuction(['gpt_lb_a']);

        expect(requestedUrls).to.deep.equal([]);
        expect(callback.calledOnce).to.equal(true);
        expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig)).to.deep.equal({
          gpt_lb_a: { mobian_vp_result: '6' },
        });
      });
    });

    [
      { response: new Error('viewability failure'), description: 'a failed request' },
      { response: '{invalid', description: 'invalid JSON' },
      { response: JSON.stringify({}), description: 'a response without rows' },
    ].forEach(({ response, description }) => {
      it(`should return result 1 after ${description} and refetch on the next auction`, async function () {
        responses[COSMO_URL] = response;
        await runAuction(['gpt_lb_a']);

        expect(callback.calledOnce).to.equal(true);
        expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig)).to.deep.equal({
          gpt_lb_a: { mobian_vp_result: '1' },
        });

        responses[COSMO_URL] = JSON.stringify({ rows: COSMO_ROWS });
        await runAuction(['gpt_lb_a']);

        expect(requestedUrls).to.deep.equal([COSMO_URL, COSMO_URL]);
        expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig)).to.deep.equal({
          gpt_lb_a: prediction('3', [0.4291, 40, 'high']),
        });
      });
    });

    it('should cache empty rows and return result 5', async function () {
      responses[COSMO_URL] = JSON.stringify({ rows: {} });
      await runAuction(['gpt_lb_a']);
      await runAuction(['gpt_lb_a']);

      expect(requestedUrls).to.deep.equal([COSMO_URL]);
      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig)).to.deep.equal({
        gpt_lb_a: { mobian_vp_result: '5' },
      });
    });

    it('should return result 1 while the file is pending and not request it from getTargetingData', async function () {
      delete responses[COSMO_URL];

      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a', 'gpt_gal_a'], rawConfig)).to.deep.equal({
        gpt_lb_a: { mobian_vp_result: '1' },
        gpt_gal_a: { mobian_vp_result: '1' },
      });
      expect(requestedUrls).to.deep.equal([]);

      await runAuction(['gpt_lb_a']);

      expect(requestedUrls).to.deep.equal([COSMO_URL]);
      expect(callback.called).to.equal(false);
      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig)).to.deep.equal({
        gpt_lb_a: { mobian_vp_result: '1' },
      });
    });

    [
      { params: { advertiserTargeting: true }, description: 'includeViewabilityTargeting is not set' },
      { params: { advertiserTargeting: [RISK] }, description: 'vp is not in the targeting array' },
    ].forEach(({ params, description }) => {
      it(`should make no request and return no targeting when ${description}`, async function () {
        const getContextDataStub = sinon.stub(dep, 'getContextData').resolves({});
        try {
          await runAuction(['gpt_lb_a'], { params });

          expect(requestedUrls).to.deep.equal([]);
          expect(callback.calledOnce).to.equal(true);
          expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], { params })).to.deep.equal({});
        } finally {
          getContextDataStub.restore();
        }
      });
    });

    it('should keep targeting and context data from other requests when one file fails', async function () {
      const getContextDataStub = sinon.stub(dep, 'getContextData').resolves(mockContextData);
      try {
        const config = { params: { includeViewabilityTargeting: true, advertiserTargeting: true } };
        responses[COSMO_URL] = new Error('viewability failure');
        await runAuction(['gpt_lb_a', 'gpt_x'], config);

        expect(callback.calledOnce).to.equal(true);
        expect(bidReqConfig.ortb2Fragments.global.site.ext.data).to.deep.equal(mockContextKeyValues);
        expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a', 'gpt_x'], config)).to.deep.equal({
          gpt_lb_a: { mobian_vp_result: '1' },
          gpt_x: prediction('3', [0.6, 60, 'low']),
        });
      } finally {
        getContextDataStub.restore();
      }
    });

    it('should request the file from ortb2Imp adslot before GPT loads', async function () {
      window.googletag = undefined;
      bidReqConfig.adUnits = [{ code: 'gpt_lb_a', ortb2Imp: { ext: { data: { adserver: { name: 'gam', adslot: ATF } } } } }];
      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(requestedUrls).to.deep.equal([COSMO_URL]);
      expect(callback.calledOnce).to.equal(true);
    });

    it('should set targeting from the auction ad unit adslot before GPT loads', async function () {
      window.googletag = undefined;
      const auction = { adUnits: [{ code: 'gpt_lb_a', ortb2Imp: { ext: { data: { adserver: { adslot: ATF } } } } }] };
      bidReqConfig.adUnits = auction.adUnits;
      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig, {}, auction)).to.deep.equal({
        gpt_lb_a: prediction('3', [0.4291, 40, 'high']),
      });
      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig)).to.deep.equal({
        gpt_lb_a: { mobian_vp_result: '6' },
      }, 'without the auction, targeting needs the GPT slot');
    });

    it('should prefer ortb2Imp adslot over the GPT slot path for the file', async function () {
      bidReqConfig.adUnits = [{ code: 'gpt_lb_a', ortb2Imp: { ext: { data: { adserver: { adslot: '/36117602/hnp-seattlepi.com/news/atf' } } } } }];
      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(requestedUrls).to.deep.equal([SEATTLE_URL]);
    });

    it('should prefer the auction ad unit adslot over the GPT slot path for targeting', async function () {
      const adslot = '/36117602/hnp-seattlepi.com/news/atf';
      const auction = { adUnits: [{ code: 'gpt_x', ortb2Imp: { ext: { data: { adserver: { adslot } } } } }] };
      setSlots([ATF, 'gpt_x']);
      bidReqConfig.adUnits = auction.adUnits;
      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_x'], rawConfig, {}, auction)).to.deep.equal({
        gpt_x: prediction('3', [0.6, 60, 'low']),
      });
    });

    [
      { description: 'the auction ad unit has no adslot', adUnits: [{ code: 'gpt_lb_a' }] },
      { description: 'the auction has no ad unit for the code', adUnits: [{ code: 'gpt_other' }] },
      { description: 'the auction has no ad units', adUnits: undefined },
    ].forEach(({ description, adUnits }) => {
      it(`should use the GPT slot path when ${description}`, async function () {
        await runAuction(['gpt_lb_a']);

        expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], rawConfig, {}, { adUnits })).to.deep.equal({
          gpt_lb_a: prediction('3', [0.4291, 40, 'high']),
        });
      });
    });

    it('should look up slots at targeting time when a code is added', async function () {
      setSlots([ATF, 'gpt_lb_a']);
      await runAuction(['gpt_lb_a']);

      setSlots([ATF, 'gpt_lb_a'], [ATF, 'gpt_gal_a']);

      expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a', 'gpt_gal_a'], rawConfig)).to.deep.equal({
        gpt_lb_a: prediction('3', [0.4291, 40, 'high']),
        gpt_gal_a: prediction('2', [0.3041, 30, 'high']),
      });
      expect(requestedUrls).to.deep.equal([COSMO_URL]);
    });

    describe('viewabilityBidderTargeting', function () {
      const bidderConfig = { params: { advertiserTargeting: [VP], viewabilityBidderTargeting: true } };

      function predictionKeys(tuple, prefix = 'mobian') {
        const { [`${prefix}_vp_result`]: _result, ...keys } = prediction('3', tuple, prefix);
        return keys;
      }

      async function runBidderAuction(adUnits, config = bidderConfig) {
        bidReqConfig.adUnits = adUnits;
        mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, config);
        await new Promise((resolve) => setTimeout(resolve, 0));
        return adUnits;
      }

      it('should not touch ortb2Imp when the flag is off', async function () {
        const data = { other: 'x' };
        const adUnits = await runBidderAuction([{ code: 'gpt_lb_a', ortb2Imp: { ext: { data } } }, { code: 'gpt_gal_a' }], rawConfig);

        expect(adUnits[0].ortb2Imp).to.deep.equal({ ext: { data: { other: 'x' } } });
        expect(adUnits[1]).to.not.have.property('ortb2Imp');
        expect(callback.calledOnce).to.equal(true);
      });

      it('should write the 4 prediction keys for results 2 and 3 and keep other ext.data keys', async function () {
        const adUnits = await runBidderAuction([
          { code: 'gpt_lb_a', ortb2Imp: { ext: { gpid: 'g', data: { other: 'x' } } } },
          { code: 'gpt_gal_a' },
          {},
        ]);

        expect(adUnits[0].ortb2Imp).to.deep.equal({ ext: { gpid: 'g', data: { other: 'x', ...predictionKeys([0.4291, 40, 'high']) } } });
        expect(adUnits[1].ortb2Imp).to.deep.equal({ ext: { data: predictionKeys([0.3041, 30, 'high']) } });
        expect(adUnits[2]).to.deep.equal({}, 'an ad unit without a code is skipped');
        expect(callback.calledOnce).to.equal(true);
      });

      it('should write the ad unit path prediction for result 4', async function () {
        detectDeviceTypeStub.returns(4);
        const [adUnit] = await runBidderAuction([{ code: 'gpt_lb_a' }]);

        expect(adUnit.ortb2Imp.ext.data).to.deep.equal(predictionKeys([0.2453, 20, 'high']));
      });

      it('should use a custom prefix', async function () {
        const config = { params: { ...bidderConfig.params, prefix: 'custom' } };
        const [adUnit] = await runBidderAuction([{ code: 'gpt_lb_a' }], config);

        expect(adUnit.ortb2Imp.ext.data).to.deep.equal(predictionKeys([0.4291, 40, 'high'], 'custom'));
      });

      it('should use the ad unit adslot before GPT loads', async function () {
        window.googletag = undefined;
        const [adUnit] = await runBidderAuction([{ code: 'gpt_lb_a', ortb2Imp: { ext: { data: { adserver: { adslot: ATF } } } } }]);

        expect(adUnit.ortb2Imp.ext.data).to.deep.equal({ adserver: { adslot: ATF }, ...predictionKeys([0.4291, 40, 'high']) });
      });

      [
        { result: '1', code: 'gpt_lb_a', setup: () => { responses[COSMO_URL] = new Error('viewability failure'); } },
        { result: '5', code: 'gpt_lb_a', setup: () => setSlots(['/36117602/hdm-cosmopolitan/article/atf', 'gpt_lb_a']) },
        { result: '6', code: 'gpt_none', setup: () => {} },
      ].forEach(({ result, code, setup }) => {
        it(`should leave no mobian_vp_* keys for result ${result}, including ones from an earlier auction`, async function () {
          setup();
          const stale = predictionKeys([0.9, 90, 'low']);
          const [adUnit] = await runBidderAuction([{ code, ortb2Imp: { ext: { data: { other: 'x', ...stale } } } }]);

          expect(adUnit.ortb2Imp.ext.data).to.deep.equal({ other: 'x' });
          expect(mobianBrandSafetySubmodule.getTargetingData([code], bidderConfig)[code].mobian_vp_result).to.equal(result);
          expect(callback.calledOnce).to.equal(true);
        });
      });

      it('should replace keys from an earlier auction with the new prediction', async function () {
        const adUnit = { code: 'gpt_lb_a', ortb2Imp: { ext: { data: predictionKeys([0.9, 90, 'low']) } } };
        await runBidderAuction([adUnit]);

        expect(adUnit.ortb2Imp.ext.data).to.deep.equal(predictionKeys([0.4291, 40, 'high']));
      });

      it('should not change getTargetingData output', async function () {
        await runBidderAuction([{ code: 'gpt_lb_a' }]);

        expect(mobianBrandSafetySubmodule.getTargetingData(['gpt_lb_a'], bidderConfig)).to.deep.equal({
          gpt_lb_a: prediction('3', [0.4291, 40, 'high']),
        });
      });
    });
  });

  describe('viewabilityGptTargeting', function () {
    const COSMO_URL = 'https://vp-data.themobianprebid.ai/36117602/hdm-cosmopolitan.json';
    const ATF = '/36117602/hdm-cosmopolitan/homepage/atf';
    const ROWS = {
      [ATF]: { d: [0.3041, 30, 'high'] },
      [`${ATF}/gpt_lb_a`]: { d: [0.4291, 40, 'high'] },
    };
    const config = { params: { advertiserTargeting: [VP], viewabilityGptTargeting: true } };
    const NULL_PREDICTION = {
      mobian_vp_likely_viewable: null,
      mobian_vp_probability: null,
      mobian_vp_bucket_percent: null,
      mobian_vp_confidence: null,
    };
    const LB_PREDICTION = {
      mobian_vp_result: '3',
      mobian_vp_likely_viewable: 'false',
      mobian_vp_probability: '0.4291',
      mobian_vp_bucket_percent: '40',
      mobian_vp_confidence: 'high',
    };
    const GAL_PREDICTION = {
      mobian_vp_result: '2',
      mobian_vp_likely_viewable: 'false',
      mobian_vp_probability: '0.3041',
      mobian_vp_bucket_percent: '30',
      mobian_vp_confidence: 'high',
    };

    let originalGoogletag;
    let slots;
    let hooks;
    let detectDeviceTypeStub;

    function makeSlot(elementId, path = ATF) {
      return {
        getAdUnitPath: () => path,
        getSlotElementId: () => elementId,
        getConfig: sinon.stub().returns({}),
        setConfig: sinon.spy(),
        setTargeting: sinon.spy(),
        updateTargetingFromMap: sinon.spy(),
      };
    }

    // GPT after it has loaded: cmd.push runs the function straight away
    function loadedGpt() {
      const pubads = {
        getSlots: () => slots,
        registerRequestHook: (fn) => hooks.push(fn),
      };
      return { cmd: { push: (fn) => fn() }, pubads: () => pubads };
    }

    function request(...requestedSlots) {
      return Promise.all(hooks.map((fn) => fn({ slots: requestedSlots })));
    }

    function auctionFor(...codes) {
      return { adUnits: codes.map((code) => ({ code, ortb2Imp: { ext: { data: { adserver: { adslot: ATF } } } } })) };
    }

    function getTargeting(codes, rawConfig = config) {
      return mobianBrandSafetySubmodule.getTargetingData(codes, rawConfig, {}, auctionFor(...codes));
    }

    beforeEach(function () {
      originalGoogletag = window.googletag;
      slots = [];
      hooks = [];
      window.googletag = loadedGpt();
      detectDeviceTypeStub = sinon.stub(dep, 'detectDeviceType').returns(2);
      viewabilityTargetingData.clear();
      viewabilityTargetingData.set(COSMO_URL, ROWS);
      resetVpGptTargeting();
    });

    afterEach(function () {
      window.googletag = originalGoogletag;
      detectDeviceTypeStub.restore();
      viewabilityTargetingData.clear();
      resetVpGptTargeting();
    });

    it('should not touch GPT when the flag is off', function () {
      expect(getTargeting(['gpt_lb_a'], { params: { advertiserTargeting: [VP] } })).to.deep.equal({ gpt_lb_a: LB_PREDICTION });
      expect(hooks).to.deep.equal([]);
      expect(pendingVpTargeting.size).to.equal(0);
    });

    it('should write existing matching slots right after the auction', function () {
      const lb = makeSlot('gpt_lb_a');
      const other = makeSlot('gpt_other');
      slots = [lb, other];

      getTargeting(['gpt_lb_a']);

      expect(lb.setConfig.calledOnceWith({ targeting: LB_PREDICTION })).to.equal(true);
      expect(other.setConfig.called).to.equal(false);
      expect(pendingVpTargeting.size).to.equal(0);
    });

    it('should write every existing slot sharing a code, even if they are requested separately', async function () {
      const first = makeSlot('first', ATF);
      const second = makeSlot('second', ATF);
      slots = [first, second];

      getTargeting([ATF]);
      await request(first);
      await request(second);

      expect(first.setConfig.calledOnceWith({ targeting: GAL_PREDICTION })).to.equal(true);
      expect(second.setConfig.calledOnceWith({ targeting: GAL_PREDICTION })).to.equal(true);
    });

    it('should write the returned keys to the matching requested slot only', async function () {
      const lb = makeSlot('gpt_lb_a');
      const other = makeSlot('gpt_other');

      expect(getTargeting(['gpt_lb_a'])).to.deep.equal({ gpt_lb_a: LB_PREDICTION });
      expect(lb.setConfig.called).to.equal(false);

      await request(lb, other);
      expect(lb.setConfig.calledOnceWith({ targeting: LB_PREDICTION })).to.equal(true);
      expect(other.setConfig.called).to.equal(false);
    });

    it('should set the prediction keys to null when a new result has none', async function () {
      const slot = makeSlot('gpt_lb_a');
      getTargeting(['gpt_lb_a']);
      await request(slot);
      viewabilityTargetingData.clear();

      expect(getTargeting(['gpt_lb_a'])).to.deep.equal({ gpt_lb_a: { mobian_vp_result: '1' } });
      await request(slot);
      expect(slot.setConfig.secondCall.args[0]).to.deep.equal({ targeting: { ...NULL_PREDICTION, mobian_vp_result: '1' } });
    });

    it('should register the hook once GPT loads after the auction', async function () {
      window.googletag = undefined;

      getTargeting(['gpt_lb_a', 'gpt_gal_a']);
      const queue = window.googletag.cmd;
      expect(queue).to.have.length(1);

      window.googletag = loadedGpt();
      queue.forEach((fn) => fn());
      const lb = makeSlot('gpt_lb_a');
      const gal = makeSlot('gpt_gal_a');

      await request(lb, gal);
      expect(lb.setConfig.calledOnceWith({ targeting: LB_PREDICTION })).to.equal(true);
      expect(gal.setConfig.calledOnceWith({ targeting: GAL_PREDICTION })).to.equal(true);
      expect(pendingVpTargeting.size).to.equal(0);
    });

    it('should keep codes that are not in the request pending', async function () {
      const lb = makeSlot('gpt_lb_a');
      const gal = makeSlot('gpt_gal_a');
      getTargeting(['gpt_lb_a', 'gpt_gal_a']);

      await request(lb);
      expect(lb.setConfig.calledOnceWith({ targeting: LB_PREDICTION })).to.equal(true);
      expect(gal.setConfig.called).to.equal(false);
      expect([...pendingVpTargeting.keys()]).to.deep.equal(['gpt_gal_a']);

      await request(gal);
      expect(gal.setConfig.calledOnceWith({ targeting: GAL_PREDICTION })).to.equal(true);
      expect(pendingVpTargeting.size).to.equal(0);
    });

    it('should write each value once', async function () {
      const slot = makeSlot('gpt_lb_a');
      getTargeting(['gpt_lb_a']);

      await request(slot);
      await request(slot);

      expect(slot.setConfig.callCount).to.equal(1);
    });

    it('should write only the newest value when a newer auction comes first', async function () {
      getTargeting(['gpt_lb_a']);
      viewabilityTargetingData.clear();
      getTargeting(['gpt_lb_a']);

      const slot = makeSlot('gpt_lb_a');
      await request(slot);

      expect(slot.setConfig.callCount).to.equal(1);
      expect(slot.setConfig.firstCall.args[0]).to.deep.equal({ targeting: { ...NULL_PREDICTION, mobian_vp_result: '1' } });
    });

    it('should write every requested slot that matches the code', async function () {
      const first = makeSlot('gpt_lb_a');
      const second = makeSlot('gpt_lb_a');
      getTargeting(['gpt_lb_a']);

      await request(first, second);

      expect(first.setConfig.calledOnceWith({ targeting: LB_PREDICTION })).to.equal(true);
      expect(second.setConfig.calledOnceWith({ targeting: LB_PREDICTION })).to.equal(true);
    });

    it('should register the request hook once', function () {
      getTargeting(['gpt_lb_a']);
      getTargeting(['gpt_gal_a']);
      getTargeting(['gpt_lb_a']);

      expect(hooks).to.have.length(1);
    });

    it('should use setConfig when the slot has the GPT config API', async function () {
      const slot = makeSlot('gpt_lb_a');
      getTargeting(['gpt_lb_a']);
      await request(slot);

      expect(slot.setConfig.called).to.equal(true);
      expect(slot.setTargeting.called).to.equal(false);
      expect(slot.updateTargetingFromMap.called).to.equal(false);
    });
  });

  describe('makeMemoizedFetch cache eviction', function () {
    it('should cache context data by the full page URL', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.success(mockResponse);
      });

      const memoizedFetch = makeMemoizedFetch();
      const originalHref = getPageUrl();

      try {
        history.pushState({}, '', '/cache-page?version=1#first');
        await memoizedFetch();
        await memoizedFetch();
        expect(fetchCount).to.equal(1, 'the same full URL should use the cached response');

        history.pushState({}, '', '/cache-page?version=2#first');
        await memoizedFetch();
        expect(fetchCount).to.equal(2, 'a different query string should trigger a fetch');

        history.pushState({}, '', '/cache-page?version=2#second');
        await memoizedFetch();
        expect(fetchCount).to.equal(3, 'a different fragment should trigger a fetch');
      } finally {
        history.replaceState({}, '', originalHref);
      }
    });

    it('should evict the oldest entry when cache exceeds maxSize', async function () {
      const maxSize = 2;
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.success(mockResponse);
      });

      const memoizedFetch = makeMemoizedFetch(maxSize);

      await memoizedFetch();
      expect(fetchCount).to.equal(1);

      await memoizedFetch();
      expect(fetchCount).to.equal(1);

      const originalHref = getPageUrl();
      try {
        history.pushState({}, '', '/page2');
        await memoizedFetch();
        expect(fetchCount).to.equal(2, 'new URL /page2 should trigger a fetch');

        history.pushState({}, '', '/page3');
        await memoizedFetch();
        expect(fetchCount).to.equal(3, 'new URL /page3 should trigger a fetch and evict the original URL');

        history.pushState({}, '', '/page2');
        await memoizedFetch();
        expect(fetchCount).to.equal(3, '/page2 should still be cached');

        history.pushState({}, '', originalHref);
        await memoizedFetch();
        expect(fetchCount).to.equal(4, 'original URL was evicted and requires a new fetch');
      } finally {
        history.replaceState({}, '', originalHref);
      }
    });

    it('should fall back to MAX_CACHE_SIZE when given an invalid maxSize', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.success(mockResponse);
      });

      const memoizedFetch = makeMemoizedFetch(NaN);
      const originalHref = getPageUrl();

      try {
        for (let i = 0; i < MAX_CACHE_SIZE; i++) {
          history.pushState({}, '', `/invalid-size-${i}`);
          await memoizedFetch();
        }
        expect(fetchCount).to.equal(MAX_CACHE_SIZE, 'should fetch once per unique URL');

        history.pushState({}, '', '/invalid-size-5');
        await memoizedFetch();
        expect(fetchCount).to.equal(MAX_CACHE_SIZE, 'revisiting a cached URL should not fetch again');

        history.pushState({}, '', '/invalid-size-overflow');
        await memoizedFetch();
        expect(fetchCount).to.equal(MAX_CACHE_SIZE + 1, 'new URL beyond limit should fetch and evict oldest (URL 0)');

        history.pushState({}, '', '/invalid-size-0');
        await memoizedFetch();
        expect(fetchCount).to.equal(MAX_CACHE_SIZE + 2, 'URL 0 was evicted and requires a new fetch');

        history.pushState({}, '', '/invalid-size-5');
        await memoizedFetch();
        expect(fetchCount).to.equal(MAX_CACHE_SIZE + 2, 'URL 5 should still be cached');
      } finally {
        history.replaceState({}, '', originalHref);
      }
    });

    it('should floor fractional maxSize to an integer', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.success(mockResponse);
      });

      const memoizedFetch = makeMemoizedFetch(1.9);
      const originalHref = getPageUrl();

      try {
        await memoizedFetch();
        expect(fetchCount).to.equal(1);

        history.pushState({}, '', '/fractional-page2');
        await memoizedFetch();
        expect(fetchCount).to.equal(2);

        history.pushState({}, '', originalHref);
        await memoizedFetch();
        expect(fetchCount).to.equal(3);
      } finally {
        history.replaceState({}, '', originalHref);
      }
    });

    it('should share a single in-flight request for concurrent calls to the same URL', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        setTimeout(() => callbacks.success(mockResponse), 10);
      });

      const memoizedFetch = makeMemoizedFetch();
      const [result1, result2, result3] = await Promise.all([
        memoizedFetch(),
        memoizedFetch(),
        memoizedFetch(),
      ]);

      expect(fetchCount).to.equal(1);
      expect(result1).to.deep.equal(mockContextData);
      expect(result2).to.deep.equal(mockContextData);
      expect(result3).to.deep.equal(mockContextData);
    });

    it('should delete failed cache entries so subsequent calls refetch after an error', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.error(new Error('network error'));
      });

      const memoizedFetch = makeMemoizedFetch();

      const firstResult = await memoizedFetch();
      expect(fetchCount).to.equal(1);
      expect(firstResult).to.deep.equal({});

      const secondResult = await memoizedFetch();
      expect(fetchCount).to.equal(2, 'cache entry was cleared on error so a new fetch should occur');
      expect(secondResult).to.deep.equal({});
    });

    it('should share a failing in-flight request across concurrent callers and allow a new fetch afterward', async function () {
      let fetchCount = 0;
      let shouldError = true;

      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        if (shouldError) {
          setTimeout(() => callbacks.error(new Error('server error')), 10);
        } else {
          setTimeout(() => callbacks.success(mockResponse), 10);
        }
      });

      const memoizedFetch = makeMemoizedFetch();

      const [result1, result2, result3] = await Promise.all([
        memoizedFetch(),
        memoizedFetch(),
        memoizedFetch(),
      ]);

      expect(fetchCount).to.equal(1, 'concurrent callers should share a single in-flight request');
      expect(result1).to.deep.equal({});
      expect(result2).to.deep.equal({});
      expect(result3).to.deep.equal({});

      shouldError = false;
      const value = await memoizedFetch();

      expect(fetchCount).to.equal(2, 'cache entry was cleared on error so a new fetch should occur');
      expect(value).to.deep.equal(mockContextData);
    });
  });

  describe('request cache integration', function () {
    it('should share context and IVT requests between init and getBidRequestData and only key context by URL', async function () {
      const originalHref = getPageUrl();
      const requestedUrls = [];
      const mockIvtResponse = JSON.stringify({ results: { mobian_tq: 1 } });
      const rawConfig = {
        params: {
          includeTrafficQuality: true,
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      };
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        requestedUrls.push(url);
        if (url.startsWith('https://quality.outcomes.net/')) {
          callbacks.success(mockIvtResponse);
        } else {
          callbacks.success(mockResponse);
        }
      });

      try {
        history.pushState({}, '', '/mobian-cache-integration');
        mobianBrandSafetySubmodule.init(rawConfig);
        await new Promise((resolve) => {
          mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, resolve, rawConfig);
        });

        expect(requestedUrls.filter((url) => url.startsWith('https://prebid.outcomes.net/')).length).to.equal(1);
        expect(requestedUrls.filter((url) => url.startsWith('https://quality.outcomes.net/')).length).to.equal(1);

        history.pushState({}, '', '/mobian-cache-integration-next');
        await new Promise((resolve) => {
          mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, resolve, rawConfig);
        });

        expect(requestedUrls.filter((url) => url.startsWith('https://prebid.outcomes.net/')).length).to.equal(2);
        expect(requestedUrls.filter((url) => url.startsWith('https://quality.outcomes.net/')).length).to.equal(1);
      } finally {
        history.replaceState({}, '', originalHref);
      }
    });
  });
});
