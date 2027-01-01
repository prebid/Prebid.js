import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'mocha';
import sinon from 'sinon';
import { chromium } from 'playwright';
import extractMetadata from '../../metadata/extractMetadata.mjs';

describe('extractMetadata', () => {
  let browser, page;
  const components = [{ name: 'example' }];

  beforeEach(() => {
    page = { goto: sinon.stub().resolves(), evaluate: sinon.stub().resolves(components) };
    browser = { newPage: sinon.stub().resolves(page), close: sinon.stub().resolves() };
    sinon.stub(chromium, 'launch').resolves(browser);
  });

  afterEach(() => sinon.restore());

  it('returns the components and closes Chromium on success', async () => {
    const result = await extractMetadata();
    assert.deepEqual(result.components, components);
    sinon.assert.calledOnce(browser.close);
  });

  for (const step of ['newPage', 'goto', 'evaluate']) {
    it(`closes Chromium and propagates the error when ${step} fails`, async () => {
      const error = new Error(step);
      (step === 'newPage' ? browser : page)[step].rejects(error);
      await assert.rejects(extractMetadata(), err => err === error);
      sinon.assert.calledOnce(browser.close);
    });
  }
});
