# OpenRTB banner response checks

The [Jazzer.js](https://github.com/CodeIntelligenceTesting/jazzer.js) entry point
in `ortb.mjs` passes the request returned by `toORTB` directly to `fromORTB`
so the converter can recover each bid's context. Every bid must come back
exactly once with its own impression, banner dimensions, creative ID, markup,
price, currency, seat, expiry, deal ID and advertiser domains. A no-bid
response must produce an empty bid list.

## Automated regression check

After precompilation, `npm run test:vitest` runs `ortbReplay.mjs` through
the `pretest:vitest` hook before starting Vitest. A failed assertion stops the
test run. The seven fixed cases call the same entry point as Jazzer.js in a
separate Node process, so its minimal `window` and `document` stay isolated.
They require no Jazzer.js installation, browser, bidder requests or ad rendering.

To run only the replay, use the Node version in `.nvmrc` from the repository root.

```sh
npm ci
npx gulp precompile
npm run pretest:vitest
```

Rerun `npx gulp precompile` after editing the target, replay or converter.

## Optional Jazzer.js replay

After precompilation, run these commands in a POSIX shell to replay sample
fixtures with Jazzer.js instrumentation. npm caches the pinned CLI separately.

```sh
mkdir -p build/ortb-banner
printf '0' > build/ortb-banner/no-bid
printf 'B01' > build/ortb-banner/side-only
printf '7!12' > build/ortb-banner/reversed
printf 'Uu1234' > build/ortb-banner/two-seats
printf '\300\123\024\024\024\024' > build/ortb-banner/same-impression
npm exec --yes --package=@jazzer.js/core@4.0.0 -- jazzer dist/src/test/fuzz/ortb.js build/ortb-banner \
  --mode=regression --sync --includes=dist/src/libraries/ortbConverter/
```

## Fixture format

- Byte 0 selects GBP or EUR (bit 0), reverses the impression order (bit 1),
  and sets a 120-second expiry per bid (bits 2–5). Bit 6 omits the response
  currency to check the USD context default. Bit 7 sends all bids to the
  first impression in the selected order. The default expiry is 60 seconds.
- Byte 1 selects deal IDs (bits 0–3) and advertiser domain lists (bits 4–7)
  independently for each bid.
- Bytes 2–5 each contribute one bid at `(byte + 1) / 100` CPM. Each seat gets
  up to two bids. Without price bytes the response is a no-bid. Later bytes
  are ignored.
