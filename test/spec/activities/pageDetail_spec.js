import { getDocumentTitle, getPageMeta } from '../../../src/activities/pageDetail.js';
import { activityParams } from '../../../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../../../src/activities/modules.js';
import { config } from '../../../src/config.js';
import { hook } from '../../../src/hook.js';

describe('getDocumentTitle', () => {
  let iframe, params;

  before(() => {
    hook.ready();
    params = activityParams(MODULE_TYPE_ANALYTICS, 'mockAnalytics');
  });

  beforeEach(() => {
    iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
  });

  afterEach(() => {
    iframe.remove();
    config.resetConfig();
  });

  it('returns the title of the given window', () => {
    iframe.contentWindow.document.title = 'frame title';
    expect(getDocumentTitle(params, iframe.contentWindow)).to.equal('frame title');
    expect(getDocumentTitle(params)).to.equal(document.title);
  });

  it('returns an empty string when the document cannot be read', () => {
    const win = {};
    Object.defineProperty(win, 'document', { get() { throw new Error('denied'); } });
    expect(getDocumentTitle(params, win)).to.equal('');
    expect(getDocumentTitle(params, { document: {} })).to.equal('');
  });

  it('uses og:title only when asked to', () => {
    const doc = iframe.contentWindow.document;
    doc.title = '';
    const meta = doc.createElement('meta');
    meta.setAttribute('property', 'og:title');
    meta.setAttribute('content', 'og title');
    doc.head.appendChild(meta);
    expect(getDocumentTitle(params, iframe.contentWindow)).to.equal('');
    expect(getDocumentTitle(params, iframe.contentWindow, { ogTitle: true })).to.equal('og title');
    meta.remove();
    const nameOnly = doc.createElement('meta');
    nameOnly.setAttribute('name', 'og:title');
    nameOnly.setAttribute('content', 'name og title');
    doc.head.appendChild(nameOnly);
    expect(getDocumentTitle(params, iframe.contentWindow, { ogTitle: true })).to.equal('');
    nameOnly.remove();
    doc.head.appendChild(meta);
    doc.title = 'frame title';
    expect(getDocumentTitle(params, iframe.contentWindow, { ogTitle: true })).to.equal('frame title');
  });

  it('reads fallbackWin only when win cannot be read', () => {
    iframe.contentWindow.document.title = 'frame title';
    const unreadable = {};
    Object.defineProperty(unreadable, 'document', { get() { throw new Error('denied'); } });
    expect(getDocumentTitle(params, unreadable, { fallbackWin: iframe.contentWindow })).to.equal('frame title');
    expect(getDocumentTitle(params, { document: { title: '' } }, { fallbackWin: iframe.contentWindow })).to.equal('');
  });

  it('returns an empty string when transmitPageDetail is denied', () => {
    iframe.contentWindow.document.title = 'frame title';
    config.setConfig({ pageDetail: { reduce: true } });
    expect(getDocumentTitle(params, iframe.contentWindow)).to.equal('');
    expect(getDocumentTitle(params, iframe.contentWindow, { ogTitle: true, fallbackWin: window })).to.equal('');
  });

  describe('getPageMeta', () => {
    function addMeta(attr, name, content) {
      const meta = iframe.contentWindow.document.createElement('meta');
      meta.setAttribute(attr, name);
      meta.setAttribute('content', content);
      iframe.contentWindow.document.head.appendChild(meta);
    }

    it('returns the first named meta tag that has content', () => {
      addMeta('property', 'og:description', 'og description');
      expect(getPageMeta(params, ['description', 'og:description'], iframe.contentWindow)).to.equal('og description');
      addMeta('name', 'description', 'description');
      expect(getPageMeta(params, ['description', 'og:description'], iframe.contentWindow)).to.equal('description');
      expect(getPageMeta(params, ['keywords'], iframe.contentWindow)).to.equal('');
    });

    it('uses the first tag that exists, even if its content is empty', () => {
      addMeta('name', 'description', '');
      addMeta('property', 'og:description', 'og description');
      expect(getPageMeta(params, ['description', 'og:description'], iframe.contentWindow)).to.equal('');
    });

    it('matches og:* tags on property and other tags on name only', () => {
      addMeta('name', 'og:url', 'https://name.example/');
      addMeta('property', 'keywords', 'property keywords');
      expect(getPageMeta(params, ['og:url'], iframe.contentWindow)).to.equal('');
      expect(getPageMeta(params, ['keywords'], iframe.contentWindow)).to.equal('');
    });

    it('reads fallbackWin only when win cannot be read', () => {
      addMeta('name', 'keywords', 'a, b');
      const unreadable = {};
      Object.defineProperty(unreadable, 'document', { get() { throw new Error('denied'); } });
      expect(getPageMeta(params, ['keywords'], unreadable)).to.equal('');
      expect(getPageMeta(params, ['keywords'], unreadable, { fallbackWin: iframe.contentWindow })).to.equal('a, b');
    });

    it('returns an empty string when transmitPageDetail is denied', () => {
      addMeta('name', 'keywords', 'a, b');
      config.setConfig({ pageDetail: { reduce: true } });
      expect(getPageMeta(params, ['keywords'], iframe.contentWindow)).to.equal('');
    });
  });
});
