# OpenRTB banner response checks

The [Jazzer.js](https://github.com/CodeIntelligenceTesting/jazzer.js) entry point in
`ortb.mjs` checks that each bid comes back exactly once with the correct impression,
CPM, currency, seat and expiry. It passes the request returned by `toORTB` directly to
`fromORTB` so the converter can recover the original bid contexts. It also checks
that a no-bid response produces no bids.

## Replay locally

From the repository root, use the Node.js version in `.nvmrc` and a POSIX shell.
Run the target in its own Node process because it supplies a minimal `window` and
`document` before loading Prebid. It does not contact bidders or render ads.

```sh
npm ci
npx gulp precompile
mkdir -p build/ortb-corpus
printf '0' > build/ortb-corpus/no-bid
printf 'B1' > build/ortb-corpus/side-only
printf 'G12' > build/ortb-corpus/reversed
printf 'U1234' > build/ortb-corpus/two-seats
npm exec --yes --package=@jazzer.js/core@4.0.0 -- jazzer dist/src/test/fuzz/ortb.js build/ortb-corpus \
  --mode=regression --sync --includes=dist/src/libraries/ortbConverter/
```

Rerun `npx gulp precompile` after editing the target or the converter. The command
above replays the four fixtures and the empty input. A successful run exits with
status zero. Jazzer.js is installed in npm's cache and is separate from the
dependencies used to build Prebid.js.

## Fixture format

The first byte chooses the currency (bit 0), reverses impression order (bit 1)
and selects an explicit 120-second expiry for each bid (bits 2–5). Other bids
use the 60-second default. Each of the next four bytes contributes one bid at
`(byte + 1) / 100` CPM. Each seat gets at most two bids. No price bytes means
no bid. The target ignores bytes after the fifth.
