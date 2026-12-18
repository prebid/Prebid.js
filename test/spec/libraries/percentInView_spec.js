import {
  getViewportOffset,
  intersections,
  isViewabilityMeasurable,
  mkIntersectionHook,
  mkPrewarmHook,
  percentInView,
  viewportIntersections,
} from '../../../libraries/percentInView/percentInView.js';
import * as bbox from 'libraries/boundingClientRect/boundingClientRect';
import { enable, disable } from 'test/mocks/percentInView.js';

import { defer } from 'src/utils/promise.js';
import { getGlobal } from 'src/prebidGlobal.js';
import { config } from 'src/config.js';
import * as utils from 'src/utils.js';

describe('percentInView', () => {
  before(() => {
    disable();
  });
  after(() => {
    enable();
  });
  let sandbox;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
  });
  afterEach(() => {
    sandbox.restore();
  });

  describe('getViewportOffset', () => {
    function mockWindow(offsets = []) {
      let win, leaf, child;
      win = leaf = {};
      for (const [x, y] of offsets) {
        // eslint-disable-next-line prebid/no-window-top -- a fake window
        win.frameElement = {
          getBoundingClientRect() {
            return { left: x, top: y };
          }
        };
        child = win;
        win = {};
        child.parent = win;
      }
      return leaf;
    }

    it('returns 0, 0 for the top window', () => {
      expect(getViewportOffset(mockWindow())).to.eql({ x: 0, y: 0 });
    });

    it('returns frame offset for a direct child', () => {
      expect(getViewportOffset(mockWindow([[10, 20]]))).to.eql({ x: 10, y: 20 });
    });
    it('returns cumulative offests for descendants', () => {
      expect(getViewportOffset(mockWindow([[10, 20], [20, 30]]))).to.eql({ x: 30, y: 50 });
    });
    it('does not choke when parent is not accessible', () => {
      const win = mockWindow([[10, 20]]);
      Object.defineProperty(win, 'frameElement', {
        get() {
          throw new Error();
        }
      });
      expect(getViewportOffset(win)).to.eql({ x: 0, y: 0 });
    });
  });

  async function delay(ms = 10) {
    await new Promise(resolve => setTimeout(resolve, ms));
  }

  describe('intersections', () => {
    let callback, obs, nakedObs, mkObserver, el;
    beforeEach(() => {
      el = document.createElement('div');
      nakedObs = sinon.stub();
      nakedObs.observe = sinon.stub();
      mkObserver = sinon.stub().callsFake((cb) => {
        callback = cb;
        return nakedObs;
      });
      obs = intersections(mkObserver);
    });
    describe('when mkObserver throws', () => {
      beforeEach(() => {
        mkObserver = sinon.stub().callsFake(() => {
          throw new Error();
        });
        obs = intersections(mkObserver);
      });
      it('getIntersection should return undef', () => {
        expect(obs.getIntersection({})).to.not.exist;
      });

      it('observe should resolve', async () => {
        await obs.observe({});
      });
    });

    it('observe should reject if the element cannot be observed', async () => {
      let err = new Error();
      nakedObs.observe.throws(err);
      try {
        await obs.observe({});
      } catch (e) {
        expect(e).to.eql(err);
        return;
      }
      sinon.assert.fail('promise should reject');
    });
    it('does not observe the same element more than once', () => {
      obs.observe(el);
      obs.observe(el);
      sinon.assert.calledOnce(nakedObs.observe);
    });
    it('getIntersection should return undefined if the element is not observed', () => {
      expect(obs.getIntersection(el)).to.not.exist;
    });
    it('observe should resolve to latest intersection entry', () => {
      let pm = obs.observe(el);
      let entry = {
        target: el,
        time: 100
      };
      callback([entry, {
        target: el,
        time: 50
      }]);
      return pm.then(result => {
        expect(result).to.eql(entry);
      });
    });
    it('observe should resolve immediately if an entry is available', () => {
      const entry = {
        target: el,
        time: 10
      };
      callback([entry]);
      const pm = obs.observe(el);
      callback([{
        target: el,
        time: 20
      }]);
      return pm.then((result) => {
        expect(result).to.eql(entry);
      });
    });
    it('observe should wait when the element is already observed but has no entry yet', async () => {
      obs.observe(el);
      const pm = obs.observe(el);
      const entry = { target: el, time: 1 };
      callback([entry]);
      expect(await pm).to.eql(entry);
    });

    it('should ignore stale entries', async () => {
      const entry = {
        target: el,
        time: 100
      };
      obs.observe(el);
      callback([entry]);
      callback([{
        target: el,
        time: 10
      }]);
      expect(obs.getIntersection(el)).to.eql(entry);
    });

    it('should not resolve until the targeted element has intersected', async () => {
      const entry = {
        target: el,
        time: 100
      };
      const pm = obs.observe(el);
      callback([{
        target: {},
        time: 20
      }]);
      await delay();
      callback([entry]);
      expect(await pm).to.eql(entry);
    });
  });

  describe('intersection hook', () => {
    let intersections, hook, next, request;
    beforeEach(() => {
      next = sinon.stub();
      intersections = {
        observe: sinon.stub()
      };
      hook = mkIntersectionHook(intersections);
      request = {};
    });

    it('should observe elements for every ad unit', async () => {
      request.adUnits = [{
        element: 'el1'
      }, {
        code: 'el2'
      }];
      sandbox.stub(document, 'getElementById').returns('el2');
      hook(next, request);
      sinon.assert.calledWith(intersections.observe, 'el1');
      sinon.assert.calledWith(intersections.observe, 'el2');
      await delay();
      sinon.assert.calledWith(next, request);
    });

    describe('promise resolution', () => {
      let adUnits;
      beforeEach(() => {
        hook = mkIntersectionHook(intersections, () => defer().promise);
        adUnits = {
          el1: {
            element: 'el1',
            df: defer()
          },
          el2: {
            element: 'el2',
            df: defer()
          }
        };
        request.adUnits = Object.values(adUnits);
        intersections.observe.callsFake((element) => adUnits[element].df.promise);
      });
      it('should wait for all promises to resolve', async () => {
        hook(next, request);
        sinon.assert.notCalled(next);
        adUnits.el1.df.resolve();
        await delay();
        sinon.assert.notCalled(next);
        adUnits.el2.df.resolve();
        await delay();
        sinon.assert.calledWith(next, request);
      });

      it('should still continue if some promises reject', async () => {
        hook(next, request);
        adUnits.el1.df.reject();
        await delay();
        sinon.assert.notCalled(next);
        adUnits.el2.df.resolve();
        await delay();
        sinon.assert.calledWith(next, request);
      });

      it('should continue if promises never resolve', async () => {
        mkIntersectionHook(intersections)(next, request);
        await delay(100);
        sinon.assert.called(next);
      });

      it('should not delay if there are no elements to observe', async () => {
        request.adUnits = [];
        hook(next, request);
        await delay();
        sinon.assert.called(next);
      });
    });
  });

  describe('percentInView', () => {
    let intersection;
    beforeEach(() => {
      sandbox.stub(viewportIntersections, 'getIntersection').callsFake(() => intersection);
      sandbox.stub(viewportIntersections, 'observe');
      sandbox.stub(bbox, 'getBoundingClientRect').returns({
        top: 0,
        left: 0
      });
    });

    it('does not use intersection ratio if w/h are relevant', () => {
      const element = {};
      const boundingClientRect = {
        width: 0,
        height: 0,
        left: -50,
        top: -100,
      };
      intersection = {
        boundingClientRect,
        isIntersecting: true,
        intersectionRatio: 1
      };
      bbox.getBoundingClientRect.withArgs(element).returns(boundingClientRect);
      expect(percentInView(element, { w: 100, h: 200 })).to.eql(25);
    });

    it('uses the intersection ratio when the element has an area', () => {
      intersection = {
        boundingClientRect: {
          width: 300,
          height: 250,
        },
        isIntersecting: true,
        intersectionRatio: 0.5
      };
      expect(percentInView({})).to.eql(50);
    });

    it('uses the intersection ratio of an element with an area without reading its style or layout, even with a size override', () => {
      intersection = {
        boundingClientRect: {
          width: 300,
          height: 250,
        },
        isIntersecting: true,
        intersectionRatio: 0.5
      };
      const getComputedStyle = sandbox.spy(window, 'getComputedStyle');
      const getClientRects = sandbox.spy(Element.prototype, 'getClientRects');
      const element = document.createElement('div');
      document.body.appendChild(element);
      const percent = percentInView(element, { w: 300, h: 250 });
      element.remove();
      expect(percent).to.eql(50);
      sinon.assert.notCalled(getComputedStyle);
      sinon.assert.notCalled(getClientRects);
      sinon.assert.notCalled(bbox.getBoundingClientRect);
    });

    Object.entries({
      'height': { width: 300, height: 0 },
      'width': { width: 0, height: 250 },
    }).forEach(([dimension, boundingClientRect]) => {
      it(`returns 0 for an element with no ${dimension} and no size override`, () => {
        // intersection observers report a ratio of 1 for zero-area targets
        intersection = {
          boundingClientRect,
          isIntersecting: true,
          intersectionRatio: 1
        };
        expect(percentInView({})).to.eql(0);
      });
    });
  });

  describe('detached elements', () => {
    let element;
    beforeEach(() => {
      element = document.createElement('div');
      element.style.cssText = 'width:50px;height:50px';
    });

    it('measure as 0 when there is no intersection entry', () => {
      sandbox.stub(viewportIntersections, 'getIntersection').returns(undefined);
      sandbox.stub(viewportIntersections, 'observe');
      expect(percentInView(element, { w: 50, h: 50 })).to.eql(0);
    });

    it('measure as 0 even if an intersection entry reports them in view', () => {
      sandbox.stub(viewportIntersections, 'getIntersection').returns({
        boundingClientRect: { width: 50, height: 50 },
        isIntersecting: true,
        intersectionRatio: 1
      });
      expect(percentInView(element)).to.eql(0);
    });

    it('are not measurable', () => {
      sandbox.stub(utils, 'inIframe').returns(false);
      expect(isViewabilityMeasurable(element)).to.be.false;
      document.body.appendChild(element);
      try {
        expect(isViewabilityMeasurable(element)).to.be.true;
      } finally {
        element.remove();
      }
    });
  });

  describe('viewabilityMeasurement', () => {
    afterEach(() => {
      config.resetConfig();
      delete getGlobal().yield;
    });

    function usesObserver() {
      const getIntersection = sandbox.stub(viewportIntersections, 'getIntersection');
      sandbox.stub(viewportIntersections, 'observe');
      sandbox.stub(bbox, 'getBoundingClientRect').returns({ width: 1, height: 1, left: 0, top: 0, right: 1, bottom: 1 });
      percentInView({});
      return getIntersection.called;
    }

    it('uses the observer when neither it nor pbjs.yield is set', () => {
      expect(usesObserver()).to.be.true;
    });

    it('is taken from pbjs.yield when unset', () => {
      getGlobal().yield = false;
      expect(usesObserver()).to.be.false;
    });

    it('uses the observer when pbjs.yield is explicitly true', () => {
      getGlobal().yield = true;
      expect(usesObserver()).to.be.true;
    });

    it('overrides pbjs.yield when set to observer', () => {
      getGlobal().yield = false;
      config.setConfig({ auctionOptions: { viewabilityMeasurement: 'observer' } });
      expect(usesObserver()).to.be.true;
    });

    it('overrides pbjs.yield when set to boundingBox', () => {
      getGlobal().yield = true;
      config.setConfig({ auctionOptions: { viewabilityMeasurement: 'boundingBox' } });
      expect(usesObserver()).to.be.false;
    });
  });

  describe('when yielding is disabled', () => {
    beforeEach(() => {
      getGlobal().yield = false;
    });
    afterEach(() => {
      delete getGlobal().yield;
    });

    it('the intersection hook does not wait', () => {
      const next = sinon.stub();
      const request = { adUnits: [{ element: 'el1' }] };
      const intersections = { observe: sinon.stub().returns(new Promise(() => {})) };
      mkIntersectionHook(intersections)(next, request);
      // synchronously, with no observation started
      sinon.assert.calledWith(next, request);
      sinon.assert.notCalled(intersections.observe);
    });

    it('the prewarm hook does not observe', () => {
      const next = sinon.stub();
      const request = { adUnits: [{ element: 'el1' }] };
      const intersections = { observe: sinon.stub().resolves() };
      mkPrewarmHook(intersections)(next, request);
      sinon.assert.notCalled(intersections.observe);
      sinon.assert.calledWith(next, request);
    });

    it('percentInView measures the DOM instead of consulting the observer', () => {
      const getIntersection = sandbox.stub(viewportIntersections, 'getIntersection');
      const observe = sandbox.stub(viewportIntersections, 'observe');
      const el = document.createElement('div');
      el.style.cssText = 'position:absolute;left:0;top:0;width:50px;height:50px';
      document.body.appendChild(el);
      try {
        expect(percentInView(el)).to.be.a('number');
        sinon.assert.notCalled(getIntersection);
        sinon.assert.notCalled(observe);
      } finally {
        el.remove();
      }
    });
  });

  describe('prewarm hook', () => {
    let intersections, hook, next, request;
    beforeEach(() => {
      next = sinon.stub();
      intersections = { observe: sinon.stub().resolves() };
      hook = mkPrewarmHook(intersections);
      request = {};
    });

    it('observes the element of every ad unit', () => {
      request.adUnits = [{ element: 'el1' }, { code: 'el2' }];
      sandbox.stub(document, 'getElementById').returns('el2');
      hook(next, request);
      sinon.assert.calledWith(intersections.observe, 'el1');
      sinon.assert.calledWith(intersections.observe, 'el2');
    });

    it('does not wait for the observations to resolve', () => {
      let observed;
      intersections.observe.returns(new Promise((resolve) => { observed = resolve; }));
      request.adUnits = [{ element: 'el1' }];
      hook(next, request);
      sinon.assert.calledWith(next, request);
      observed();
    });

    it('continues when an element cannot be observed', async () => {
      intersections.observe.rejects(new Error());
      request.adUnits = [{ element: 'el1' }];
      hook(next, request);
      sinon.assert.calledWith(next, request);
      // give the rejection a chance to surface as an unhandled rejection
      await delay();
    });

    it('does not choke on a request with no ad units', () => {
      hook(next, request);
      sinon.assert.notCalled(intersections.observe);
      sinon.assert.calledWith(next, request);
    });
  });

  describe('prewarm followed by the auction hook', () => {
    it('still waits for the observer when prewarm has already observed the element', async () => {
      let callback;
      const nakedObs = { observe: sinon.stub() };
      const obs = intersections((cb) => { callback = cb; return nakedObs; });
      const el = document.createElement('div');
      const request = { adUnits: [{ element: el }] };

      // requestBids: prewarm starts the observation
      mkPrewarmHook(obs)(sinon.stub(), request);
      // startAuction runs before anything has yielded, so no entry has arrived yet
      const next = sinon.stub();
      mkIntersectionHook(obs)(next, request);

      await delay(0);
      expect(obs.getIntersection(el)).to.eql(null);
      sinon.assert.notCalled(next);

      callback([{ target: el, time: 1, isIntersecting: true, intersectionRatio: 1 }]);
      await delay(0);
      sinon.assert.called(next);
    });
  });

  describe('percentInView, with no intersection available', () => {
    let container;

    beforeEach(() => {
      // no intersection entry, so the measurement runs off the DOM
      sandbox.stub(viewportIntersections, 'getIntersection').returns(undefined);
      sandbox.stub(viewportIntersections, 'observe');
      bbox.clearCache();
      container = document.createElement('div');
      container.style.cssText = 'position:absolute;left:0;top:0';
      document.body.appendChild(container);
    });

    afterEach(() => {
      container.remove();
      bbox.clearCache();
    });

    function measure(html) {
      container.innerHTML = html;
      bbox.clearCache();
      return percentInView(container.querySelector('#target'));
    }

    const TARGET = '<div id="target" style="width:50px;height:50px"></div>';

    it('is clipped by an overflow-hidden ancestor', () => {
      const unclipped = measure(TARGET);
      expect(unclipped).to.be.greaterThan(0);
      const clipped = measure(`<div style="overflow:hidden;width:50px;height:25px">${TARGET}</div>`);
      expect(clipped).to.be.greaterThan(0);
      expect(clipped).to.be.lessThan(unclipped);
    });

    it('returns 0 for an element held entirely outside an overflow-hidden ancestor', () => {
      expect(measure(
        `<div style="overflow:hidden;width:50px;height:25px">
           <div style="position:relative;top:200px">${TARGET}</div>
         </div>`
      )).to.eql(0);
    });

    it('returns 0 for an element scrolled out of a scrolling ancestor', () => {
      expect(measure(
        `<div style="overflow:auto;width:50px;height:25px">
           <div style="height:400px"></div>${TARGET}
         </div>`
      )).to.eql(0);
    });

    // identical markup except for what makes the clipper contain the target, so the only thing
    // the comparison can be measuring is whether the clip was applied
    const ABS_TARGET = '<div id="target" style="position:absolute;top:0;left:0;width:50px;height:50px"></div>';
    const escaping = () => measure(`<div style="overflow:hidden;width:50px;height:25px">${ABS_TARGET}</div>`);

    it('is not clipped by an ancestor that does not contain it', () => {
      const contained = measure(
        `<div style="overflow:hidden;width:50px;height:25px;position:relative">${ABS_TARGET}</div>`
      );
      expect(contained).to.be.lessThan(escaping());
    });

    it('is clipped by an ancestor that establishes a containing block', () => {
      const contained = measure(
        `<div style="overflow:hidden;width:50px;height:25px;transform:translateX(0)">${ABS_TARGET}</div>`
      );
      expect(contained).to.be.lessThan(escaping());
    });

    it('is not clipped by an ancestor when it is fixed to the viewport', () => {
      // the target sits well clear of the clipper, so any clipping at all would report 0
      expect(measure(
        `<div style="overflow:hidden;width:50px;height:25px;position:relative">
           <div id="target" style="position:fixed;top:200px;left:200px;width:50px;height:50px"></div>
         </div>`
      )).to.be.greaterThan(0);
    });

    Object.entries({
      'visibility:hidden': 'visibility:hidden',
      'opacity:0': 'opacity:0',
    }).forEach(([label, css]) => {
      it(`returns 0 for an element with ${label}`, () => {
        expect(measure(`<div id="target" style="width:50px;height:50px;${css}"></div>`)).to.eql(0);
      });

      it(`returns 0 for an element under an ancestor with ${label}`, () => {
        expect(measure(`<div style="${css}">${TARGET}</div>`)).to.eql(0);
      });
    });

    it('allows a visible descendant to override an ancestor visibility:hidden', () => {
      expect(measure(
        '<div style="visibility:hidden"><div id="target" style="visibility:visible;width:50px;height:50px"></div></div>'
      )).to.eql(100);
    });

    it('still applies ancestor opacity when the target overrides visibility', () => {
      expect(measure(
        '<div style="visibility:hidden;opacity:0"><div id="target" style="visibility:visible;width:50px;height:50px"></div></div>'
      )).to.eql(0);
    });

    Object.entries({
      'clip visible': 50,
      'visible clip': 50,
      'clip clip': 25,
      // visible computes to auto when the other axis is hidden, so both axes clip
      'hidden visible': 25,
      'visible hidden': 25,
    }).forEach(([overflow, expected]) => {
      it(`clips the correct axes for overflow: ${overflow}`, () => {
        expect(measure(`<div style="overflow:${overflow};width:25px;height:25px">${TARGET}</div>`)).to.eql(expected);
      });
    });

    ['open', 'closed'].forEach(mode => {
      it(`is clipped by a ${mode} shadow root's host`, () => {
        container.innerHTML = '<div style="overflow:hidden;width:50px;height:25px"></div>';
        const root = container.firstElementChild.attachShadow({ mode });
        root.innerHTML = TARGET;
        expect(percentInView(root.querySelector('#target'))).to.eql(50);
      });

      it(`returns 0 under a transparent ${mode} shadow root's host`, () => {
        container.innerHTML = '<div style="opacity:0"></div>';
        const root = container.firstElementChild.attachShadow({ mode });
        root.innerHTML = TARGET;
        expect(percentInView(root.querySelector('#target'))).to.eql(0);
      });
    });

    it('walks through nested shadow roots to a clipping ancestor above their hosts', () => {
      container.innerHTML = '<div style="overflow:hidden;width:50px;height:25px"><div></div></div>';
      const outer = container.firstElementChild.firstElementChild.attachShadow({ mode: 'open' });
      outer.innerHTML = '<div></div>';
      const inner = outer.firstElementChild.attachShadow({ mode: 'closed' });
      inner.innerHTML = TARGET;
      expect(percentInView(inner.querySelector('#target'))).to.eql(50);
    });

    it('is clipped by a wrapper around the slot it is assigned to', () => {
      container.innerHTML = `<div>${TARGET}</div>`;
      const root = container.firstElementChild.attachShadow({ mode: 'open' });
      root.innerHTML = '<div style="overflow:hidden;width:50px;height:25px"><slot></slot></div>';
      expect(percentInView(container.querySelector('#target'))).to.eql(50);
    });

    Object.entries({
      '<slot style="overflow:hidden"></slot>': 100,
      '<slot style="display:block;overflow:hidden;width:50px;height:25px"></slot>': 50,
      '<div style="overflow:hidden;width:50px;height:25px"><slot style="overflow:hidden"></slot></div>': 50,
    }).forEach(([html, expected]) => {
      it(`measures slotted content under ${html}`, () => {
        container.innerHTML = `<div>${TARGET}</div>`;
        container.firstElementChild.attachShadow({ mode: 'open' }).innerHTML = html;
        expect(percentInView(container.querySelector('#target'))).to.eql(expected);
      });
    });

    it('ignores overflow on a display:contents ancestor', () => {
      expect(measure(`<div style="display:contents;overflow:hidden">${TARGET}</div>`)).to.eql(100);
    });

    it('does not use a display:contents ancestor as a containing block', () => {
      expect(measure(
        `<div style="overflow:hidden;width:0;height:0"><div style="display:contents;position:relative">${ABS_TARGET}</div></div>`
      )).to.eql(100);
    });

    it('still clips against a zero-sized ancestor that has a box', () => {
      expect(measure(`<div style="overflow:hidden;width:0;height:0">${TARGET}</div>`)).to.eql(0);
    });

    it('returns 0 when its assigned slot is transparent', () => {
      container.innerHTML = `<div>${TARGET}</div>`;
      const root = container.firstElementChild.attachShadow({ mode: 'open' });
      root.innerHTML = '<slot style="display:block;opacity:0"></slot>';
      expect(percentInView(container.querySelector('#target'))).to.eql(0);
    });

    it('returns 0 inside a hidden iframe even when its target overrides visibility', () => {
      container.innerHTML = '<iframe style="visibility:hidden;width:100px;height:100px;border:0"></iframe>';
      const frame = container.firstElementChild;
      frame.contentDocument.body.style.margin = '0';
      frame.contentDocument.body.innerHTML = '<div id="target" style="visibility:visible;width:50px;height:50px"></div>';
      expect(percentInView(frame.contentDocument.querySelector('#target'))).to.eql(0);
    });
  });

  describe('percentInView, with a size override for a collapsed element', () => {
    let container;

    beforeEach(() => {
      sandbox.stub(viewportIntersections, 'observe');
      sandbox.stub(viewportIntersections, 'getIntersection').callsFake((element) => ({
        // the observer reports where the element is, but it has collapsed and so has no area of
        // its own; its ratio describes that empty rect and cannot be used
        boundingClientRect: bbox.getBoundingClientRect(element),
        isIntersecting: true,
        intersectionRatio: 1
      }));
      bbox.clearCache();
      container = document.createElement('div');
      container.style.cssText = 'position:absolute;left:0;top:0';
      document.body.appendChild(container);
    });

    afterEach(() => {
      container.remove();
      bbox.clearCache();
    });

    function measure(html) {
      container.innerHTML = html;
      bbox.clearCache();
      return percentInView(container.querySelector('#target'), { w: 50, h: 50 });
    }

    const TARGET = '<div id="target" style="width:0;height:0"></div>';

    it('measures the overridden size against the viewport', () => {
      expect(measure(TARGET)).to.eql(100);
    });

    it('is clipped by an overflow-hidden ancestor', () => {
      // half of the overridden 50x50 falls outside the 50x25 clipper
      expect(measure(`<div style="overflow:hidden;width:50px;height:25px">${TARGET}</div>`)).to.eql(50);
    });

    it('returns 0 for an element held entirely outside an overflow-hidden ancestor', () => {
      expect(measure(
        `<div style="overflow:hidden;width:50px;height:25px">
           <div style="position:relative;top:200px">${TARGET}</div>
         </div>`
      )).to.eql(0);
    });

    it('returns 0 for an element under a hidden ancestor', () => {
      expect(measure(`<div style="visibility:hidden">${TARGET}</div>`)).to.eql(0);
    });

    it('allows a collapsed target to override ancestor visibility', () => {
      expect(measure(
        '<div style="visibility:hidden"><div id="target" style="visibility:visible;width:0;height:0"></div></div>'
      )).to.eql(100);
    });

    Object.entries({
      'with display: none': '<div id="target" style="display:none"></div>',
      'with the hidden attribute': '<div id="target" hidden></div>',
      'under an ancestor with display: none': `<div style="display:none">${TARGET}</div>`,
      'several levels under an ancestor with display: none': `<div style="display:none"><div><div>${TARGET}</div></div></div>`,
      'with position: fixed under an ancestor with display: none': '<div style="display:none"><div id="target" style="position:fixed;top:0;left:0;width:0;height:0"></div></div>',
      'with display: contents under an ancestor with display: none': '<div style="display:none"><div id="target" style="display:contents"></div></div>',
    }).forEach(([where, html]) => {
      it(`returns 0 for an element ${where}`, () => {
        expect(measure(html)).to.eql(0);
      });
    });

    it('measures a display: contents target with a rendered child at the overridden size', () => {
      expect(measure('<div id="target" style="display:contents"><div style="width:50px;height:50px"></div></div>')).to.eql(100);
    });

    it('returns 0 for an element in the shadow tree of a host with display: none', () => {
      container.innerHTML = '<div style="display:none"></div>';
      const root = container.firstElementChild.attachShadow({ mode: 'open' });
      root.innerHTML = TARGET;
      expect(percentInView(root.querySelector('#target'), { w: 50, h: 50 })).to.eql(0);
    });

    it('clips the overridden size only along the overflowing axis', () => {
      expect(measure(`<div style="overflow:clip visible;width:25px;height:25px">${TARGET}</div>`)).to.eql(50);
    });

    it('clips the overridden size against a shadow host', () => {
      container.innerHTML = '<div style="overflow:hidden;width:50px;height:25px"></div>';
      const root = container.firstElementChild.attachShadow({ mode: 'open' });
      root.innerHTML = TARGET;
      expect(percentInView(root.querySelector('#target'), { w: 50, h: 50 })).to.eql(50);
    });

    Object.entries({
      '<slot style="overflow:hidden"></slot>': 100,
      '<slot style="display:block;overflow:hidden;width:50px;height:25px"></slot>': 50,
      '<div style="overflow:hidden;width:50px;height:25px"><slot style="overflow:hidden"></slot></div>': 50,
      '<div style="display:none"><slot></slot></div>': 0,
      '<slot style="display:none"></slot>': 0,
    }).forEach(([html, expected]) => {
      it(`measures the overridden size under ${html}`, () => {
        container.innerHTML = `<div>${TARGET}</div>`;
        container.firstElementChild.attachShadow({ mode: 'open' }).innerHTML = html;
        expect(percentInView(container.querySelector('#target'), { w: 50, h: 50 })).to.eql(expected);
      });
    });
  });

  describe('percentInView, with a size override and an intersection entry that has aged', () => {
    let container, entry;

    beforeEach(() => {
      sandbox.stub(viewportIntersections, 'observe');
      sandbox.stub(viewportIntersections, 'getIntersection').callsFake(() => entry);
      bbox.clearCache();
      container = document.createElement('div');
      container.style.cssText = 'position:absolute;left:0;top:0';
      document.body.appendChild(container);
    });

    afterEach(() => {
      container.remove();
      bbox.clearCache();
    });

    const TARGET = '<div id="target" style="width:0;height:0;position:relative"></div>';

    /**
     * Lay out `html` and record the entry the observer reports for `#target` as it is then.
     *
     * A collapsed target has no area, so its ratio is 1 for as long as it intersects the viewport
     * at all and 0 once it does not. It crosses none of the observer's intermediate thresholds
     * while it moves about within the viewport, and no further entry is delivered - so the one
     * recorded here is the one a later measurement still sees.
     */
    function observed(html) {
      container.innerHTML = html;
      bbox.clearCache();
      const target = container.querySelector('#target');
      const { width, height, left, top, right, bottom } = bbox.getBoundingClientRect(target);
      entry = {
        boundingClientRect: { width, height, left, top, right, bottom },
        isIntersecting: true,
        intersectionRatio: 1
      };
      return target;
    }

    /**
     * Measure `target` the way a later auction does: the rect cache is cleared, so everything read
     * from the DOM is current, while the intersection entry is the one recorded earlier.
     */
    function measure(target) {
      bbox.clearCache();
      return percentInView(target, { w: 50, h: 50 });
    }

    it('measures where the element is now, not where it was when the entry was recorded', () => {
      const target = observed(TARGET);
      // half of the overridden height now lies above the viewport
      target.style.top = '-25px';
      expect(measure(target)).to.eql(50);
    });

    it('measures against a clipping ancestor where the element is now', () => {
      const target = observed(
        `<div style="overflow:hidden;width:50px;height:25px">${TARGET}</div>`
      );
      // the element has since been scrolled out of the container that clips it. The container's own
      // box is read from the DOM and is current; only the element's position is not
      target.style.top = '25px';
      expect(measure(target)).to.eql(0);
    });

    it('measures the element at its real size once it is no longer collapsed', () => {
      const target = observed(TARGET);
      // a creative has rendered, so the element has an area of its own and the w/h override no
      // longer applies to it. Half of that area lies above the viewport
      target.style.cssText = 'position:relative;width:50px;height:100px;top:-50px';
      expect(measure(target)).to.eql(50);
    });
  });
});
