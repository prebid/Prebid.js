# Module guidelines

Read this before creating or changing anything in `modules/`. The root [`AGENTS.md`](../AGENTS.md) applies as well:
commands, code comments, PR messages, testing scope and the general review guidelines.
Don't change this file to get a code change through; see
[General guidance](../AGENTS.md#general-guidance).

## Contents

- [Common adapter types](#common-adapter-types)
- [Review guidelines](#review-guidelines)
- [What reviewers check](#what-reviewers-check)
  - [Every module PR](#every-module-pr)
  - [New bidder adapters](#new-bidder-adapters)
  - [Changes to existing bidder adapters](#changes-to-existing-bidder-adapters)
  - [User ID modules](#user-id-modules)
  - [RTD modules](#rtd-modules)
  - [Analytics adapters](#analytics-adapters)
- [Worked examples](AGENTS-examples.md): read these when writing a new module
  - [A bidder adapter](AGENTS-examples.md#a-bidder-adapter)
  - [A User ID submodule](AGENTS-examples.md#a-user-id-submodule)
  - [Spec patterns](../test/AGENTS.md#spec-patterns)
- [Pre-PR checklist](#pre-pr-checklist)

## Common adapter types
- When bid adapter changes need shared type references, look in the core source modules first:
  - `src/adapters/bidderFactory.ts` for bidder registration/build and bidder-spec wiring concepts.
  - `src/userSync.ts` for user sync interfaces, sync option handling, and sync registration behavior.
  - `src/adapterManager.ts` for adapter manager orchestration and type usage patterns around bidder lifecycle.
- Prefer importing or mirroring conventions from these modules instead of redefining local ad-hoc shapes.
- Use imported types for id, analytics, and rtd modules as well whenever possible.
- Always define types for the public interface of an adapter, e.g. each bidder parameter.

## Review guidelines
- If a module change requires a new parameter or makes previously valid parameter values fail at runtime (e.g. new range checks or validation on existing params), flag it as a breaking change and hold it for a major release version. An exception may be made when a reviewer independently validates that a module has no users, which can happen shortly after release; a module maintainer's assertion alone is not enough. Replacing a defunct bidder's adapter with a no-op stub also does not break a working configuration. Adding or tightening TypeScript types for params is welcome in any release and isn't breaking on its own: it changes no runtime behaviour, and a publisher whose build newly reports a type error can fix it at compile time.
- Use the module rules at https://docs.prebid.org/dev-docs/module-rules.html.
- Discourage `application/json` calls: they cause preflight `OPTIONS` calls, which add delay that `text/plain` avoids.
- Make sure people are importing from libraries and our methods whenever possible, e.g. on viewability or accessing navigator.
- Bidder params should always only override that information coming on the request; bidders should never make someone specify something that is generally available in an ortb2 field on the request in bidder params unless they need an override.
- Bid adapters should not import the global `config` from `src/config.js`. For the bidder's own settings, use bid params (per ad unit) or bidder settings (`bidderSettings.get(bidderCode, key)` from `src/bidderSettings.js`, set by the publisher in `pbjs.bidderSettings`); for publisher data, read the bidder config that `setBidderConfig` merges into the request (`bidderRequest.ortb2`, `bidRequest.ortb2`). Read everything else the request already carries from the request: the timeout from `bidderRequest.timeout`, the currency with `getCurrencyFromBidderRequest`, the page from `bidderRequest.refererInfo`, and sync settings from the `syncOptions` passed to `getUserSyncs`; check debug mode with `debugTurnedOn()` from `src/utils.js`. Flag a new bidder-named `setConfig` key (e.g. `pbjs.setConfig({ mybidder: { endpoint } })`) and the `declare module '../src/config'` augmentation that types it, and any adapter that writes global config (`setConfig`, `mergeConfig`, `setDefaults`). Moving an existing adapter off a documented `setConfig` key changes what publishers configure, so keep reading the old key, with a deprecation warning, until a major release.
- Bid adapters must take the page URL, referrer and domain from the request: `bidderRequest.refererInfo` (`page`, `ref`, `domain`, `topmostLocation`) or `bidderRequest.ortb2.site` / `bidRequest.ortb2.site`. Where `page` is null, fall back to `topmostLocation`. Only an adapter that genuinely needs the URL of the frame Prebid runs in (what `window.location.href` returns), as distinct from the page, reads `refererInfo.frameLocation`; flag adapters that use `frameLocation` where they mean the page. Use `ref` for the referrer, never the frame's `document.referrer`. Flag reads of `window.location`, `window.top.location`, `location.href`, `document.referrer`, `getWindowLocation()`, `getWindowTop().location` or the global `getRefererInfo()` in request building, user-sync URLs or other data sent to the bidder. The `pageUrl` setting and the `transmitPageDetail` activity (which `pageDetail` denies) apply to the request's copies only, so a direct read bypasses them; when a request carries only the site's home page, don't try to recover the full URL another way. Don't add a fallback to `window.location` when a request field is null. Reads that never leave the page (the scheme, a local frame check, a debug flag) are fine.
- Discourage bidder adapters from storing their own first-party identifiers when shared ID or another User ID module can provide them. Redundant identifiers add disclosure and compliance burdens; an adapter that needs one must explain why and disclose its storage.
- A submodule of `userId`, `rtdModule`, `fpdModule` or `videoModule` must be registered under the matching key in `modules/.submodules.json`.
- Modules that send a page title read it with `getDocumentTitle(params, win)` from `src/activities/pageDetail.ts`, passing their own activity params (for a bid adapter, `activityParams(MODULE_TYPE_BIDDER, bidderRequest.bidderCode)`); it is empty when the publisher withholds page detail (`transmitPageDetail`). The title is not on the bid request, so that an adapter forwarding the whole request never starts sending it. Flag any direct `document.title` access in a module, and any adapter that starts sending a title it did not send before.
- Page detail a module sends beyond the title (meta tags such as `description`, `keywords`, `og:*`, or anything else in the document) is read from `getPageDocument(params, win, { fallbackWin })` in `src/activities/pageDetail.ts`, with the module's own activity params; it returns `null` when `transmitPageDetail` is denied, and handles cross-origin windows through `fallbackWin`. Prefer its helpers for common lookups: `getTitle(doc, { ogTitle })` and `getMeta(doc, ...selectors)`, where each selector names its attribute (`{ name: 'description' }`, `{ property: 'og:description' }`). Flag `<meta>`, `<title>` or `document.title` reads on the global `document` (or `window.top.document`, `getWindowTop().document`) in code that builds requests, pixels or other data sent off the page; reads that stay on the page (local classification) are fine. The `prebid/no-direct-page-detail-read` lint rule flags these reads in `modules/` and `libraries/`; a read that stays on the page disables it inline, saying why. Use `getPageDocument` only for reading. A module moved onto it must send the same values as before when the activity is allowed: no new fields, tags or fallbacks.
- No one should be accessing navigator from vendor modules; if navigator needs to be accessed, it should be in a common method or library.
- Low priority calls should import the ajax method and use fetch keepalive; they shouldn't use `triggerPixel` when it can be avoided or fail to specify keepalive.
- Telemetry that doesn't affect the auction or rendering (timeout, error, win/loss, latency or debug beacons) must stay off the critical path: send it with `politeTriggerPixel` (a keepalive fetch on the background task queue) or schedule it with `runBackgroundTask`, not immediately with `fetch`, `ajax` or `triggerPixel`, and never one request per bid or seat in a burst. Flag PRs that move such beacons from deferred to immediate, for example "so they aren't lost on busy pages": a page that times out usually has a busy main thread, and reporting the timeout is the least urgent work on it. If delivery on unload matters, queue the unsent beacons and flush them on `visibilitychange` to `hidden` or `pagehide` with `sendBeacon` or a keepalive fetch, removing each from the queue once sent so none goes twice.
- Analytics adapters inherit `disableAnalytics` from the base adapter. If an adapter overrides `enableAnalytics` or adds its own listeners, timers or queued data, make sure disabling cleans those up and calls the base implementation where needed.
- Check that every storage key the module reads or writes is disclosed in its GVL device storage disclosure or an appropriate local disclosure, and describe the use in the module's `.md` file. Do not add empty disclosures. The `storageControl` module blocks undisclosed keys when strict enforcement is enabled, which is its default.
- Bidders should not disincentivize multiformat ad units. A bidder that supports multiple formats on an ad unit but is only capable of sending one format on a request to their endpoint should defer to publisher choices, and should not change the default preferred ad format suddenly, e.g. by adding support for video or native and suddenly preferring it. The possible outcome of this is that publishers would need to drop native declarations from units to continue to transact in banner, a bad outcome for the publisher.
- Make sure any module params are typed in a `.d.ts` file and imported into the JS, or defined inline in the TS file. Also make sure bidder or other module params are exported so anyone importing prebid's types via npm will have access to them.

## What reviewers check

These are the points maintainers raise most often in review of module PRs, grouped by the kind of PR. The rules they
come from are the [module rules](https://docs.prebid.org/dev-docs/module-rules.html), the published guides for
[bid adapters](https://docs.prebid.org/dev-docs/bidder-adaptor.html),
[User ID modules](https://docs.prebid.org/dev-docs/userId-module.html),
[RTD modules](https://docs.prebid.org/dev-docs/add-rtd-submodule.html) and
[analytics adapters](https://docs.prebid.org/dev-docs/integrate-with-the-prebid-analytics-api.html), `PR_REVIEW.md` and
[Review guidelines](#review-guidelines) above. Where this section and a published guide disagree about code (for
example, the guide's examples import `config`), follow this section: it reflects what review accepts.

### Every module PR

- **Answer the automated review.** Codex and other checks comment on every PR. Fix each finding or reply saying why you
  won't, then resolve the thread. Reviewers wait for this before reviewing, and they may overrule a finding that is wrong.
- **CI, lint and coverage pass before you ask for review.** Run the [pre-PR checklist](#pre-pr-checklist). Keep the
  branch free of conflicts by merging `master` into it.
- **Types for the public interface.** Write new modules in TypeScript, or add a `.d.ts` next to a `.js` module and import
  its types in the module (a `.d.ts` that nothing imports doesn't count). Type every param, export the type, and add it to
  the interface the module type uses (`BidderParams`, `ProviderParams`, `ProviderConfig` or `AnalyticsProviderConfig`; see
  the [worked examples](AGENTS-examples.md)). When one of several params is required, use `RequireAtLeastOne` from
  `src/types/objects.d.ts` rather than marking them all optional.
- **Reuse what exists.** Before writing a helper, look in `src/utils.js` (`isStr`, `isPlainObject`, `deepSetValue`,
  `generateUUID`, `getWinDimensions`…), `libraries/` and the adapters built on the same platform. Code that two modules
  share goes into `libraries/<name>Utils/` and both import it. Don't re-implement what core or a core module does for
  you: floors (`priceFloors`), currency (`currency`), sizes, `schain`, first-party data and consent all reach the request
  without module code. For fixed paths, use optional chaining rather than importing `deepAccess`; lint warns on that import.
- **Read from the request, not from the page or the global.** Page URL, referrer, device data, consent and first-party
  data are on the request. For page titles and other page detail, use the activity-aware helpers in
  [Review guidelines](#review-guidelines). Modules never call the public `pbjs`
  API (`getGlobal()`, `pbjs.getUserIds()`, `pbjs.refreshUserIds()` and the like): data from it ignores per-bidder
  scoping and activity controls, and a page can run several Prebid instances.
- **Storage only through the storage manager**, with `getStorageManager` and the module's type
  (`getStorageManager({ bidderCode })` in a bid adapter, `getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName })`
  in a User ID module, `MODULE_TYPE_RTD` and `MODULE_TYPE_ANALYTICS` likewise). Lint rejects `document.cookie`,
  `localStorage` and `sessionStorage`. Every key the module reads or writes is disclosed: in the vendor's device storage
  disclosure on the IAB Global Vendor List when it covers the keys, otherwise in a local file
  (`metadata/disclosures/modules/<module>.json`, referenced as `disclosureURL: 'local://modules/<module>.json'`). Make
  sure the selected disclosure covers every key. With `storageControl` installed, its default strict enforcement blocks
  undisclosed keys. Don't add an empty disclosure, or a `disclosureURL` for storage the module doesn't use. The file
  format is in [`metadata/AGENTS.md`](../metadata/AGENTS.md#local-disclosures).
- **Network calls through `src/ajax.ts`** (`ajax`, `fetch`, `sendBeacon`), never `XMLHttpRequest`, `fetch` or
  `navigator.sendBeacon` directly (lint rejects these); code in `libraries/` follows
  [`libraries/AGENTS.md`](../libraries/AGENTS.md). Send `text/plain` bodies (the default) so the browser makes no
  preflight request; CodeQL flags `application/json`.
- **No external code** unless approved: `loadExternalScript` is allowed only in the files listed in
  `plugins/eslint/approvedLoadExternalScriptPaths.js`, and bid adapters can't import `src/adloader.js` at all. Adding a
  file to that list needs maintainers' approval in the PR.
- **Parse response JSON with `parseUntrustedJSON`** (`src/utils/untrustedJson.ts`) when you parse it yourself. Creatives
  and trackers are HTTPS. A renderer a module supplies runs the creative in a sandboxed frame, and a `postMessage` handler
  checks `event.source` as well as the origin.
- **Log, don't throw.** A timeout or a malformed bid is not an error: use `logWarn` or `logInfo`, keep messages short, and
  skip only the bad item. A `throw` inside `interpretResponse` makes core drop every bid in that response.
- **Don't break publishers in a minor release.** A new required param, a stricter check on an existing one, a changed
  default, a renamed module file or a removed alias waits for a major release. Instead, keep accepting the old param and
  translate it, or keep the old file name as a module that imports the new one. A reviewer may approve an exception after
  independently validating that a module has no users; a module maintainer's assertion is not enough. Removals that a
  major release will make also go in a PR against the branch that collects them, which maintainers name in review.
- **The module `.md` describes the module as merged**: maintainer contact (a group address that receives Prebid notices,
  the same one as in the docs PR), test params that return a bid, and the params. It isn't a place for PR notes, plans or
  core's rules repeated. Link the prebid.github.io docs PR in the PR description.
- **Don't commit generated files.** `metadata/modules/*.json` and the other files listed under
  [General guidance](../AGENTS.md#general-guidance) are rebuilt by the release process.
- **One change per PR, and a title naming the module**: `Example Bid Adapter: add video support`. When a vendor PR also
  changes a core module, the title names both.

### New bidder adapters

- **The bidder code** is lower case letters, digits and underscores, unique in its first six characters (ad server
  targeting keys are truncated), not a reserved word (`all`, `context`, `data`, `general`, `prebid`, `skadn`), and not the
  name of another company's module. The file is `modules/<bidderCode>BidAdapter.ts` or `.js` with imported adjacent
  types; its name must match the bidder code.
- **A second adapter for the same platform**, for example for another legal entity, is an alias (`spec.aliases`) or a
  param of the existing adapter, so its installed base keeps working.
- **Use `ortbConverter`** (`libraries/ortbConverter/converter.js`) when the endpoint speaks OpenRTB. It fills in the
  request from the ad unit, first-party data, consent, `schain`, user IDs, floors and currency, and parses the response;
  customize it with its `imp`, `request` and `bidResponse` hooks rather than rewriting the result. See its `README.md`.
  Without it, read each value from its standard location: `getFloor()` on each bid request, the currency with
  `getCurrencyFromBidderRequest(bidderRequest)` from `libraries/ortb2Utils/currency.js`, `schain` from
  `ortb2.source.ext.schain`, the timeout from `bidderRequest.timeout`. Publishers may configure `ortb2.source.schain`,
  but core normalizes it to `source.ext.schain` before passing the request to adapters.
- **`isBidRequestValid` checks the params the adapter needs, with their types**: a required string is a non-empty
  string, a numeric ID a number. Don't re-check what core validates (`mediaTypes`), and don't reject what you
  documented as accepted.
- **Responses:** set `netRevenue`, `ttl`, `currency`, `creativeId` and the media type (`mtype` in an OpenRTB response),
  and pass `meta.advertiserDomains` from `adomain`. Don't default a missing `adomain` to an empty list. Accept every
  `cur` the request offered.
- **Multiformat ad units:** send every format the ad unit has that you support, in one `imp` where possible. An adapter
  that can only send one never starts preferring a newly supported format over banner (see
  [Review guidelines](#review-guidelines)).
- **Bid params override, never duplicate, the request.** Don't ask publishers for a param the request already carries
  (page, sizes, floors, `tagid`, GPID, user IDs) except as an override. Never create transaction IDs, or send another ID
  (such as `auctionId`) in place of one Prebid withheld: TIDs reach adapters only when the publisher enables them.
- **User syncs** go through `getUserSyncs` and respect `syncOptions`. Pass the consent parameters
  (`getUserSyncParams(gdprConsent, uspConsent, gppConsent)` from `libraries/userSyncUtils/userSyncUtils.js` builds
  `gdpr`, `gdpr_consent`, `us_privacy`, `gpp` and `gpp_sid`), send `gdpr` only when `gdprApplies` is a boolean, and make
  sure a sync iframe forwards them all. Return no syncs when `coppa` is set if your syncs aren't COPPA-safe. Don't pass a
  list of other bidders to sync from your own iframe.
- **Consent comes from the request**: don't query the CMP or add a fallback when consent is missing.
- **GVL ID:** set `gvlid` to your own ID on the IAB Global Vendor List if you have one (an alias with its own ID sets it
  on the alias), or `acpId` if you are only on Google's Additional Consent provider list. Don't use another company's ID
  without saying in the PR how the two are related.
- **Win, billing and timeout notices** from the `onBidWon`, `onBidBillable` and `onTimeout` hooks are disclosed on the
  docs page, especially timeout reports. Use `onBidBillable` for billing URLs (`burl`) so deferred billing works; send
  notices off the critical path (see [Review guidelines](#review-guidelines)).
- **Avoid redundant first-party IDs.** Use the IDs the User ID module provides (`bidRequest.userIdAsEids`, or EIDs in the
  ORTB request). Storing another identifier adds disclosure and compliance burdens; explain the need and disclose it.
- **The docs PR** adds `dev-docs/bidders/<bidderCode>.md` to prebid.github.io with the same params, media types and
  feature flags as the code.

### Changes to existing bidder adapters

- **Add tests for the lines you changed**, even a one-line fix: changed code needs coverage, and a test pins the
  value against later refactors.
- **Changes stay backward compatible** in a minor release (see [Every module PR](#every-module-pr)). When an endpoint
  moves a field in its response, read the new location and fall back to the old one.
- **Convert to TypeScript or type the params while you are there** when the PR changes the params.
- **Update the docs page** in the same release when params, media types or supported features change.
- **Don't change other adapters**, except to move shared code into `libraries/` and import it from both.

### User ID modules

- **File and names:** `modules/<name>IdSystem.ts` (or `.js` with imported adjacent types), `name` (and `MODULE_NAME`)
  in camel case ending in `Id`, registered with `submodule('userId', spec)` and listed under `userId` in
  `modules/.submodules.json`.
- **`getId` is the only method that makes requests.** `decode` only decodes stored data and returns `undefined` when
  there is no ID; `extendId` only updates what is stored. A `callback` always ends by calling `setId`, on every path
  (error, timeout, opt-out), so auctions don't wait out `auctionDelay`.
- **Let the User ID module store the ID.** It stores what `getId` returns, under the publisher's `storage` config. A
  module that has to manage storage itself uses the `handle` passed to `getId` / `extendId` (`set`, `remove`, `touch`,
  `manage`; see `IdHandle` in `modules/userId/spec.ts`) rather than writing keys of its own. Don't write an ID somewhere
  for another script to pick up.
- **Declare the EIDs on the submodule** (`eids`, with the provider's real domain as `source` and an `atype`), keyed by
  the key `decode` returns.
- **Read consent from the `consentData` argument**, and respect an opt-out on every path, including IDs already stored.
- **Set `gvlid`** if the provider is on the GVL; without it the module may be excluded where TCF applies.
- **Collect nothing else from the page** and report nothing back (no analytics, no auction data): see the
  [module rules](https://docs.prebid.org/dev-docs/module-rules.html).

### RTD modules

- **Name, register and type:** `modules/<name>RtdProvider.ts` (or `.js` with imported adjacent types),
  `submodule('realTimeData', spec)`, listed under
  `rtdModule` in `modules/.submodules.json`, typed with `RtdProviderSpec` from `modules/rtdModule/spec.ts` and a
  `ProviderConfig` augmentation for its params.
- **Config and consent come from the arguments** passed to `init`, `getBidRequestData` and the event handlers; don't
  call `getConfig` or poll the CMP.
- **Write data as first-party data**: into `reqBidsConfigObj.ortb2Fragments.global` or `.bidder[bidderCode]`, or into an
  ad unit's `ortb2Imp`, under a key or segment taxonomy of your own. Never overwrite a field the publisher or another
  module set, or reuse a field with another meaning (other bidders read these). Send bidder-specific data only to the
  bidders the publisher lists.
- **Always call the `getBidRequestData` callback**, including on error and when the page is hidden, and do nothing to
  the request after RTD has released it. Don't depend on `waitForIt` or `auctionDelay`; ask for them in the docs if you
  need them.
- **Activity controls apply** to what the module reads and sends: check `isActivityAllowed` (`src/activities/rules.ts`)
  with `activityParams(MODULE_TYPE_RTD, name)` for the activity that governs it, for example `ACTIVITY_TRANSMIT_PRECISE_GEO`
  or `ACTIVITY_ENRICH_UFPD` from `src/activities/activities.ts`.
- **External scripts** need approval (see [Every module PR](#every-module-pr)) and a prominent disclosure in the docs.
- **The `.md` file** shows example config and what the module adds to the request or to targeting.

### Analytics adapters

- **Build on `libraries/analyticsAdapter/AnalyticsAdapter.ts`** and register with
  `adapterManager.registerAnalyticsAdapter({ adapter, code, gvlid })`. Type the options with an
  `AnalyticsProviderConfig` augmentation.
- **Support being disabled and re-enabled** while the page is open (consent can change): if the adapter overrides
  `enableAnalytics`, its `disableAnalytics` removes listeners, timers and queued data.
- **Batch and defer.** Send batches with `keepalive` or `sendBeacon`, not a request per event; opt in to
  `flushOnPageHide` only if `track` is cheap and synchronous.
- **Collect only what the reporting needs**, and keep payload shapes stable once published.
- **Analytics observes the auction; it must not supply inputs to it.** Analytics Rule 1 prohibits bidding or supplying auction parameters; RTD Rule 3 reserves privacy-sensitive user information (including IDs) supplied to the auction for User ID modules, and User ID Rule 2 reserves analytics reporting for analytics adapters. Check indirect paths as well as direct writes to bid requests: shared storage, globals, targeting and cross-module calls. Do not implement advertising identity establishment or persistence in analytics as an alternative to the User ID framework. Reading an already authorized ID for permitted reporting or using an event correlation ID confined to analytics is not the same as establishing an advertising identity.
- **Review example: [#16641](https://github.com/prebid/Prebid.js/pull/16641) (declined).** The Intent IQ analytics adapter proposed generating and persisting a PCID in the same first-party storage used by its User ID module when that module was absent or unconfigured, then contacting its server for opt-out status and reporting the ID. This is an indirect identity input path even though the patch did not itself write EIDs into bid requests. [Codex's P1 review](https://github.com/prebid/Prebid.js/pull/16641#discussion_r5019294181) recognized standalone ID management but asked for publisher opt-in rather than challenging the module boundary; the contributor's agent added a default-off `manageFirstPartyId` option and addressed consent/lifecycle findings. The maintainer declined the PR. The correct review is to block the identity functionality itself and require it to live in the User ID framework, not to make the out-of-scope implementation more robust. Check the architecture and module rules first, then review the correctness of permitted functionality.

## Worked examples

Read [`AGENTS-examples.md`](AGENTS-examples.md) when writing a new module: a bidder adapter and a User ID submodule,
with their module `.md` and storage disclosure. Their specs are under [Spec patterns](../test/AGENTS.md#spec-patterns)
in `test/AGENTS.md`.

## Pre-PR checklist

1. `npx gulp lint --nolintfix --files <changed files>` reports nothing (drop `--nolintfix` to let it fix what it can).
2. `npx gulp test-only --file <your spec>` passes, then the full `npx gulp test-only` once.
3. Changed lines are at least 80% covered (see [Commands](../AGENTS.md#commands)).
4. A new or changed TypeScript interface type-checks: `npx gulp ts`, then `npx gulp ts-strict`.
5. New modules: the `.md` with maintainer address and working test params; a submodule listed in
   `modules/.submodules.json`; a disclosure for any storage; no generated `metadata/` files in the diff.
6. The PR title names the module (`Example Bid Adapter: …`), the description says what changed and why, gives test
   params for a new adapter, and links the prebid.github.io docs PR.
7. After opening the PR, answer each automated review finding and get CI green before asking for review.
