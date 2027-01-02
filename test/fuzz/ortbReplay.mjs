import { test } from 'node:test';
import { Buffer } from 'node:buffer';
import { fuzz } from './ortb.js';

const cases = [
  ['empty input', []],
  ['no bids', [0, 0]],
  ['one side bid with default currency and TTL', [0x42, 0, 0]],
  ['reversed sizes, mixed expiry and optional fields', [0x07, 0x21, 0, 255]],
  ['second seat with a single bid', [0x28, 0x44, 30, 20, 10]],
  ['two seats with different deals and advertisers', [0x14, 0xff, 5, 10, 15, 20]],
  ['multiple equal-price bids for the same impression', [0xc0, 0x53, 20, 20, 20, 20]]
];

for (const [name, input] of cases) {
  test(name, () => fuzz(Buffer.from(input)));
}
