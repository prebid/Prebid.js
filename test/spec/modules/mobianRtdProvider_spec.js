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
  fetchViewabilityData,
  getPageUrl,
  getConfig,
  getContextData,
  makeMemoizedFetch,
  makeMemoizedViewabilityFetch,
  makeContextDataToKeyValuesReducer,
  makeDataFromResponse,
  makeViewabilityDataFromResponse,
  mobianBrandSafetySubmodule,
  setTargeting,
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

  const mockViewabilityResponse = JSON.stringify({
    results: {
      viewability: {
        status: 'known',
        level: 'placement',
        likely_viewable: true,
        probability: 0.72,
        bucket_percent: 70,
        sample_count: 42,
        effective_samples: 38.5,
        confidence: 'medium',
        updated_at: '2026-09-17T14:30:00Z'
      }
    }
  });

  const mockViewabilityData = {
    likely_viewable: 'true',
    probability: '0.72',
    bucket_percent: '70',
    confidence: 'medium',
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

  describe('fetchViewabilityData', function () {
    it('should request viewability using the full page URL, placement source, and ad unit code', async function () {
      const pageUrl = 'https://example.com/viewability-page?ignored=true#ignored';
      let requestedUrl;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function(url, callbacks) {
        requestedUrl = url;
        callbacks.success(mockViewabilityResponse);
      });

      const viewabilityData = await fetchViewabilityData(pageUrl, 'ad-unit-1', 'gam_ad_unit');
      expect(viewabilityData).to.equal(mockViewabilityResponse);
      expect(requestedUrl).to.equal(`https://quality.outcomes.net/api/prebid/v1/viewability?url=${encodeURIComponent(pageUrl)}&placement_source=gam_ad_unit&placement_id=ad-unit-1`);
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
    [
      { response: mockViewabilityResponse, description: 'JSON text' },
      { response: JSON.parse(mockViewabilityResponse), description: 'an object' },
    ].forEach(({ response, description }) => {
      it(`should format viewability data from ${description}`, function () {
        const data = makeViewabilityDataFromResponse(response);
        expect(data).to.deep.equal(mockViewabilityData);
      });
    });

    [
      { response: { results: { viewability: { status: 'unknown' } } }, description: 'an unknown response' },
      { response: { results: { viewability: { status: 'known', likely_viewable: true } } }, description: 'a known response missing fields' },
      { response: { results: {} }, description: 'a response without viewability' },
    ].forEach(({ response, description }) => {
      it(`should return no targeting data for ${description}`, function () {
        const data = makeViewabilityDataFromResponse(response);
        expect(data).to.deep.equal({});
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
          viewabilityTargetingPlacementSource: 'gam_ad_unit',
          publisherTargeting: true,
          advertiserTargeting: true,
        }
      });
      expect(config).to.deep.equal({
        prefix: 'mobian',
        publisherTargeting: CONTEXT_KEYS,
        advertiserTargeting: [...CONTEXT_KEYS, ...VIEWABILITY_KEYS],
        viewabilityTargetingPlacementSource: 'gam_ad_unit',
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
    let getViewabilityDataStub;

    beforeEach(function () {
      getContextDataStub = sinon.stub(dep, 'getContextData');
      getTrafficQualityDataStub = sinon.stub(dep, 'getTrafficQualityData');
      getViewabilityDataStub = sinon.stub(dep, 'getViewabilityData');
    });

    afterEach(function () {
      getContextDataStub.restore();
      getTrafficQualityDataStub.restore();
      getViewabilityDataStub.restore();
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

    it('should request viewability once per unique ad unit and expose targeting through RTD', async function () {
      getViewabilityDataStub.resolves(mockViewabilityData);
      const callback = sinon.spy();
      const rawConfig = {
        params: {
          includeViewabilityTargeting: true,
          viewabilityTargetingPlacementSource: 'gam_ad_unit',
          publisherTargeting: false,
          advertiserTargeting: true,
        }
      };
      bidReqConfig.adUnits = [
        { code: 'ad-unit-1' },
        { code: 'ad-unit-1' },
        { code: 'ad-unit-2' },
      ];

      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(getViewabilityDataStub.callCount).to.equal(2);
      expect(getViewabilityDataStub.calledWith(getPageUrl(), 'ad-unit-1', 'gam_ad_unit')).to.equal(true);
      expect(getViewabilityDataStub.calledWith(getPageUrl(), 'ad-unit-2', 'gam_ad_unit')).to.equal(true);
      expect(mobianBrandSafetySubmodule.getTargetingData(['ad-unit-1', 'ad-unit-2'], rawConfig)).to.deep.equal({
        'ad-unit-1': {
          mobian_vp_likely_viewable: 'true',
          mobian_vp_probability: '0.72',
          mobian_vp_bucket_percent: '70',
          mobian_vp_confidence: 'medium',
        },
        'ad-unit-2': {
          mobian_vp_likely_viewable: 'true',
          mobian_vp_probability: '0.72',
          mobian_vp_bucket_percent: '70',
          mobian_vp_confidence: 'medium',
        },
      });
      expect(setKeyValueSpy.called).to.equal(false);
      expect(callback.calledOnce).to.equal(true);
      expect(mobianBrandSafetySubmodule.getTargetingData(['ad-unit-1', 'ad-unit-2'], rawConfig)).to.deep.equal({
        'ad-unit-1': {
          mobian_vp_likely_viewable: 'true',
          mobian_vp_probability: '0.72',
          mobian_vp_bucket_percent: '70',
          mobian_vp_confidence: 'medium',
        },
        'ad-unit-2': {
          mobian_vp_likely_viewable: 'true',
          mobian_vp_probability: '0.72',
          mobian_vp_bucket_percent: '70',
          mobian_vp_confidence: 'medium',
        },
      });
    });

    it('should skip viewability requests when viewabilityTargetingPlacementSource is missing', async function () {
      const callback = sinon.spy();
      const rawConfig = {
        params: {
          includeViewabilityTargeting: true,
          publisherTargeting: false,
          advertiserTargeting: true,
        }
      };
      bidReqConfig.adUnits = [{ code: 'ad-unit-1' }];

      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(getViewabilityDataStub.called).to.equal(false);
      expect(callback.calledOnce).to.equal(true);
    });

    it('should discard failed viewability requests without discarding successful targeting', async function () {
      getViewabilityDataStub.callsFake((pageUrl, adUnitCode) => adUnitCode === 'ad-unit-1'
        ? Promise.reject(new Error('viewability failure'))
        : Promise.resolve(mockViewabilityData));
      const callback = sinon.spy();
      const rawConfig = {
        params: {
          includeViewabilityTargeting: true,
          viewabilityTargetingPlacementSource: 'gam_ad_unit',
          publisherTargeting: false,
          advertiserTargeting: true,
        }
      };
      bidReqConfig.adUnits = [{ code: 'ad-unit-1' }, { code: 'ad-unit-2' }];

      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mobianBrandSafetySubmodule.getTargetingData(['ad-unit-1', 'ad-unit-2'], rawConfig)).to.deep.equal({
        'ad-unit-2': {
          mobian_vp_likely_viewable: 'true',
          mobian_vp_probability: '0.72',
          mobian_vp_bucket_percent: '70',
          mobian_vp_confidence: 'medium',
        },
      });
      expect(setKeyValueSpy.called).to.equal(false);
      expect(callback.calledOnce).to.equal(true);
    });

    it('should request explicitly targeted viewability without the include flag', async function () {
      const callback = sinon.spy();
      const rawConfig = {
        params: {
          viewabilityTargetingPlacementSource: 'gam_ad_unit',
          publisherTargeting: false,
          advertiserTargeting: [VP],
        }
      };
      bidReqConfig.adUnits = [{ code: 'ad-unit-1' }];

      getViewabilityDataStub.resolves(mockViewabilityData);
      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, rawConfig);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(getViewabilityDataStub.calledWith(getPageUrl(), 'ad-unit-1', 'gam_ad_unit')).to.equal(true);
      expect(mobianBrandSafetySubmodule.getTargetingData(['ad-unit-1'], rawConfig)).to.deep.equal({
        'ad-unit-1': {
          mobian_vp_likely_viewable: 'true',
          mobian_vp_probability: '0.72',
          mobian_vp_bucket_percent: '70',
          mobian_vp_confidence: 'medium',
        },
      });
      expect(setKeyValueSpy.called).to.equal(false);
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
    it('should evict the oldest entry at the configured viewability cache size', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.success(mockViewabilityResponse);
      });
      const maxSize = 3;
      const memoizedFetch = makeMemoizedViewabilityFetch(maxSize);
      const pageUrl = (suffix) => `https://example.com/viewability-cache-size-${suffix}`;

      for (let i = 0; i < maxSize; i++) {
        await memoizedFetch(pageUrl(i), 'ad-unit-1', 'gam_ad_unit');
      }
      expect(fetchCount).to.equal(maxSize);

      await memoizedFetch(pageUrl('overflow'), 'ad-unit-1', 'gam_ad_unit');
      expect(fetchCount).to.equal(maxSize + 1);

      await memoizedFetch(pageUrl(0), 'ad-unit-1', 'gam_ad_unit');
      expect(fetchCount).to.equal(maxSize + 2);
    });

    it('should cache by full page URL, ad unit code, and placement source', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        callbacks.success(mockViewabilityResponse);
      });
      const memoizedFetch = makeMemoizedViewabilityFetch();
      const pageUrl = 'https://example.com/viewability-cache-page';

      await memoizedFetch(pageUrl, 'ad-unit-1', 'gam_ad_unit');
      await memoizedFetch(pageUrl, 'ad-unit-1', 'gam_ad_unit');
      expect(fetchCount).to.equal(1, 'the same URL and ad unit should use the cached response');

      await memoizedFetch(pageUrl, 'ad-unit-2', 'gam_ad_unit');
      expect(fetchCount).to.equal(2, 'a different ad unit should trigger a fetch');

      await memoizedFetch(pageUrl, 'ad-unit-1', 'other_source');
      expect(fetchCount).to.equal(3, 'a different placement source should trigger a fetch');

      await memoizedFetch(`${pageUrl}-next`, 'ad-unit-1', 'gam_ad_unit');
      expect(fetchCount).to.equal(4, 'a different URL should trigger a fetch');
    });

    it('should retry a failed viewability request on a later invocation', async function () {
      let fetchCount = 0;
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns(function (url, callbacks) {
        fetchCount++;
        if (fetchCount === 1) {
          callbacks.error(new Error('viewability failure'));
        } else {
          callbacks.success(mockViewabilityResponse);
        }
      });
      const memoizedFetch = makeMemoizedViewabilityFetch();

      expect(await memoizedFetch(getPageUrl(), 'ad-unit-1', 'gam_ad_unit')).to.deep.equal({});
      expect(await memoizedFetch(getPageUrl(), 'ad-unit-1', 'gam_ad_unit')).to.deep.equal(mockViewabilityData);
      expect(fetchCount).to.equal(2);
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

  describe('publisher targeting across navigation', function () {
    const responses = {
      '/mobian-safe': { mobianRisk: 'low', mobianThemes: ['food'] },
      '/mobian-unsafe': { mobianRisk: 'high', mobianContentCategories: ['terrorism'] },
    };
    const rawConfig = { params: { publisherTargeting: true, advertiserTargeting: true } };
    let originalHref;
    let pageTargeting;
    let pending;

    function respond(path) {
      pending.filter((request) => request.path === path)
        .forEach((request) => request.success(JSON.stringify({ results: responses[path] })));
    }

    beforeEach(function () {
      originalHref = getPageUrl();
      pageTargeting = {};
      pending = [];
      setKeyValueSpy.restore();
      setKeyValueSpy = sinon.stub(gptUtils, 'setKeyValue').callsFake((key, value) => {
        if (value == null) {
          delete pageTargeting[key];
        } else {
          pageTargeting[key] = value;
        }
      });
      sinon.stub(dep, 'getContextData').callsFake(makeMemoizedFetch());
      ajaxStub = sinon.stub(dep, 'ajaxBuilder').returns((url, { success }) => {
        pending.push({ path: new URL(new URL(url).searchParams.get('url')).pathname, success });
      });
    });

    afterEach(function () {
      dep.getContextData.restore();
      history.replaceState({}, '', originalHref);
      mobianBrandSafetySubmodule.init({ params: { publisherTargeting: false } });
    });

    function auction(config = rawConfig) {
      return new Promise((resolve) => mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, resolve, config));
    }

    it('should replace the previous page\'s targeting on the next auction', async function () {
      history.pushState({}, '', '/mobian-safe');
      mobianBrandSafetySubmodule.init(rawConfig);
      const first = auction();
      respond('/mobian-safe');
      await first;
      expect(pageTargeting).to.deep.equal({ mobian_risk: 'low', mobian_sentiment: 'unknown', mobian_themes: ['food'] });

      history.pushState({}, '', '/mobian-unsafe');
      const second = auction();
      expect(pageTargeting).to.deep.equal({});
      respond('/mobian-unsafe');
      await second;
      expect(pageTargeting).to.deep.equal({ mobian_risk: 'high', mobian_sentiment: 'unknown', mobian_categories: ['terrorism'] });
    });

    it('should ignore a response that arrives after the page has changed', async function () {
      history.pushState({}, '', '/mobian-safe');
      mobianBrandSafetySubmodule.init(rawConfig);
      const first = auction();
      history.pushState({}, '', '/mobian-unsafe');
      const second = auction();
      respond('/mobian-unsafe');
      await second;
      respond('/mobian-safe');
      await first;
      expect(pageTargeting.mobian_risk).to.equal('high');
      expect(pageTargeting).to.not.have.property('mobian_themes');
    });

    it('should hold the auction for publisher targeting when advertiser targeting is off', async function () {
      const publisherOnly = { params: { publisherTargeting: true, advertiserTargeting: false } };
      history.pushState({}, '', '/mobian-safe');
      mobianBrandSafetySubmodule.init(publisherOnly);
      const callback = sinon.spy();
      mobianBrandSafetySubmodule.getBidRequestData(bidReqConfig, callback, publisherOnly);
      await Promise.resolve();
      expect(callback.called).to.equal(false);
      respond('/mobian-safe');
      await auction(publisherOnly);
      expect(callback.calledOnce).to.equal(true);
      expect(pageTargeting.mobian_risk).to.equal('low');
      expect(bidReqConfig.ortb2Fragments.global.site.ext.data).to.deep.equal({});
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
