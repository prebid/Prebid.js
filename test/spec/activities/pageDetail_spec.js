import { getDocumentTitle, getMeta, getPageDocument, getTitle } from '../../../src/activities/pageDetail.js';
import { activityParams } from '../../../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../../../src/activities/modules.js';
import { config } from '../../../src/config.js';
import { hook } from '../../../src/hook.js';

describe('pageDetail', () => {
  let iframe, params;

  before(() => {
    hook.ready();
    params = activityParams(MODULE_TYPE_ANALYTICS, 'mockAnalytics');
  });

  beforeEach(() => {
    iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
  });

  function addMeta(attr, value, content) {
    const meta = iframe.contentWindow.document.createElement('meta');
    meta.setAttribute(attr, value);
    meta.setAttribute('content', content);
    iframe.contentWindow.document.head.appendChild(meta);
  }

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

  describe('getPageDocument', () => {
    it('returns the document of the given window', () => {
      expect(getPageDocument(params, iframe.contentWindow)).to.equal(iframe.contentWindow.document);
      expect(getPageDocument(params)).to.equal(document);
    });

    it('reads fallbackWin only when win cannot be read', () => {
      const unreadable = {};
      Object.defineProperty(unreadable, 'document', { get() { throw new Error('denied'); } });
      expect(getPageDocument(params, unreadable)).to.equal(null);
      expect(getPageDocument(params, unreadable, { fallbackWin: iframe.contentWindow })).to.equal(iframe.contentWindow.document);
      expect(getPageDocument(params, window, { fallbackWin: iframe.contentWindow })).to.equal(document);
    });

    it('returns null when transmitPageDetail is denied', () => {
      config.setConfig({ pageDetail: { reduce: true } });
      expect(getPageDocument(params, iframe.contentWindow)).to.equal(null);
      expect(getPageDocument(params, iframe.contentWindow, { fallbackWin: window })).to.equal(null);
    });
  });

  describe('getTitle', () => {
    it('falls back to og:title only when asked to', () => {
      const doc = iframe.contentWindow.document;
      addMeta('property', 'og:title', 'og title');
      expect(getTitle(doc)).to.equal('');
      expect(getTitle(doc, { ogTitle: true })).to.equal('og title');
      doc.title = 'frame title';
      expect(getTitle(doc, { ogTitle: true })).to.equal('frame title');
    });
  });

  describe('getMeta', () => {
    let doc;
    beforeEach(() => {
      doc = iframe.contentWindow.document;
    });

    it('ignores tags outside <head>', () => {
      const meta = doc.createElement('meta');
      meta.setAttribute('name', 'keywords');
      meta.setAttribute('content', 'body keywords');
      doc.body.appendChild(meta);
      expect(getMeta(doc, { name: 'keywords' })).to.equal('');
    });

    it('returns the content of the first tag matching a selector, tried in order', () => {
      addMeta('property', 'og:description', 'og description');
      expect(getMeta(doc, { name: 'description' }, { property: 'og:description' })).to.equal('og description');
      addMeta('name', 'description', 'description');
      expect(getMeta(doc, { name: 'description' }, { property: 'og:description' })).to.equal('description');
      expect(getMeta(doc, { name: 'keywords' })).to.equal('');
    });

    it('matches only the given attribute', () => {
      addMeta('name', 'og:url', 'https://name.example/');
      addMeta('property', 'keywords', 'property keywords');
      expect(getMeta(doc, { property: 'og:url' })).to.equal('');
      expect(getMeta(doc, { name: 'keywords' })).to.equal('');
      expect(getMeta(doc, { name: 'og:url' })).to.equal('https://name.example/');
    });

    it('stops at a matching tag with no content', () => {
      addMeta('name', 'description', '');
      addMeta('property', 'og:description', 'og description');
      expect(getMeta(doc, { name: 'description' }, { property: 'og:description' })).to.equal('');
    });

    it('treats selector values literally', () => {
      addMeta('name', 'a"]', 'quoted');
      expect(getMeta(doc, { name: 'a"]' })).to.equal('quoted');
    });
  });
});
