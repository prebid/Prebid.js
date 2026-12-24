import { expect } from 'chai';
import { vastXmlToDataUri } from 'libraries/vastUtils/vastDataUri.js';

describe('vastXmlToDataUri', () => {
  Object.entries({
    'ASCII': '<VAST version="4.2"></VAST>',
    'Latin-1': '<AdTitle>L\u00e9t\u00e9</AdTitle>',
    'other characters': '<AdTitle>\u2019 \u5e83\u544a \u{1F600}</AdTitle>',
    'more text than fits in one chunk': '\u5e83'.repeat(20000)
  }).forEach(([desc, vastXml]) => {
    it(`encodes ${desc} as UTF-8`, () => {
      const [type, base64] = vastXmlToDataUri(vastXml).split(',');
      expect(type).to.equal('data:text/xml;charset=utf-8;base64');
      expect(new TextDecoder().decode(Uint8Array.from(atob(base64), c => c.charCodeAt(0)))).to.equal(vastXml);
    });
  });
});
