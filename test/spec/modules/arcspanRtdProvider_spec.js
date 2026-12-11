import * as refererDetection from 'src/refererDetection.js';
import { config as pbConfig } from 'src/config.js';
import sinon from 'sinon';
import { arcspanSubmodule } from 'modules/arcspanRtdProvider.js';
import { expect } from 'chai';
import { loadExternalScriptStub } from 'test/mocks/adloaderStub.js';

describe('arcspanRtdProvider', function () {
  describe('init', function () {
    afterEach(function () {
      window.arcobj1 = undefined;
      window.arcobj2 = undefined;
    });

    it('successfully initializes with a valid silo ID', function () {
      expect(arcspanSubmodule.init(getGoodConfig())).to.equal(true);
      expect(loadExternalScriptStub.called).to.be.ok;
      expect(loadExternalScriptStub.args[0][0]).to.deep.equal('https://silo13.p7cloud.net/as.js');
      loadExternalScriptStub.resetHistory();
    });

    it('fails to initialize with a missing silo ID', function () {
      expect(arcspanSubmodule.init(getBadConfig())).to.equal(false);
      expect(loadExternalScriptStub.called).to.be.not.ok;
      loadExternalScriptStub.resetHistory();
    });

    it('drops localhost script for test silo', function () {
      expect(arcspanSubmodule.init(getTestConfig())).to.equal(true);
      expect(loadExternalScriptStub.called).to.be.ok;
      expect(loadExternalScriptStub.args[0][0]).to.deep.equal('https://localhost:8080/as.js');
      loadExternalScriptStub.resetHistory();
    });
  });

  describe('alterBidRequests', function () {
    afterEach(function () {
      window.arcobj1 = undefined;
      window.arcobj2 = undefined;
    });

    it('alters the bid request 1', function () {
      setIAB({
        raw: {
          images: [
            'Religion & Spirituality',
            'Medical Health>Substance Abuse',
            'Religion & Spirituality>Astrology',
            'Medical Health',
            'Events & Attractions',
          ],
        },
        codes: {
          images: ['IAB23-10', 'IAB7', 'IAB7-42', 'IAB15-1'],
        },
        newcodes: {
          images: ['150', '453', '311', '456', '286'],
        },
      });

      var reqBidsConfigObj = {};
      reqBidsConfigObj.ortb2Fragments = {};
      reqBidsConfigObj.ortb2Fragments.global = {};
      arcspanSubmodule.getBidRequestData(reqBidsConfigObj, function () {
        expect(reqBidsConfigObj.ortb2Fragments.global.site.name).to.equal(
          'arcspan'
        );
        expect(reqBidsConfigObj.ortb2Fragments.global.site.keywords).to.equal(
          'Religion & Spirituality,Medical Health>Substance Abuse,Religion & Spirituality>Astrology,Medical Health,Events & Attractions'
        );
        expect(reqBidsConfigObj.ortb2Fragments.global.site.content.data[0].ext.segtax).to.equal(6);
        expect(reqBidsConfigObj.ortb2Fragments.global.site.cat).to.eql([
          'IAB23_10',
          'IAB7',
          'IAB7_42',
          'IAB15_1',
        ]);
        expect(reqBidsConfigObj.ortb2Fragments.global.site.sectioncat).to.eql([
          'IAB23_10',
          'IAB7',
          'IAB7_42',
          'IAB15_1'
        ]);
        expect(reqBidsConfigObj.ortb2Fragments.global.site.pagecat).to.eql([
          'IAB23_10',
          'IAB7',
          'IAB7_42',
          'IAB15_1',
        ]);
        expect(reqBidsConfigObj.ortb2Fragments.global.site.content.data[0].segment).to.eql([
          { id: '150' },
          { id: '453' },
          { id: '311' },
          { id: '456' },
          { id: '286' }
        ]);
      });
    });

    it('alters the bid request 2', function () {
      setIAB({
        raw: { text: ['Sports', 'Sports>Soccer'] },
        codes: { text: ['IAB17', 'IAB17-44'] },
        newcodes: { text: ['483', '533'] },
      });

      var reqBidsConfigObj = {};
      reqBidsConfigObj.ortb2Fragments = {};
      reqBidsConfigObj.ortb2Fragments.global = {};
      arcspanSubmodule.getBidRequestData(reqBidsConfigObj, function () {
        expect(reqBidsConfigObj.ortb2Fragments.global.site.name).to.equal(
          'arcspan'
        );
        expect(reqBidsConfigObj.ortb2Fragments.global.site.keywords).to.equal(
          'Sports,Sports>Soccer'
        );
        expect(reqBidsConfigObj.ortb2Fragments.global.site.content.data[0].ext.segtax).to.equal(6);
        expect(reqBidsConfigObj.ortb2Fragments.global.site.cat).to.eql([
          'IAB17',
          'IAB17_44',
        ]);
        expect(reqBidsConfigObj.ortb2Fragments.global.site.sectioncat).to.eql([
          'IAB17',
          'IAB17_44'
        ]);
        expect(reqBidsConfigObj.ortb2Fragments.global.site.pagecat).to.eql([
          'IAB17',
          'IAB17_44',
        ]);
        expect(reqBidsConfigObj.ortb2Fragments.global.site.content.data[0].segment).to.eql([
          { id: '483' },
          { id: '533' }
        ]);
      });
    });
  });
});

function getGoodConfig() {
  return {
    name: 'arcspan',
    waitForIt: true,
    params: {
      silo: 13,
    },
  };
}

function getBadConfig() {
  return {
    name: 'arcspan',
    waitForIt: true,
    params: {
      notasilo: 1,
    },
  };
}

function getTestConfig() {
  return {
    name: 'arcspan',
    waitForIt: true,
    params: {
      silo: 'test',
    },
  };
}

function setIAB(vjson) {
  window.arcobj2 = {};
  window.arcobj2.cat = 0;
  if (typeof vjson.codes !== 'undefined') {
    window.arcobj2.cat = 1;
    if (typeof vjson.codes.images !== 'undefined') {
      vjson.codes.images.forEach(function f(e, i) {
        vjson.codes.images[i] = e.replace('-', '_');
      });
    }
    if (typeof vjson.codes.text !== 'undefined') {
      vjson.codes.text.forEach(function f(e, i) {
        vjson.codes.text[i] = e.replace('-', '_');
      });
    }
    window.arcobj2.sampled = 1;
    window.arcobj1 = {};
    window.arcobj1.page_iab_codes = vjson.codes;
    window.arcobj1.page_iab = vjson.raw;
    window.arcobj1.page_iab_newcodes = vjson.newcodes;
  }
}

describe('arcspanRtdProvider page URL', function () {
  let sandbox;
  beforeEach(function () {
    sandbox = sinon.createSandbox();
  });
  afterEach(function () {
    sandbox.restore();
    pbConfig.resetConfig();
  });
  function stubFrameLocation() {
    sandbox.stub(refererDetection, 'getRefererInfo').returns({ frameLocation: 'https://frame.example/article?id=1', page: 'https://page.example/', ref: 'https://ref.example/' });
  }

  const CORE_SITE = { page: 'https://core.example/page?x=1', domain: 'core.example', ref: 'https://core-ref.example/' };

  function run() {
    window.arcobj1 = { page_iab: { images: ['Medical Health'] }, page_iab_codes: { images: ['IAB7'] }, page_iab_newcodes: { images: ['286'] } };
    const req = { ortb2Fragments: { global: { site: { ...CORE_SITE } } } };
    arcspanSubmodule.getBidRequestData(req, () => {});
    window.arcobj1 = undefined;
    return req.ortb2Fragments.global.site;
  }

  it('writes site.page, site.domain and site.ref from refererInfo', function () {
    stubFrameLocation();
    const site = run();
    expect(site.page).to.equal('https://frame.example/article?id=1');
    expect(site.domain).to.equal('frame.example');
    expect(site.ref).to.equal('https://ref.example/');
  });

  it('leaves the page fields already in global FPD alone when transmitPageDetail is denied', function () {
    const getRefererInfo = sandbox.spy(refererDetection, 'getRefererInfo');
    pbConfig.setConfig({ pageDetail: { reduce: true } });
    const site = run();
    expect(site).to.include(CORE_SITE);
    expect(site.name).to.equal('arcspan');
    expect(getRefererInfo.called).to.be.false;
  });
});
