import { expect } from 'chai';
import { parseNativeAdm } from 'libraries/parseNativeAdm/parseNativeAdm.js';

describe('parseNativeAdm', function () {
  it('keeps JSON escapes in a valid native response', function () {
    const adm = JSON.stringify({ assets: [{ title: { text: 'Say "hi"\\now' } }] });
    expect(parseNativeAdm(adm).assets[0].title.text).to.equal('Say "hi"\\now');
  });

  it('still parses a response whose JSON is escaped twice', function () {
    const adm = '{\\"native\\":{\\"assets\\":[{\\"title\\":{\\"text\\":\\"Title\\"}}]}}';
    expect(parseNativeAdm(adm).native.assets[0].title.text).to.equal('Title');
  });

  it('throws when neither form parses', function () {
    expect(() => parseNativeAdm('<div>not json</div>')).to.throw();
  });
});
