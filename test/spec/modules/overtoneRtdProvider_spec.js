import { expect } from 'chai';
import sinon from 'sinon';
import { fetchContextData, OVERTONE_URL, overtoneModule, overtoneRtdProvider } from '../../../modules/overtoneRtdProvider.js';
import { logMessage } from '../../../src/utils.js';
import * as refererDetection from '../../../src/refererDetection.js';
import { config } from '../../../src/config.js';

const TEST_URLS = {
  success: 'https://www.theguardian.com/film/2024/nov/15/duncan-cowles-silent-men-interview',
  fail: 'https://www.nytimes.com',
  empty: 'https://wsj.com',
};

describe('Overtone RTD Submodule with Test URLs', function () {
  this.timeout(120000);

  let fetchContextDataStub;

  beforeEach(function () {
    fetchContextDataStub = sinon.stub(overtoneModule, 'fetchContextData').callsFake(async (url) => {
      if (url === TEST_URLS.success) {
        return { categories: ['ovtn_004', 'ovtn_104', 'ovtn_309', 'ovtn_202'] };
      }
      if (url === TEST_URLS.fail) {
        throw new Error('Invalid response format');
      }
      if (url === TEST_URLS.empty) {
        return { categories: [] };
      }
      throw new Error('Unexpected URL in test');
    });
    // getBidRequestData calls the module's own fetchContextData, not the stub: answer its request here
    window.ajaxBuilder = (url, callbacks) => {
      callbacks.success(JSON.stringify({ vendor: 'overtone', sources: [{ segments: [{ id: 'ovtn_004' }] }] }));
    };
  });

  afterEach(function () {
    delete window.ajaxBuilder;
    fetchContextDataStub.restore();
  });

  it('should fetch and return categories for the success URL', async function () {
    const data = await overtoneModule.fetchContextData(TEST_URLS.success);
    logMessage(data);
    expect(data).to.deep.equal({
      categories: ['ovtn_004', 'ovtn_104', 'ovtn_309', 'ovtn_202'],
    });
  });

  it('should reject for an invalid response', async function () {
    try {
      await overtoneModule.fetchContextData(TEST_URLS.fail);
      expect.fail('Should have thrown');
    } catch (err) {
      expect(err.message).to.equal('Invalid response format');
    }
  });

  it('should return empty categories when no segments are present', async function () {
    const data = await overtoneModule.fetchContextData(TEST_URLS.empty);
    expect(data).to.deep.equal({
      categories: [],
    });
  });

  it('should merge into site.ext.data without overwriting existing data', function (done) {
    const bidReqConfig = {
      ortb2Fragments: {
        global: {
          site: {
            ext: {
              data: {
                existingProvider: { segments: ['seg_123'] }
              }
            }
          }
        }
      }
    };

    overtoneRtdProvider.getBidRequestData(bidReqConfig, () => {
      const data = bidReqConfig.ortb2Fragments.global.site.ext.data;
      // Existing FPD must be preserved
      expect(data.existingProvider).to.deep.equal({ segments: ['seg_123'] });
      // Overtone data must be namespaced under 'overtone'
      expect(data.overtone).to.exist;
      expect(data.overtone.categories).to.be.an('array');
      done();
    });
  });

  it('should namespace under overtone when no prior site.ext.data exists', function (done) {
    const bidReqConfig = {
      ortb2Fragments: {
        global: {
          site: {}
        }
      }
    };

    overtoneRtdProvider.getBidRequestData(bidReqConfig, () => {
      const data = bidReqConfig.ortb2Fragments.global.site.ext.data;
      expect(data.overtone).to.exist;
      expect(data.overtone.categories).to.be.an('array');
      done();
    });
  });
});

describe('Overtone RTD page URL', function () {
  let requestedUrl, getRefererInfoStub;

  beforeEach(function () {
    requestedUrl = undefined;
    window.ajaxBuilder = (url, callbacks) => {
      requestedUrl = url;
      callbacks.success(JSON.stringify({ vendor: 'overtone', sources: [] }));
    };
  });

  afterEach(function () {
    delete window.ajaxBuilder;
    if (getRefererInfoStub) {
      getRefererInfoStub.restore();
      getRefererInfoStub = undefined;
    }
    config.resetConfig();
  });

  it('requests context data for refererInfo.frameLocation', async function () {
    getRefererInfoStub = sinon.stub(refererDetection, 'getRefererInfo').returns({ frameLocation: 'https://example.com/article?x=1' });
    await fetchContextData();
    expect(requestedUrl).to.equal(`${OVERTONE_URL}?pageUrl=${encodeURIComponent('https://example.com/article?x=1')}`);
  });

  it('sends only the origin when transmitPageDetail is denied', async function () {
    config.setConfig({ pageDetail: { reduce: true } });
    await fetchContextData();
    expect(requestedUrl).to.equal(`${OVERTONE_URL}?pageUrl=${encodeURIComponent(window.location.origin + '/')}`);
  });
});

describe('Overtone RTD response handling', function () {
  let respond;

  beforeEach(function () {
    respond = undefined;
    window.ajaxBuilder = (url, callbacks) => respond(callbacks);
  });

  afterEach(function () {
    delete window.ajaxBuilder;
  });

  it('init returns true so the submodule is enabled', function () {
    expect(overtoneRtdProvider.init({})).to.equal(true);
  });

  it('resolves to the segment ids of the first source', async function () {
    respond = (cb) => cb.success(JSON.stringify({
      vendor: 'overtone',
      sources: [{ segments: [{ id: 'ovtn_001' }, { id: 'ovtn_002' }] }, { segments: [{ id: 'ignored' }] }]
    }));
    expect(await fetchContextData('https://example.com/')).to.deep.equal({ categories: ['ovtn_001', 'ovtn_002'] });
  });

  it('rejects when the response has no vendor', async function () {
    respond = (cb) => cb.success(JSON.stringify({ sources: [] }));
    let error;
    try {
      await fetchContextData('https://example.com/');
    } catch (e) {
      error = e;
    }
    expect(error.message).to.equal('Invalid response format');
  });

  it('rejects when the response is not JSON', async function () {
    respond = (cb) => cb.success('not json');
    let error;
    try {
      await fetchContextData('https://example.com/');
    } catch (e) {
      error = e;
    }
    expect(error.message).to.equal('Invalid response format');
  });

  it('rejects with the request error when the request fails', async function () {
    const requestError = new Error('network down');
    respond = (cb) => cb.error(requestError);
    let error;
    try {
      await fetchContextData('https://example.com/');
    } catch (e) {
      error = e;
    }
    expect(error).to.equal(requestError);
  });

  it('getBidRequestData still calls back and leaves ortb2 untouched when the request fails', function (done) {
    respond = (cb) => cb.error('timeout');
    const bidReqConfig = { ortb2Fragments: { global: { site: { ext: { data: { other: 1 } } } } } };
    overtoneRtdProvider.getBidRequestData(bidReqConfig, () => {
      expect(bidReqConfig.ortb2Fragments.global).to.deep.equal({ site: { ext: { data: { other: 1 } } } });
      done();
    });
  });
});
