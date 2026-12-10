import { expect } from 'chai';
import { getLowestMediaTypeFloor } from 'libraries/currencyUtils/floor.js';

describe('getLowestMediaTypeFloor', () => {
  const bidWithFloors = (floors) => ({
    getFloor: ({ mediaType, currency }) => floors[mediaType] && { currency, ...floors[mediaType] }
  });

  it('returns the lowest floor among the media types present on the imp', () => {
    const bid = bidWithFloors({ banner: { floor: 2 }, video: { floor: 1.5 }, native: { floor: 0.5 } });
    const imp = { bidfloorcur: 'USD', banner: {}, video: {} };
    expect(getLowestMediaTypeFloor(bid, imp, ['banner', 'video', 'native'])).to.equal(1.5);
  });

  it('returns -1 when no media type has a usable floor', () => {
    expect(getLowestMediaTypeFloor(bidWithFloors({}), { bidfloorcur: 'USD', banner: {} }, ['banner'])).to.equal(-1);
    expect(getLowestMediaTypeFloor(bidWithFloors({ banner: { floor: 'abc' } }), { bidfloorcur: 'USD', banner: {} }, ['banner'])).to.equal(-1);
  });

  it('ignores floors in another currency', () => {
    const bid = { getFloor: () => ({ currency: 'EUR', floor: 1 }) };
    expect(getLowestMediaTypeFloor(bid, { bidfloorcur: 'USD', banner: {} }, ['banner'])).to.equal(-1);
  });

  it('asks for each media type in the imp currency and any size', () => {
    const getFloor = sinon.stub().returns({ currency: 'JPY', floor: 100 });
    getLowestMediaTypeFloor({ getFloor }, { bidfloorcur: 'JPY', video: {} }, ['banner', 'video']);
    sinon.assert.calledOnceWithExactly(getFloor, { currency: 'JPY', mediaType: 'video', size: '*' });
  });
});
