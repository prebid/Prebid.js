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
    const before = new Set(document.querySelectorAll('iframe'));
    insertHtmlIntoIframe('<p>tracker</p>');
    const frame = Array.from(document.querySelectorAll('iframe')).find(el => !before.has(el));
    const doc = frame.contentWindow.document;
    frame.remove();
    expect(doc.querySelector('p').textContent).to.eql('tracker');
    return doc.querySelector('meta[name="referrer"]')?.content ?? '';
  }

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
