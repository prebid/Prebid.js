import { getDocumentTitle } from '../../../src/activities/pageDetail.js';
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
});
