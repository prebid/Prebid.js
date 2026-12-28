import { expect } from 'chai';
import { createOnBidWon } from 'libraries/mediaImpactUtils/index.js';
import { server } from '../../mocks/xhr.js';

describe('mediaImpactUtils createOnBidWon', () => {
  const winNotification = [
    { method: 'POST', path: '/won', data: { id: 1 } },
    { method: 'GET', path: '/ignored', data: {} }
  ];

  it('posts win notifications without credentials', () => {
    createOnBidWon('https', 'test.example')({ bidder: 'adpartner', winNotification });
    expect(server.requests.length).to.equal(1);
    expect(server.requests[0].url).to.equal('https://test.example/won');
    expect(server.requests[0].method).to.equal('POST');
    expect(server.requests[0].requestBody).to.equal('{"id":1}');
    expect(server.requests[0].fetch.request.credentials).to.equal('same-origin');
  });

  Object.entries({
    'the bidder': [{ bidder: 'adpartner' }, 'adpartner'],
    'the adapter, for bids with an alternate bidder code': [{ bidder: 'seat', adapterCode: 'adpartner' }, 'adpartner']
  }).forEach(([t, [bid, expected]]) => {
    it(`declares ${t} as the caller`, () => {
      const post = sinon.stub();
      createOnBidWon('https', 'test.example', post)({ ...bid, winNotification });
      sinon.assert.calledOnceWithExactly(post, 'https://test.example/won', '{"id":1}', expected);
    });
  });
});
