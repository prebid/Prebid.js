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
const converter = ortbConverter({ context: { netRevenue: true, ttl: 60, currency: 'USD' } });
const sizes = { top: [728, 90], side: [300, 250] };

export function fuzz(data) {
  const [flags = 0, fields = 0, ...prices] = data.subarray(0, 6);
  const bids = Object.entries(sizes).map(([bidId, size]) => ({
    bidId,
    mediaTypes: { banner: { sizes: [[...size]] } }
  }));
  const request = converter.toORTB({ bidderRequest: { ortb2: { id: 'auction' }, bids } });
  const response = { id: request.id };
  if (!prices.length) {
    response.nbr = 0;
    assert.deepEqual(converter.fromORTB({ request, response }).bids, []);
    return;
  }

  if (!(flags & 64)) {
    response.cur = flags & 1 ? 'EUR' : 'GBP';
  }
  const order = flags & 2 ? ['side', 'top'] : ['top', 'side'];
  const expected = new Map();
  response.seatbid = [];

  for (const [index, price] of prices.entries()) {
    const seat = index < 2 ? 'first' : 'second';
    if (index % 2 === 0) {
      response.seatbid.push({ seat, bid: [] });
    }
    const id = `bid-${index}`;
    const impid = order[flags & 128 ? 0 : index % 2];
    const [w, h] = sizes[impid];
    const bid = {
      id,
      impid,
      price: (price + 1) / 100,
      mtype: 1,
      w,
      h,
      crid: `creative-${index}`,
      adm: `<div>Ad ${index}</div>`
    };
    const bit = 1 << index;
    if (flags & (bit << 2)) {
      bid.exp = 120;
    }
    if (fields & bit) {
      bid.dealid = `deal-${index}`;
    }
    if (fields & (bit << 4)) {
      bid.adomain = [`brand-${index}.example`, 'shared.example'];
    }
    response.seatbid.at(-1).bid.push(bid);
    expected.set(id, {
      requestId: impid,
      cpm: bid.price,
      currency: response.cur ?? 'USD',
      seat,
      ttl: bid.exp ?? 60,
      width: w,
      height: h,
      creativeId: bid.crid,
      ad: bid.adm,
      dealId: bid.dealid,
      advertiserDomains: bid.adomain?.slice()
    });
  }

  const result = converter.fromORTB({ request, response });
  for (const bid of result.bids) {
    const { seatBidId, requestId, cpm, currency, meta, ttl, width, height, creativeId, ad, dealId } = bid;
    assert.ok(expected.has(seatBidId), `Unexpected or duplicate bid ${seatBidId}`);
    assert.equal(bid.mediaType, 'banner');
    assert.deepEqual({
      requestId,
      cpm,
      currency,
      seat: meta.seat,
      ttl,
      width,
      height,
      creativeId,
      ad,
      dealId,
      advertiserDomains: meta.advertiserDomains
    }, expected.get(seatBidId), seatBidId);
    expected.delete(seatBidId);
  }
  assert.deepEqual([...expected.keys()], [], 'Missing converted bids');
}
