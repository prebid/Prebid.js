import { expect } from 'chai';
import * as utils from 'src/utils.js';
import {
  qualifiedInsertHtmlIntoIframe,
  qualifiedPoliteTriggerPixel,
  qualifiedTriggerPixel
} from 'src/pixels.js';
import { config } from 'src/config.js';
import { registerActivityControl } from 'src/activities/rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from 'src/activities/activities.js';
import { MODULE_TYPE_BIDDER } from 'src/activities/modules.js';
import { buildActivityParams } from 'src/activities/params.js';
import { fireNativeTrackers } from 'src/native.js';
import { triggerBidViewable } from 'libraries/bidViewabilityPixels/index.js';
import adapterManager from 'src/adapterManager.js';
import * as events from 'src/events.js';
import { EVENTS } from 'src/constants.js';
import { EVENT_TYPE_IMPRESSION, EVENT_TYPE_VIEWABLE, TRACKER_METHOD_JS } from 'src/eventTrackers.js';

describe('pixel helpers', () => {
  const UNKNOWN = 'prebid.pixel';
  const BIDDER = 'bidder.testBidder';
  let sandbox, images, denied, unregisterRule;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    images = [];
    const OriginalImage = window.Image;
    sandbox.stub(window, 'Image').callsFake(function () {
      const img = new OriginalImage();
      images.push(img);
      return img;
    });
    denied = null;
    unregisterRule = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
      if (component === denied) return { allow: false };
    });
  });

  afterEach(() => {
    unregisterRule();
    sandbox.restore();
    config.resetConfig();
  });

  function imagePolicy(triggerPixel) {
    triggerPixel('about:blank');
    return images[0].referrerPolicy;
  }

  function fetchPolicy(politeTriggerPixel) {
    const fetch = sandbox.stub(window, 'fetch').resolves();
    politeTriggerPixel('https://example.com/pixel', 'include', true);
    return fetch.firstCall.args[0].referrerPolicy;
  }

  function markupPolicy(insertHtmlIntoIframe) {
    const insert = sandbox.stub(utils, 'insertElement');
    insertHtmlIntoIframe('<p>tracker</p>');
    const [frame] = insert.firstCall.args;
    expect(frame.getAttribute('sandbox')).to.equal('allow-scripts');
    const doc = new DOMParser().parseFromString(frame.srcdoc, 'text/html');
    expect(doc.querySelector('p').textContent).to.eql('tracker');
    const policy = doc.querySelector('meta[name="referrer"]')?.content ?? '';
    expect(frame.referrerPolicy).to.equal(policy);
    return policy;
  }

  it('runs tracker markup in an opaque origin', async () => {
    const insert = sandbox.spy(utils, 'insertElement');
    let frame, onMessage, timer;
    try {
      const ready = new Promise((resolve, reject) => {
        onMessage = event => {
          if (event.source === frame?.contentWindow && event.data === 'tracker-ready') resolve(event.origin);
        };
        window.addEventListener('message', onMessage);
        timer = setTimeout(() => reject(new Error('Tracker did not run')), 2000);
      });
      const markup = '<script>parent.postMessage("tracker-ready", "*")</script>';
      if (FEATURES.NATIVE) {
        fireNativeTrackers({}, { bidder: 'testBidder', native: { ortb: { jstracker: markup } } });
      } else {
        qualifiedInsertHtmlIntoIframe(MODULE_TYPE_BIDDER, 'testBidder')(markup);
      }
      [frame] = insert.firstCall.args;
      expect(await ready).to.equal('null');
      expect(frame.contentDocument).to.equal(null);
    } finally {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      frame?.remove();
    }
  });

  it('skips tracker markup if the browser lacks sandbox or srcdoc support', () => {
    const create = sandbox.stub(utils, 'createInvisibleIframe');
    create.onFirstCall().returns({ srcdoc: '' });
    create.onSecondCall().returns({ sandbox: {} });
    const insert = sandbox.stub(utils, 'insertElement');
    utils.insertHtmlIntoIframe('<p>tracker</p>');
    utils.insertHtmlIntoIframe('<p>tracker</p>');
    sinon.assert.notCalled(insert);
  });

  it('skips the tracker if the page rejects srcdoc', () => {
    const frame = document.createElement('iframe');
    sandbox.stub(utils, 'createInvisibleIframe').returns(frame);
    sandbox.stub(frame, 'srcdoc').set(() => { throw new TypeError(); });
    const insert = sandbox.stub(utils, 'insertElement');
    utils.insertHtmlIntoIframe('<p>tracker</p>');
    sinon.assert.notCalled(insert);
  });

  function checkTrackerFrame(fire) {
    denied = BIDDER;
    const insert = sandbox.stub(utils, 'insertElement');
    fire();
    sinon.assert.calledOnce(insert);
    const [frame] = insert.firstCall.args;
    expect(frame.getAttribute('sandbox')).to.equal('allow-scripts');
    expect(frame.srcdoc).to.equal('<meta name="referrer" content="no-referrer"><script async src="https://tracker.example/script.js"></script>');
  }

  const tracker = { method: TRACKER_METHOD_JS, url: 'https://tracker.example/script.js' };
  if (FEATURES.NATIVE) {
    it('isolates native impression scripts before inserting the frame', () => {
      const ortb = { eventtrackers: [{ ...tracker, event: EVENT_TYPE_IMPRESSION }] };
      checkTrackerFrame(() => fireNativeTrackers({}, { bidder: 'testBidder', native: { ortb } }));
    });
  }

  it('reports Prebid viewability independently of the sandboxed script loading', () => {
    const emit = sandbox.stub(events, 'emit');
    const notify = sandbox.stub(adapterManager, 'callBidViewableBidder');
    const bid = { bidder: 'testBidder', eventtrackers: [{ ...tracker, event: EVENT_TYPE_VIEWABLE }] };
    checkTrackerFrame(() => triggerBidViewable(bid));
    sinon.assert.calledOnceWithExactly(notify, bid.bidder, bid);
    sinon.assert.calledWithExactly(emit, EVENTS.BID_VIEWABLE, bid);
  });

  Object.entries({
    triggerPixel: [qualifiedTriggerPixel, imagePolicy],
    politeTriggerPixel: [qualifiedPoliteTriggerPixel, fetchPolicy],
    insertHtmlIntoIframe: [qualifiedInsertHtmlIntoIframe, markupPolicy]
  }).forEach(([name, [qualified, getPolicy]]) => {
    Object.entries({
      [`utils.${name}`]: [() => utils[name], UNKNOWN, BIDDER],
      [`qualified ${name}`]: [() => qualified(MODULE_TYPE_BIDDER, 'testBidder'), BIDDER, UNKNOWN]
    }).forEach(([t, [getHelper, component, otherComponent]]) => {
      describe(t, () => {
        it(`sends no Referer when transmitPageDetail is denied to ${component}`, () => {
          denied = component;
          expect(getPolicy(getHelper())).to.eql('no-referrer');
        });

        it('leaves the page policy when transmitPageDetail is allowed', () => {
          expect(getPolicy(getHelper())).to.eql('');
        });

        it(`leaves the page policy when transmitPageDetail is denied only to ${otherComponent}`, () => {
          denied = otherComponent;
          expect(getPolicy(getHelper())).to.eql('');
        });

        it('sends no Referer when pageDetail.reduce is set', () => {
          config.setConfig({ pageDetail: { reduce: true } });
          expect(getPolicy(getHelper())).to.eql('no-referrer');
        });
      });
    });

    it(`qualified ${name} requires type and name`, () => {
      expect(() => qualified()).to.throw();
      expect(() => qualified(MODULE_TYPE_BIDDER)).to.throw();
    });
  });

  it('politeTriggerPixel keeps the policy when falling back to an image', async () => {
    denied = BIDDER;
    sandbox.stub(window, 'fetch').rejects(new Error());
    qualifiedPoliteTriggerPixel(MODULE_TYPE_BIDDER, 'testBidder')('about:blank', 'include', true);
    await new Promise(resolve => setTimeout(resolve));
    expect(images[0].referrerPolicy).to.eql('no-referrer');
  });

  it('checks native trackers against the bidder', () => {
    denied = BIDDER;
    const fetch = sandbox.stub(window, 'fetch').resolves();
    const ortb = { link: { url: 'https://example.com', clicktrackers: ['https://example.com/click'] }, assets: [] };
    fireNativeTrackers({ action: 'click' }, { bidder: 'testBidder', native: { ortb } });
    expect(fetch.firstCall.args[0].referrerPolicy).to.eql('no-referrer');
  });

  it('includes params added by buildActivityParams hooks', () => {
    const addConsent = (next, params) => next(Object.assign(params, { testConsent: 'given' }));
    const rule = sinon.stub();
    const unregister = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test params', rule, 1);
    buildActivityParams.before(addConsent);
    try {
      utils.triggerPixel('about:blank');
      sinon.assert.calledWith(rule, sinon.match({ component: UNKNOWN, testConsent: 'given' }));
    } finally {
      buildActivityParams.getHooks({ hook: addConsent }).remove();
      unregister();
    }
  });
});
