import { getANKeywordParam, transformBidderParamKeywords } from '../../libraries/appnexusUtils/anKeywords.js';
import { expect } from 'chai/index.js';

describe('transformBidderParamKeywords', function () {
  it('returns an array of objects when keyvalue is an array', function () {
    const keywords = {
      genre: ['rock', 'pop']
    };
    const result = transformBidderParamKeywords(keywords);
    expect(result).to.deep.equal([{
      key: 'genre',
      value: ['rock', 'pop']
    }]);
  });

  it('returns an array of objects when keyvalue is a string', function () {
    const keywords = {
      genre: 'opera'
    };
    const result = transformBidderParamKeywords(keywords);
    expect(result).to.deep.equal([{
      key: 'genre',
      value: ['opera']
    }]);
  });

  it('returns an array of objects when keyvalue is a number', function () {
    const keywords = {
      age: 15
    };
    const result = transformBidderParamKeywords(keywords);
    expect(result).to.deep.equal([{
      key: 'age',
      value: ['15']
    }]);
  });

  it('returns an array of objects when using multiple keys with values of differing types', function () {
    const keywords = {
      genre: 'classical',
      mix: ['1', 2, '3', 4],
      age: 10
    };
    const result = transformBidderParamKeywords(keywords);
    expect(result).to.deep.equal([{
      key: 'genre',
      value: ['classical']
    }, {
      key: 'mix',
      value: ['1', '2', '3', '4']
    }, {
      key: 'age',
      value: ['10']
    }]);
  });

  it('returns an array of objects when the keyvalue uses an empty string', function () {
    const keywords = {
      test: [''],
      test2: ''
    };
    const result = transformBidderParamKeywords(keywords);
    expect(result).to.deep.equal([{
      key: 'test',
    }, {
      key: 'test2',
    }]);
  });

  it('skips null and undefined values in a keyvalue array', function () {
    const result = transformBidderParamKeywords({ genre: [null, 'rock', undefined] });
    expect(result).to.deep.equal([{
      key: 'genre',
      value: ['rock']
    }]);
  });
});

describe('getANKeywordParam', function () {
  it('returns an empty list when ortb2 has no keywords or known segments', function () {
    expect(getANKeywordParam({})).to.deep.equal([]);
  });

  it('combines ortb2 keywords, IAS brand safety, known segments and extra keyword maps', function () {
    const ortb2 = {
      site: {
        keywords: 'genre=rock,genre=pop,music',
        content: {
          data: [{ ext: { segtax: 526 }, segment: [{ id: 'c' }] }]
        },
        ext: {
          data: {
            'ias-brand-safety': { adt: 'veryLow' }
          }
        }
      },
      user: {
        data: [
          { ext: { segtax: 526 }, segment: [{ id: 'a' }, { id: 'b' }] },
          { ext: { segtax: 541 }, segment: [{ id: 'cap' }] },
          { ext: { segtax: 999 }, segment: [{ id: 'unknown' }] }
        ]
      }
    };
    const result = getANKeywordParam(ortb2, { custom: 'x' });
    expect(result).to.have.deep.members([
      { key: 'genre', value: ['rock', 'pop'] },
      { key: 'music' },
      { key: 'adt', value: ['veryLow'] },
      { key: '1plusX', value: ['a', 'b', 'c'] },
      { key: 'captify_segments', value: ['cap'] },
      { key: 'custom', value: ['x'] }
    ]);
    expect(result).to.have.length(6);
  });

  it('ignores an empty IAS brand safety object', function () {
    const ortb2 = { site: { ext: { data: { 'ias-brand-safety': {} } } } };
    expect(getANKeywordParam(ortb2)).to.deep.equal([]);
  });
});
