import {
  adRenderBlockSubmodule,
  registerAdRestrictions,
  getAdRestrictions,
  resetAdRenderBlockState,
  detectWithBait,
  detectWithIframe,
  detectAdRenderBlock,
  isLayoutUsable,
  alterBidRequests,
  BAIT_CLASSES
} from 'modules/adRenderBlockRtdProvider.js';
import { expect } from 'chai';
import sinon from 'sinon';
import { getGlobal } from 'src/prebidGlobal.js';
import { config } from 'src/config.js';
import * as rtdModule from 'modules/rtdModule/index.js';

// Headless / jsdom reports 0 for every layout property, so the DOM probes are exercised against an
// injectable fake document whose "blocked" state we control.
function fakeDoc({ blocked }) {
  const created = [];
  const body = {
    appendChild(el) { el.parentNode = body; created.push(el); },
    removeChild(el) { el.parentNode = null; }
  };
  const doc = {
    body,
    documentElement: body,
    defaultView: { getComputedStyle: () => ({ display: 'block', visibility: 'visible', position: 'absolute' }) },
    createElement() {
      return {
        ownerDocument: doc,
        style: {},
        className: '',
        parentNode: null,
        setAttribute() {},
        offsetParent: blocked ? null : body,
        offsetHeight: blocked ? 0 : 1,
        offsetWidth: blocked ? 0 : 1,
        clientHeight: blocked ? 0 : 1
      };
    },
    getElementById() {
      return blocked ? null : (created[created.length - 1] || {});
    }
  };
  return doc;
}

describe('adRenderBlock RTD provider', () => {
  beforeEach(() => {
    resetAdRenderBlockState();
  });

  describe('submodule shape', () => {
    it('registers under the expected name with getBidRequestData', () => {
      expect(adRenderBlockSubmodule.name).to.equal('adRenderBlock');
      expect(adRenderBlockSubmodule.getBidRequestData).to.be.a('function');
      expect(adRenderBlockSubmodule.init()).to.equal(true);
    });
  });

  describe('registerAdRestrictions / getAdRestrictions', () => {
    it('stores a valid restriction and returns the registry size', () => {
      expect(registerAdRestrictions({ type: 'extension', scope: 'full' })).to.equal(1);
      expect(getAdRestrictions()).to.deep.include({ type: 'extension', scope: 'full' });
    });

    it('rejects invalid input', () => {
      expect(registerAdRestrictions(null)).to.equal(undefined);
      expect(registerAdRestrictions({})).to.equal(undefined);
      expect(registerAdRestrictions({ type: 'extension' })).to.equal(undefined);
      expect(getAdRestrictions()).to.have.length(0);
    });

    it('returns a copy, not the live array', () => {
      registerAdRestrictions({ type: 'browser', scope: 'partial' });
      getAdRestrictions().push({ type: 'other', scope: 'full' });
      expect(getAdRestrictions()).to.have.length(1);
    });
  });

  describe('detection probes', () => {
    it('bait probe reports blocked only when the box collapses', () => {
      expect(detectWithBait(fakeDoc({ blocked: true }))).to.equal(true);
      expect(detectWithBait(fakeDoc({ blocked: false }))).to.equal(false);
    });

    it('iframe probe reports blocked only when the frame is removed/collapsed', () => {
      expect(detectWithIframe(fakeDoc({ blocked: true }))).to.equal(true);
      expect(detectWithIframe(fakeDoc({ blocked: false }))).to.equal(false);
    });

    it('bait uses EasyList-style class names', () => {
      expect(BAIT_CLASSES).to.include('pub_300x250');
      expect(BAIT_CLASSES).to.include('adsbox');
    });

    it('summarises tripped probes', () => {
      const blocked = detectAdRenderBlock({}, fakeDoc({ blocked: true }));
      expect(blocked).to.deep.equal({ blocked: true, scope: 'full', signals: ['dom', 'iframe'] });
      const clear = detectAdRenderBlock({}, fakeDoc({ blocked: false }));
      expect(clear).to.deep.equal({ blocked: false, scope: 'none', signals: [] });
    });

    it('honours the methods param', () => {
      expect(detectAdRenderBlock({ methods: [] }, fakeDoc({ blocked: true }))).to.deep.equal({
        blocked: false, scope: 'none', signals: []
      });
    });
  });

  describe('init and detection lifecycle', () => {
    // Simulates a cosmetic filter list hiding the bait in the live document, so the module's own
    // detection trips deterministically.
    let filter;
    function blockBait() {
      filter = document.createElement('style');
      filter.textContent = '.adsbox { display: none !important; }';
      document.head.appendChild(filter);
    }
    function unblockBait() {
      filter?.parentNode?.removeChild(filter);
      filter = undefined;
    }
    afterEach(unblockBait);

    const domOnly = { params: { methods: ['dom'] } };
    function runAuction(config) {
      const reqBids = { ortb2Fragments: { global: {} }, adUnits: [{ code: 'a' }] };
      alterBidRequests(reqBids, () => {}, config);
      return reqBids.ortb2Fragments.global.device?.ext?.adrender;
    }

    it('does not run or cache detection before <body> exists', () => {
      const body = document.body;
      blockBait();
      try {
        document.documentElement.removeChild(body);
        expect(runAuction(domOnly)).to.equal(undefined);
        expect(getAdRestrictions()).to.have.length(0);
      } finally {
        document.documentElement.appendChild(body);
      }
      // once the body is back, detection runs (it was not cached as "clear" earlier)
      expect(runAuction(domOnly)).to.deep.equal({ blocked: true, scope: 'full', signals: ['dom'] });
    });

    it('probes report not-blocked when the document has no body', () => {
      const doc = { body: null, documentElement: {}, createElement() { throw new Error('should not be called'); } };
      expect(detectWithBait(doc)).to.equal(false);
      expect(detectWithIframe(doc)).to.equal(false);
    });

    function addStyle(css) {
      const el = document.createElement('style');
      el.textContent = css;
      document.head.appendChild(el);
      return el;
    }

    it('detects bait that is collapsed to 0x0 but still attached', () => {
      const collapse = addStyle('.adsbox { width: 0 !important; height: 0 !important; }');
      try {
        expect(isLayoutUsable()).to.equal(true);
        expect(detectWithBait()).to.equal(true);
      } finally {
        collapse.parentNode.removeChild(collapse);
      }
      expect(detectWithBait()).to.equal(false);
    });

    it('detects probes hidden with visibility: hidden', () => {
      const hide = addStyle('.adsbox, #ad_iframe { visibility: hidden !important; }');
      try {
        expect(isLayoutUsable()).to.equal(true);
        expect(detectWithBait()).to.equal(true);
        expect(detectWithIframe()).to.equal(true);
      } finally {
        hide.parentNode.removeChild(hide);
      }
      expect(detectWithBait()).to.equal(false);
      expect(detectWithIframe()).to.equal(false);
    });

    it('does not run or cache detection while <body> is hidden', () => {
      blockBait();
      const hideBody = addStyle('body { display: none !important; }');
      try {
        expect(isLayoutUsable()).to.equal(false);
        expect(runAuction(domOnly)).to.equal(undefined);
        expect(getAdRestrictions()).to.have.length(0);
      } finally {
        hideBody.parentNode.removeChild(hideBody);
      }
      expect(runAuction(domOnly)).to.deep.equal({ blocked: true, scope: 'full', signals: ['dom'] });
    });

    it('keeps a restriction registered before setConfig, through the RTD lifecycle', () => {
      registerAdRestrictions({ type: 'extension', scope: 'partial', blocked: ['example.com'] });
      const initSpy = sinon.spy(adRenderBlockSubmodule, 'init');
      rtdModule.attachRealTimeDataProvider(adRenderBlockSubmodule);
      try {
        rtdModule.init(config);
        config.setConfig({ realTimeData: { dataProviders: [{ name: 'adRenderBlock', params: { methods: [] } }] } });
        expect(initSpy.called).to.equal(true);
        expect(getAdRestrictions()).to.deep.equal([{ type: 'extension', scope: 'partial', blocked: ['example.com'] }]);
        expect(runAuction({ params: { methods: [] } })).to.deep.equal({ blocked: true, scope: 'partial', signals: [] });
      } finally {
        initSpy.restore();
        rtdModule.detachRealTimeDataProvider(adRenderBlockSubmodule);
        config.resetConfig();
      }
    });

    it('keeps a restriction registered before init', () => {
      registerAdRestrictions({ type: 'extension', scope: 'partial', blocked: ['example.com'] });
      adRenderBlockSubmodule.init();
      expect(getAdRestrictions()).to.deep.equal([{ type: 'extension', scope: 'partial', blocked: ['example.com'] }]);
      expect(runAuction({ params: { methods: [] } })).to.deep.equal({ blocked: true, scope: 'partial', signals: [] });
    });

    it('init clears only detection state, keeping registered restrictions', () => {
      registerAdRestrictions({ type: 'browser', scope: 'partial' });
      adRenderBlockSubmodule.init();
      blockBait();
      expect(runAuction(domOnly)).to.deep.equal({ blocked: true, scope: 'full', signals: ['dom'] });
      expect(getAdRestrictions()).to.have.length(2);

      unblockBait();
      adRenderBlockSubmodule.init();
      expect(getAdRestrictions()).to.deep.equal([{ type: 'browser', scope: 'partial' }]);
      // detection re-ran against the now-unblocked page: only the registered partial remains
      expect(runAuction(domOnly)).to.deep.equal({ blocked: true, scope: 'partial', signals: [] });
      expect(getAdRestrictions()).to.have.length(1);
    });

    it('combines scope across registered and detected restrictions', () => {
      registerAdRestrictions({ type: 'browser', scope: 'partial' });
      adRenderBlockSubmodule.init();
      blockBait();
      // detected full + registered partial -> full
      expect(runAuction(domOnly).scope).to.equal('full');

      unblockBait();
      adRenderBlockSubmodule.init();
      registerAdRestrictions({ type: 'extension', scope: 'full' });
      // registered full + nothing detected -> full
      expect(runAuction(domOnly)).to.deep.equal({ blocked: true, scope: 'full', signals: [] });
    });
  });

  describe('alterBidRequests', () => {
    // methods:[] skips the live-document probes so these assertions are deterministic; the probe
    // logic itself is covered above with injected documents.
    const noProbe = { params: { methods: [] } };

    it('flags device.ext.adblocked when a restriction is present', () => {
      registerAdRestrictions({ type: 'extension', scope: 'full' });
      const reqBids = { ortb2Fragments: { global: {} }, adUnits: [{ code: 'a' }] };
      let called = false;
      alterBidRequests(reqBids, () => { called = true; }, noProbe);
      expect(called).to.equal(true);
      expect(reqBids.ortb2Fragments.global.device.ext.adblocked).to.equal(1);
      expect(reqBids.ortb2Fragments.global.device.ext.adrender.blocked).to.equal(true);
      // default action is flag: ad units are left intact
      expect(reqBids.adUnits).to.have.length(1);
    });

    it('cancels the auction (empties adUnits) with action=cancel', () => {
      registerAdRestrictions({ type: 'extension', scope: 'full' });
      const reqBids = { ortb2Fragments: { global: {} }, adUnits: [{ code: 'a' }, { code: 'b' }] };
      alterBidRequests(reqBids, () => {}, { params: { methods: [], action: 'cancel' } });
      expect(reqBids.adUnits).to.have.length(0);
      expect(reqBids.ortb2Fragments.global.device.ext.adblocked).to.equal(1);
    });

    it('flags but does not cancel with action=cancel when only a partial restriction is registered', () => {
      registerAdRestrictions({ type: 'browser', scope: 'partial', blocked: ['example.com'] });
      const reqBids = { ortb2Fragments: { global: {} }, adUnits: [{ code: 'a' }, { code: 'b' }] };
      alterBidRequests(reqBids, () => {}, { params: { methods: [], action: 'cancel' } });
      expect(reqBids.adUnits).to.have.length(2);
      expect(reqBids.ortb2Fragments.global.device.ext.adrender.scope).to.equal('partial');
    });

    it('does nothing and still calls back when nothing is blocked', () => {
      const reqBids = { ortb2Fragments: { global: {} }, adUnits: [{ code: 'a' }] };
      let called = false;
      alterBidRequests(reqBids, () => { called = true; }, noProbe);
      expect(called).to.equal(true);
      expect(reqBids.ortb2Fragments.global).to.deep.equal({});
      expect(reqBids.adUnits).to.have.length(1);
    });

    it('preserves partial scope for a registered partial restriction', () => {
      registerAdRestrictions({ type: 'browser', scope: 'partial', blocked: ['example.com'] });
      const reqBids = { ortb2Fragments: { global: {} }, adUnits: [{ code: 'a' }] };
      alterBidRequests(reqBids, () => {}, noProbe);
      expect(reqBids.ortb2Fragments.global.device.ext.adrender.scope).to.equal('partial');
    });

    it('reports full scope when any full restriction is registered', () => {
      registerAdRestrictions({ type: 'browser', scope: 'partial' });
      registerAdRestrictions({ type: 'extension', scope: 'full' });
      const reqBids = { ortb2Fragments: { global: {} }, adUnits: [{ code: 'a' }] };
      alterBidRequests(reqBids, () => {}, noProbe);
      expect(reqBids.ortb2Fragments.global.device.ext.adrender.scope).to.equal('full');
    });

    it('exposes the self-notify API on the pbjs global', () => {
      const pbjs = getGlobal();
      expect(pbjs.registerAdRestrictions).to.be.a('function');
      expect(pbjs.getAdRestrictions).to.be.a('function');
    });

    it('creates ortb2Fragments.global if missing', () => {
      registerAdRestrictions({ type: 'extension', scope: 'full' });
      const reqBids = { adUnits: [] };
      alterBidRequests(reqBids, () => {}, noProbe);
      expect(reqBids.ortb2Fragments.global.device.ext.adblocked).to.equal(1);
    });
  });
});
