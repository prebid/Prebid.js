const { expect } = require('chai');
const DEFAULT_TIMEOUT = 10000; // allow more time for BrowserStack sessions
// The W3C WebDriver element reference key
const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';
const utils = {
  host: (process.env.TEST_SERVER_HOST) ? process.env.TEST_SERVER_HOST : 'localhost',
  protocol: (process.env.TEST_SERVER_PROTOCOL) ? 'https' : 'http',
  testPageURL: function(name) {
    return `${utils.protocol}://${utils.host}:9999/test/pages/${name}`;
  },
  waitForElement: async function(elementRef, time = DEFAULT_TIMEOUT) {
    const element = $(elementRef);
    await element.waitForExist({ timeout: time });
  },
  /**
   * Return the driver to the top-level document. Nothing else does this, so a test
   * that switched into an iframe leaves the context there - and because
   * `setupTest` sets `this.retries(..)` while `before` only runs once, every retry
   * would then look for a top-level element from inside the frame and fail with
   * "still not existing", regardless of why the first attempt failed.
   */
  topFrame: function() {
    return browser.switchFrame(null);
  },
  switchFrames: async function(...frameRefs) {
    for (const frameRef of frameRefs) {
      await utils.switchFrame(frameRef);
    }
  },
  switchFrame: async function(frameRef) {
    const iframe = await $(frameRef);
    await iframe.waitForExist({ timeout: DEFAULT_TIMEOUT });
    // Send a plain element reference with both the W3C key and the legacy JSON Wire `ELEMENT` key.
    // `browser.switchFrame(iframe)` sends the whole element object, and the older Selenium servers
    // BrowserStack runs for older browsers (Chrome 75) reject that, and a W3C-only reference too, with
    // "Unsupported frame locator: java.util.HashMap"; they look for `ELEMENT`. W3C drivers ignore the extra key.
    await browser.switchToFrame({ [ELEMENT_KEY]: iframe.elementId, ELEMENT: iframe.elementId });
  },
  async loadAndWaitForElement(url, selector, pause = 5000, timeout = DEFAULT_TIMEOUT, retries = 3, attempt = 1) {
    // A previous suite's "should render GAM creative" leaves the driver inside the
    // creative's iframe. On legacy drivers `browser.url` then reloads *that frame*
    // rather than the top window, so everything after it runs in the wrong document
    // - on Safari 10 the next suite failed with "undefined is not an object
    // (evaluating 'window.pbjs.getAdserverTargeting')".
    await utils.topFrame();
    await browser.url(url);
    await browser.pause(pause);
    if (selector != null) {
      try {
        await utils.waitForElement(selector, timeout);
      } catch (e) {
        if (attempt < retries) {
          await utils.loadAndWaitForElement(url, selector, pause, timeout, retries, attempt + 1);
        }
      }
    }
  },
  setupTest({ url, waitFor, expectGAMCreative = null, nestedIframe = true, pause = 5000, timeout = DEFAULT_TIMEOUT, retries = 3 }, name, fn) {
    describe(name, function () {
      this.retries(retries);
      before(() => utils.loadAndWaitForElement(url, waitFor, pause, timeout, retries));
      fn.call(this);
      if (expectGAMCreative) {
        expectGAMCreative = expectGAMCreative === true ? waitFor : expectGAMCreative;
        it(`should render GAM creative`, async () => {
          // a previous attempt may have left us inside the creative's iframe
          await utils.topFrame();
          await utils.switchFrame(expectGAMCreative);
          if (nestedIframe) {
            await utils.switchFrame('iframe[srcdoc]');
          }
          const creative = [
            'a > img', // banner
            'div[class="card"]' // native
          ].join(', ');
          const existing = await $(creative).isExisting();
          expect(existing).to.be.true;
        });
      }
    });
  }
};

module.exports = utils;
