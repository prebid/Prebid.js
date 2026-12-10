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

  it('returns an empty string when transmitPageDetail is denied', () => {
    iframe.contentWindow.document.title = 'frame title';
    config.setConfig({ pageDetail: { reduce: true } });
    expect(getDocumentTitle(params, iframe.contentWindow)).to.equal('');
  });
});
