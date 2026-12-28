# Prebid Server bid adapter

This folder is the adapter that sends the bids of the bidders listed in an `s2sConfig` to a Prebid Server cluster as
one OpenRTB request, and turns the response back into bids for those bidders.

## Files

- `index.ts`: the `S2SConfig` type, its defaults (`s2sDefaultConfig`) and validation (`validateConfig`); user syncs
  through the `cookie_sync` endpoint; the `processPBSRequest` hook that sends the request; accepting response bids.
- `ortbConverter.js`: `ortbConverter` with the `pbsExtensions` processors from `libraries/pbsExtensions/`, overridden
  where one request carries several bidders.
- `bidderConfig.js`: bidder-specific first-party data and EIDs, merged before the request is built (`premergeFpd`).

Which `s2sConfig` a bidder's bids go to (`s2sConfigName` on an ad unit bid, the owning config otherwise) and
`s2sConfig.alwaysHasCapacity` are handled in `src/adapterManager.ts`, not here.

## What reviewers check

- **Per-bidder data stays per bidder.** Bid params go to `imp.ext.prebid.bidder.<bidder>` (with
  `s2sConfig.adapterOptions` merged in), bidder FPD to `ext.prebid.bidderconfig`, schains to `ext.prebid.schains`, and
  aliases to `ext.prebid.aliases`; only global FPD goes into the request body. A processor that reads a single
  bidder's request needs an override that runs it for each bidder in `context.actualBidderRequests` or
  `context.actualBidRequests`, as `params`, `bidfloor`, `extPrebidAliases` and `extPrebidPageViewIds` have.
- **Activity controls apply to the server and to each bidder.** The request is checked against
  `s2sActivityParams(s2sConfig)`, which names the `s2sConfig` so a publisher can deny one server; each bidder's data is
  also checked against `activityParams(MODULE_TYPE_BIDDER, bidder)`. Data a bidder receives through Prebid Server
  passes both (`getRedactor` in `ortbConverter.js`).
- **TIDs** are sent as `source.tid` only when `transmitTid` is allowed for the `s2sConfig`; otherwise the request tells
  Prebid Server not to create them (`ext.prebid.createtids: false`).
- **One floor per imp.** An imp serves several bidders, so its floor is the lowest of theirs, compared across
  currencies, and there is none when any bidder has none.
- **Bids only from bidders that were asked**, unless `s2sConfig.allowUnknownBidderCodes` is set; others are rejected
  as `BIDDER_DISALLOWED`.
- **New `s2sConfig` options** are typed on `S2SConfig` with a doc comment, documented in prebid.github.io's
  `dev-docs/modules/prebidServer.md`, and follow
  [Core, libraries and cross-module changes](../../AGENTS.md#core-libraries-and-cross-module-changes). A new
  `ext.prebid` field must be one Prebid Server accepts; say where it is documented.
- **Video-only code** is wrapped in `if (FEATURES.VIDEO)`, as in `libraries/pbsExtensions/processors/pbs.js`.

## Testing

```
npx gulp test-only --file test/spec/modules/prebidServerBidAdapter_spec.js
```

Also run, as the change requires:

- `test/spec/ortbConverter/pbsExtensions/*_spec.js` for changes in `libraries/pbsExtensions/`;
- `test/spec/unit/core/adapterManager_spec.js` for routing between configs;
- `test/spec/modules/s2sTesting_spec.js` for client and server bid sources;
- the specs of bid adapters that use `pbsExtensions` (`git grep -l pbsExtensions -- modules libraries`).

## Pitfalls

- **`libraries/pbsExtensions/` is shared.** Bid adapters whose endpoint runs Prebid Server use the same processors, so
  a change there changes their requests too.
- **`processPBSRequest` is a hook that the debugging module intercepts** (`modules/debugging/debugging.js`); keep its
  arguments and callbacks compatible.
- **Stored impressions** are requested with bidder code `null`; the response bid is linked back to that request so
  events like `BID_WON` still work. Keep that path when changing how response bids are matched to requests.
- **Several `s2sConfig`s can list the same bidder.** Code that looks up "the" config for a bidder has to respect
  `s2sConfigName` routing; use the `s2sConfig` passed with the request.
