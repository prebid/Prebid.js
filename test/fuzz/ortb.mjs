import assert from 'node:assert/strict';

// Prebid reads the page URL, registers a visibility listener and binds fetch at import time.
globalThis.document = new EventTarget();
globalThis.window = {
  location: new URL('https://publisher.example/'),
  fetch() {
    throw new Error('Unexpected network request during conversion');
  }
};

const { ortbConverter } = await import('../../libraries/ortbConverter/converter.js');
const converter = ortbConverter({ context: { netRevenue: true, ttl: 60 } });

export function fuzz(data) {
  const [flags = 0, ...prices] = data.subarray(0, 5);
  const bids = ['top', 'side'].map(bidId => ({
    bidId,
    mediaTypes: { banner: { sizes: [[300, 250]] } }
  }));
  const request = converter.toORTB({ bidderRequest: { ortb2: { id: 'auction' }, bids } });
  const cur = flags & 1 ? 'EUR' : 'USD';
  const order = flags & 2 ? ['side', 'top'] : ['top', 'side'];
  const expected = new Map();
  const seatbid = [];

  for (const [index, price] of prices.entries()) {
    const seat = index < 2 ? 'first' : 'second';
    if (index % 2 === 0) {
      seatbid.push({ seat, bid: [] });
    }
    const id = `bid-${index}`;
    const impid = order[index % 2];
    const cpm = (price + 1) / 100;
    const bid = { id, impid, price: cpm, mtype: 1, w: 300, h: 250, crid: id, adm: '<div>Ad</div>' };
    if (flags & (1 << (index + 2))) {
      bid.exp = 120;
    }
    seatbid.at(-1).bid.push(bid);
    expected.set(id, { requestId: impid, cpm, currency: cur, seat, ttl: bid.exp ?? 60 });
  }

  const response = seatbid.length ? { id: request.id, cur, seatbid } : { id: request.id, nbr: 0 };
  const result = converter.fromORTB({ request, response });
  for (const { seatBidId, requestId, cpm, currency, meta, ttl } of result.bids) {
    assert.deepEqual({ requestId, cpm, currency, seat: meta.seat, ttl }, expected.get(seatBidId), seatBidId);
    expected.delete(seatBidId);
  }
  assert.deepEqual([...expected.keys()], [], 'Missing converted bids');
}
