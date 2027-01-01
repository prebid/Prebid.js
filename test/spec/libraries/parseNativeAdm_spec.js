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

  [
    ['a valid native response', (adm) => adm],
    ['a response whose JSON is escaped twice', (adm) => adm.replace(/"/g, '\\"')],
  ].forEach(([description, encode]) => {
    it(`drops prototype pollution keys from ${description}`, function () {
      const native = parseNativeAdm(encode('{"native":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"assets":[{"id":1,"__proto__":{"polluted":true}}]}}')).native;
      expect(Object.getOwnPropertyNames(native)).to.deep.equal(['assets']);
      expect(Object.getOwnPropertyNames(native.assets[0])).to.deep.equal(['id']);
    });
  });

  it('throws when neither form parses', function () {
    expect(() => parseNativeAdm('<div>not json</div>')).to.throw();
  });
});
