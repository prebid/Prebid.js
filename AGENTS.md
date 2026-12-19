# Repo guidelines for Codex

This file contains instructions for the Codex agent and its friends when working on tasks in this repository.

It is written for agents. For commands, it is authoritative: where `CONTRIBUTING.md` or
`PR_REVIEW.md` disagree with it about what to run, they are out of date.

Most PRs here add or change a vendor module: a bid adapter, a User ID module, an RTD provider or an analytics
adapter. [What reviewers check](#what-reviewers-check) lists the points maintainers raise in review of those PRs, so
contributors and their agents can meet them before opening one. Update this file in the same PR when a review
expectation changes.

## Contents

- [Commands](#commands)
- [Code Comments](#code-comments)
- [PR message guidelines](#pr-message-guidelines)
- [Say when you wrote something](#say-when-you-wrote-something)
- [Issue template](#issue-template)
- [General guidance](#general-guidance)
- [Testing scope](#testing-scope)
- [Additional context](#additional-context)
- [Common adapter types](#common-adapter-types)
- [Review guidelines](#review-guidelines)
- [What reviewers check](#what-reviewers-check)
  - [Every module PR](#every-module-pr)
  - [New bidder adapters](#new-bidder-adapters)
  - [Changes to existing bidder adapters](#changes-to-existing-bidder-adapters)
  - [User ID modules](#user-id-modules)
  - [RTD modules](#rtd-modules)
  - [Analytics adapters](#analytics-adapters)
  - [Core, libraries and cross-module changes](#core-libraries-and-cross-module-changes)
- [Worked examples](#worked-examples)
  - [A bidder adapter](#a-bidder-adapter)
  - [A User ID submodule](#a-user-id-submodule)
  - [Spec patterns](#spec-patterns)
- [Pre-PR checklist](#pre-pr-checklist)

## Commands

| To… | Run | Notes |
|---|---|---|
| run one spec while iterating | `npx gulp test-only --file test/spec/modules/xBidAdapter_spec.js` | pass the source-relative path; it is resolved under `dist/src` for you. About 15–20 s after an edit, whatever the spec's size: gulp startup, a precompile that rewrites only what changed and skips the type checks, then Vitest, roughly a third each. `test-only` never collects coverage, so `--no-coverage` changes nothing here |
| re-run a spec without rebuilding | `npx gulp test-only-nobuild --file <spec> --no-coverage` | about 8 s. Skips the precompile, so only correct if you have not edited sources since the last one |
| validate before you finish | `npx gulp test-only` | the whole suite, one feature variant. `--file` cannot validate — see below |
| vary a feature flag | add `--disable VIDEO,GREEDY` to a task that precompiles | your list *replaces* the default, which is `GREEDY` — include it, or you have also switched it on |
| check your change is covered | `npx gulp test-only-nobuild --file <spec>`, then read `build/coverage/chunks/1/lcov.info` | coverage is on by default; the paths in it are source-relative, so they match the files you edited |
| check a file against the 80% rule | `npx gulp test-coverage`, then `find build/coverage/chunks -name lcov.info -printf ' -a %p' \| xargs lcov -o build/coverage/coverage.info` | needs the `lcov` package. Not the same as the row above — see below |
| lint the whole repo | `npx gulp lint` | **rewrites your files** (`--fix` is on by default); `git diff` afterwards to see what it changed |
| lint only what you changed | `npx gulp lint --files src/a.ts,modules/b.js` | comma separated. Much faster than the whole repo |
| lint without touching files | `npx gulp lint --nolintfix` | this is what CI checks |
| type-check | `npx gulp ts`, then `npx gulp ts-strict` | `ts-strict` checks the emitted declarations the way a consumer's compiler sees them |
| run the non-browser tests | `npx gulp test-build-logic` | mocha; the only suite that needs no browser |
| clear the build caches | `npx gulp clean-cache` | only needed after changing the build system itself. `gulp clean` deliberately leaves the caches alone |

### Things that will cost you a wrong answer

- **`--file` iterates; it does not validate.** With `--file`, only that spec runs, so nothing about
  specs leaking global state into each other is exercised — and CI runs every spec. A spec passing
  alone does not mean the suite passes. Finish with a full `npx gulp test-only`.
- **`gulp serve-and-test`, and every other `gulp serve*` task, never exit.** They keep a server
  running, and most also watch for changes (Vitest runs in watch mode in `serve-and-test`). Do not
  reach for one as a one-shot check; it will hang until you kill it. Nor is `serve-and-test` a
  faster loop than `test-only --file`: it takes about a minute to start, rebuilds the dev bundle
  alongside the tests, can crash when two bundle builds overlap, and on Windows leaves Vitest and
  Chromium running and holding the port unless you `taskkill /T /F` the gulp and Vitest processes.
- **`--watch` on a gulp command line never reaches the task.** gulp passes it to Node, which then
  re-runs gulp on file changes. To watch the tests, use `npx gulp serve-and-test` or
  `npm run test:vitest:watch`. Paired with `npx gulp precompile` after each edit, the latter re-runs
  only the specs that import what changed - until you add, delete or rename a source: the next
  precompile then empties and rebuilds `dist/src`, and the watcher sees every file change.
- **`gulp test` is not your gate.** On top of `test-only` it runs `clean`, a repo-wide auto-fixing
  lint, and a second feature variant, and runs the suite twice. Use `test-only`.
- **`--file` does not narrow the Babel/precompile step.** It selects which specs run, and drops the
  type checks (`ts-strict`, `check-declarations`, `ts-consumer`) that a plain `test-only` or
  `precompile` runs. Only `test-only-nobuild` skips compilation.
- **`--nolint` only does something for `gulp test` and `gulp serve`.** Every `test-only*` task, and
  `test-coverage`, already skip linting.
- **Use `--no-coverage`, never `--coverage=false`.** The latter parses to the string `"false"`, which
  is truthy, so coverage stays on.
- **`TEST_CHUNKS`, `TEST_CHUNK` and `TEST_PAT` are ignored when `--file` is given.** Without
  them a run covers the whole suite at once; you do not need to set them.
- **Never read a file's coverage off a `--file` run.** Other specs exercise it too, so only a
  whole-suite run (`test-coverage`) gives its real number. The merge in the table also combines
  per-shard reports, such as the ones CI uploads.
- **Do not run bare `npx eslint`.** Without `--cache` it *deletes* `.eslintcache`, and rebuilding it
  costs a full pass over the repo. Go through `gulp lint`, which always passes the cache flags. (CI
  runs bare `npx eslint` on purpose: it has no cache to lose, and it keeps `eslint.config.js`
  authoritative rather than letting lint configuration accumulate in the gulp task.)
- **After you rename or delete a `.ts`**, the next precompile prints
  `N cached declaration(s) had no source and were left out of 'dist/src'`. That is routine — the
  compiler keeps its old output. Anything in that list you did *not* just rename or delete is
  missing from the build, not housekeeping.
- **In a new git worktree, do not symlink `node_modules`.** webpack resolves the symlink to the
  main checkout, so the build's `node_modules` excludes (which use the worktree's path) stop
  matching and babel compiles dependencies, failing with `exports is not defined`. Hard-link a copy
  instead: `cp -al <main checkout>/node_modules .` takes about a second and no extra disk space.
  Hard links share file contents with the main checkout, so before adding, removing or upgrading a
  dependency in a worktree, run `npm ci` first.
- **In WebKit (Safari CI), a cookie read can show a value that was already overwritten or deleted.**
  WebKit re-applies each `document.cookie` write a moment later, so a late copy of an older write can
  land after a newer one. The test runner waits for this to settle between tests and hooks, but not
  within one. So don't write a cookie in a test body and then expect the code under test to change or
  delete it: set it up in a `beforeEach` instead. Chromium never shows this, so a passing local run
  proves nothing about it. `test/vitest/cookies.mjs` has the details.
- If you add tests, make sure they pass in this environment, not just in principle.

## Code Comments
- Default to no comment. Code shows *how*; comment only to carry *why* — a non-obvious constraint, deliberate deviation, gotcha, or workaround.
- Never narrate the code ("loop over users", "parse the body"), restate names/types/signatures, or mark block ends.
- Never narrate the change ("fixed X", "updated to Y", "as requested"). A comment must read correctly to someone seeing the file fresh who never saw the diff; change context belongs in the commit message.
- Delete by default. A comment that just restates a decision the code already reflects — "1 vCPU is deliberate", "right-sized from prod" — is dead weight even when it points to a doc: the doc is where anyone questioning it looks anyway. Keep inline only what a reader needs *at that line* and can't get from the code — a non-obvious invariant/constraint ("timeout must stay < interval — ALB rule") or a cross-file sync obligation ("keep in sync with the router's TGs").
- Comments must stand on their own with any link removed — encode the substance, never a pointer as a substitute for it. Banned: specs, section numbers, design docs — point-in-time artifacts that get superseded and rot ("spec §7" is the canonical case). Fine: a maintained doc/README at a stable path — and when the *why* is a system-level narrative ("why it's built this way"), extract it there as a *pure* extraction: not an inline block, and not a comment that merely points to the doc. What stays inline are the non-obvious local details, which reference the doc only when a reader genuinely needs it *at that line* — a pointer-only comment generally shouldn't exist at all. Tickets, Confluence, RFCs, permalinks stay fine as trailing breadcrumbs.
- Occam's razor on every comment you *keep*, not just the ones you delete. "Carries a real *why*" and "is worded minimally" are independent judgments — a genuine *why* can still be 3x too long, and "it's a real why" is not license to keep the wording verbatim. Keep only the one non-obvious fact a reader needs *at that line*, in the fewest words; cut the mechanism the code already shows, where a value is consumed downstream, the consequence-of-the-consequence, and justification-of-the-justification. A 5-line block almost never survives intact — suspect it on sight; the razored answer is sometimes zero.
- A one-line summary on a public function/endpoint is fine; inline restatement of a single clear line never is.
- TODOs are fine and don't need issue IDs — but a TODO is a marker, not a substitute for doing the work in scope.

## PR message guidelines
- Summaries should describe the changes concisely and reference file lines using the citation format. Describe your task in the PR description so reviewers are well aware of what you are attempting.
- Document the results of `gulp lint` and `gulp test-only` in the PR description if the commands are successful.
- Title module changes as `X Adapter: short description` where X is the name of an adapter, e.g. `Rubicon Bid Adapter: stylistic changes`; changes to `/src` should be titled `Core: short description`.
- Keep PRs scoped to a single change type. Add a release-notes category label (e.g. `feature` or `fix`); `PR_REVIEW.md` has the current list. Agents must not apply SemVer labels (`major`, `minor` or `patch`); maintainers decide those. The release drafter versions the next release from them, and a `patch` label overrides its `minor` default.

## Say when you wrote something
Anything you post to GitHub may run under a person's account, so readers will assume that person wrote it unless you say otherwise.
- Start every comment you post with a line saying an AI agent wrote it, and for whom. That covers PR and issue comments, review comments and replies, review summaries, and comments left when closing or reopening something. Example:
  `> 🤖 *This comment was written by an AI agent (<agent name>) on behalf of @<github user>.*`
  Keep that line when you edit one of your comments later.
- End PR and issue descriptions you write with a similar note, e.g. `🤖 Generated with <agent name>`.
- Don't remove or reword a person's own comments to look agent-written, or yours to look human-written.

## Issue template
- Fill out every section of `.github/ISSUE_TEMPLATE.md` when filing issues, including steps to reproduce and platform details. If there isn't an associated issue, include this template in any PR.

## General guidance
- Node.js `>=24.22.1 <25` or `>=26.12.1` is required (`engines` in `package.json`); `.nvmrc` pins the version CI uses. Dependencies are managed with `npm`.
- New modules and changes to module parameters must provide exported TypeScript types for their public interface, defined in TypeScript or imported from an adjacent `.d.ts` file.
- Added or modified code must have at least 80% unit test coverage. See the table above for how to measure it.
- Link any required documentation PRs in the PR description.
- To read the docs, fetch the Markdown: every docs.prebid.org page is published as its source by replacing `.html` with `.md`, e.g. `https://docs.prebid.org/dev-docs/bidders/<biddercode>.md` for a bidder's documented params and supported features. `https://docs.prebid.org/llms.txt` lists every page. The docs source is the `prebid/prebid.github.io` repo.
- Avoid modifying files in `node_modules` or generated build artifacts under `build`.
- Do not hand-edit generated files that are tracked in the repo — the release process regenerates and commits them (most through `gulp build-release`), so your change would be overwritten. Today that means `.github/codeql/queries/autogen_fp*.qll`, `integrationExamples/gpt/x-domain/creative.html` (into which `build/creative/creative.js` is inlined), the browserslist entries in `package-lock.json`, and `metadata/modules/*.json`, which `gulp update-metadata` owns. Each of these says so in its first few lines: if a file you are about to change announces that it is autogenerated, change the generator instead.
- Do not include changes to `package-lock.json` that are not relevant to the task.
- Don't change this file or any other `.md` file in the repo root (`README.md`, `CONTRIBUTING.md`, `PR_REVIEW.md`, `SECURITY.md` and the like) to get a code change through, for example by relaxing a rule your change breaks. These files hold repository policy, and a maintainer decides changes to them. If your task really is to change one of them, say so in the PR description so a maintainer reviews that file.
- If you're examining this Prebid.js repo under owner or organization "prebid", don't open PRs against it directly: ask your user to make a fork and open the PR from there. Either way, say an agent wrote it, as described in [Say when you wrote something](#say-when-you-wrote-something). If this is a fork of prebid/Prebid.js you can ignore this bullet point.
- Always include the string 'codex' or 'agent' in any branch you create.
- `CONTRIBUTING.md` and `PR_REVIEW.md` cover contribution process and review policy; read them for that. For commands, this file wins.

## Testing scope
- When you modify or add source or test files, run only the affected unit tests while you iterate, then the full suite once before you finish.
- While iterating, avoid extra commands that rebuild all modules when only a subset are changed. The precompile that the affected-spec command itself runs (`test-only --file` precompiles everything) is fine, and so is the required full-suite run before you finish.
- Never call `it()`, `describe()` or a hook (`before`, `after`, `beforeEach`, `afterEach`) inside a test or hook.
  Mocha silently ignores them, so under Mocha their assertions never run and the spec passes anyway. Define them in
  the enclosing `describe()`, and do cleanup a test needs with `try`/`finally` in the test. The test runner's Mocha
  shim (`test/vitest/setup.mjs`) fails the running test on any of them, and lint (`mocha/no-nested-tests`) reports
  a nested `it()` or `describe()`, though not a nested hook.

## Additional context
- For additional context on repo history, consult https://github.com/prebid/github-activity-db/blob/main/CLAUDE.md on how to download and access repo history in a database you can search locally.

## Common adapter types
- When bid adapter changes need shared type references, look in the core source modules first:
  - `src/adapters/bidderFactory.ts` for bidder registration/build and bidder-spec wiring concepts.
  - `src/userSync.ts` for user sync interfaces, sync option handling, and sync registration behavior.
  - `src/adapterManager.ts` for adapter manager orchestration and type usage patterns around bidder lifecycle.
- Prefer importing or mirroring conventions from these modules instead of redefining local ad-hoc shapes.
- Use imported types for id, analytics, and rtd modules as well whenever possible.
- Always define types for the public interface of an adapter, e.g. each bidder parameter.

## Review guidelines
- Use the guidelines in `PR_REVIEW.md` when doing PR reviews. Make all your comments and code suggestions on the PR itself instead of in linked tasks when commenting in a PR review.
- A PR that changes `AGENTS.md` or another root `.md` file is not a violation in itself, and not a blocking (P1) finding: maintainers change these files on purpose. Point the change out so a human reviews it, and raise a finding only when it weakens a rule in a way that seems to serve the PR's code change rather than its stated purpose. Don't ask for a root file to be moved elsewhere for this reason.
- Prebid.js runs on publishers' pages and works for publishers. Flag vendor code that costs the publisher something (page performance, auction latency, data, or control over their own setup) for the vendor's benefit, even when the code is correct. Ask for it to be removed, or made an opt-in the publisher controls that is off by default. A reason like "so we don't lose data" or "for our reporting" doesn't justify the cost. Examples, several with their own rules below: telemetry sent urgently instead of deferred, network requests or storage beyond what the auction needs, overriding or ignoring publisher settings (timeouts, floors, price granularity, preferred formats), and quietly changing a default in the vendor's favour.
- If a module change requires a new parameter or invalidates previously valid parameter values (e.g. stricter typing or range checks on existing params), flag it as a breaking change and hold it for a major release version. An exception may be made when a reviewer independently validates that a module has no users, which can happen shortly after release; a module maintainer's assertion alone is not enough. Replacing a defunct bidder's adapter with a no-op stub also does not break a working configuration.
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
- Metadata files that say do not edit in the comments should not be edited; the build process is responsible for updating the metadata files.
- PRs should not need to modify https://github.com/prebid/Prebid.js/blob/master/metadata/overrides.mjs as module codes and module names should generally match.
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
  the [worked examples](#worked-examples)). When one of several params is required, use `RequireAtLeastOne` from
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
  undisclosed keys. Don't add an empty disclosure, or a `disclosureURL` for storage the module doesn't use.
- **Network calls through `src/ajax.ts`** (`ajax`, `fetch`, `sendBeacon`), never `XMLHttpRequest`, `fetch` or
  `navigator.sendBeacon` directly (lint rejects these). Code in `libraries/` shared by several modules uses the qualified
  variants (`qualifiedAjaxBuilder(moduleType, moduleName)`, `qualifiedPoliteTriggerPixel` from `src/pixels.ts`), so
  activity controls apply to the module that called it. Send `text/plain` bodies (the default) so the browser makes no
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
  [General guidance](#general-guidance) are rebuilt by the release process.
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

### Core, libraries and cross-module changes

- **Discuss larger changes first** in an issue; a second core member reviews core PRs.
- **Keep behaviour for publishers who don't opt in.** New behaviour that costs anything is off by default and
  documented.
- **Shared libraries** take the calling module's type and name, so activity controls apply per module.
- **Say what each adapter touched by a sweep gains or loses**, and ask its maintainers to confirm when the change is
  visible to their endpoint.

## Worked examples

These compile and pass lint and their specs on `master`. Replace `example`, the URLs and the GVL ID with your own.

### A bidder adapter

`modules/exampleBidAdapter.ts`: typed params with `RequireAtLeastOne`, `ortbConverter`, validation, user syncs with
consent.

```ts
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { getUserSyncParams } from '../libraries/userSyncUtils/userSyncUtils.js';
import { type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, VIDEO } from '../src/mediaTypes.js';
import type { RequireAtLeastOne } from '../src/types/objects.d.ts';
import { deepSetValue, formatQS } from '../src/utils.js';

const BIDDER_CODE = 'example';
const GVLID = 1234; // your own ID on the IAB Global Vendor List
const ENDPOINT_URL = 'https://bid.example.com/openrtb2/prebid';
const SYNC_URL = 'https://sync.example.com/usersync';

export type ExampleBidParams = RequireAtLeastOne<{
  /**
   * Placement ID, assigned during onboarding.
   */
  placementId?: string;
  /**
   * Publisher ID, for publishers set up with one ID for every placement.
   */
  publisherId?: string;
}, 'placementId' | 'publisherId'>;

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: ExampleBidParams;
  }
}

const converter = ortbConverter<typeof BIDDER_CODE>({
  context: {
    netRevenue: true,
    ttl: 300,
    currency: 'USD',
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    const { placementId, publisherId } = bidRequest.params;
    deepSetValue(imp, `ext.${BIDDER_CODE}`, { placementId, publisherId });
    return imp;
  },
});

const isNonEmptyString = (value: unknown): boolean => typeof value === 'string' && value.length > 0;

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  supportedMediaTypes: [BANNER, VIDEO],
  isBidRequestValid(bid) {
    const { placementId, publisherId } = bid.params ?? {} as Partial<ExampleBidParams>;
    return isNonEmptyString(placementId) || isNonEmptyString(publisherId);
  },
  buildRequests(validBidRequests, bidderRequest) {
    return {
      method: 'POST',
      url: ENDPOINT_URL,
      data: converter.toORTB({ bidRequests: validBidRequests, bidderRequest }),
    };
  },
  interpretResponse(serverResponse, request) {
    if (!serverResponse?.body) {
      return [];
    }
    return converter.fromORTB({ response: serverResponse.body, request: request.data });
  },
  getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent, coppa) {
    if (!syncOptions.iframeEnabled || coppa) {
      return [];
    }
    const params = getUserSyncParams(gdprConsent, uspConsent, gppConsent);
    if (params.gpp_sid == null) delete params.gpp_sid;
    const query = formatQS(params);
    return [{ type: 'iframe', url: `${SYNC_URL}${query ? `?${query}` : ''}` }];
  },
};

registerBidder(spec);
```

Notes:

- `converter.toORTB` already carries the page, device, consent, `schain`, EIDs and first-party data. The Floors module
  supplies floors (`imp.bidfloor`), and the Currency module supplies `cur` and conversion. The `imp` hook adds only the
  bidder's own params. A configured ad server currency is also available through `getCurrencyFromBidderRequest` without
  the Currency module.
- `fromORTB` takes the media type from each bid's `mtype`. If the endpoint doesn't set it, set `context.mediaType` or a
  `bidResponse` hook (see the converter's `README.md`); otherwise the converter logs an error and skips the bid.
- The data is sent as `text/plain`, the default, so there is no preflight request.
- The module `.md` (`modules/exampleBidAdapter.md`) has the maintainer address and test params:

  ````md
  # Overview

  ```
  Module Name: Example Bidder Adapter
  Module Type: Bidder Adapter
  Maintainer: prebid@example.com
  ```

  # Description

  Connects to Example's OpenRTB endpoint for banner and video demand.

  # Test Parameters

  ```js
  var adUnits = [{
    code: 'test-div',
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    bids: [{ bidder: 'example', params: { placementId: 'test-placement' } }]
  }];
  ```
  ````

### A User ID submodule

`modules/exampleIdSystem.ts`: typed params and ID, storage manager with the module type, a GVL ID, a local disclosure,
consent on the request, and EIDs. List it under `userId` in `modules/.submodules.json`.

```ts
import { MODULE_TYPE_UID } from '../src/activities/modules.js';
import { ajax } from '../src/ajax.js';
import { submodule } from '../src/hook.js';
import { getStorageManager } from '../src/storageManager.js';
import { formatQS, logWarn } from '../src/utils.js';
import { parseUntrustedJSON } from '../src/utils/untrustedJson.js';
import { getUserSyncParams } from '../libraries/userSyncUtils/userSyncUtils.js';

import type { IdProviderSpec } from './userId/spec.ts';

const MODULE_NAME = 'exampleId' as const;
const GVLID = 1234; // your own ID on the IAB Global Vendor List
const ENDPOINT_URL = 'https://id.example.com/v1/id';
const OPT_OUT_KEY = '_exid_optout';

export type ExampleIdParams = {
  /**
   * Partner ID, assigned during onboarding.
   */
  partnerId: number;
};

declare module './userId/spec' {
  interface UserId {
    exampleId: string;
  }
  interface ProvidersToId {
    exampleId: 'exampleId';
  }
  interface ProviderParams {
    exampleId: ExampleIdParams;
  }
}

export const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: MODULE_NAME });

export const exampleIdSubmodule: IdProviderSpec<typeof MODULE_NAME> = {
  name: MODULE_NAME,
  gvlid: GVLID,
  disclosureURL: 'local://modules/exampleIdSystem.json',
  decode(value) {
    const id = typeof value === 'string' ? value : value?.id;
    return typeof id === 'string' && id.length > 0 ? { exampleId: id } : undefined;
  },
  getId(config, consentData) {
    if (typeof config.params?.partnerId !== 'number') {
      logWarn(`${MODULE_NAME}: params.partnerId must be a number`);
      return undefined;
    }
    if (storage.getDataFromLocalStorage(OPT_OUT_KEY)) {
      return undefined;
    }
    const consent = getUserSyncParams(consentData?.gdpr, consentData?.usp, consentData?.gpp);
    if (consent.gpp_sid == null) delete consent.gpp_sid;
    const query = formatQS({
      partner: String(config.params.partnerId),
      ...consent,
    });
    return {
      callback(setId) {
        ajax(`${ENDPOINT_URL}?${query}`, {
          success(response) {
            try {
              setId(parseUntrustedJSON(response)?.id);
            } catch (e) {
              setId(undefined);
            }
          },
          error() {
            setId(undefined);
          },
        }, undefined, { method: 'GET' });
      },
    };
  },
  eids: {
    exampleId: {
      source: 'example.com',
      atype: '1',
    },
  },
};

submodule('userId', exampleIdSubmodule);
```

The module reads one key of its own, so it discloses it in `metadata/disclosures/modules/exampleIdSystem.json`, in the
IAB device storage disclosure format with `"*"` as the domain. The ID itself is stored by the User ID module under the
publisher's storage config. A module whose GVL entry already discloses the key needs no local file and no
`disclosureURL`.

```json
{
  "disclosures": [
    {
      "identifier": "_exid_optout",
      "type": "web",
      "domains": ["*"],
      "purposes": [1]
    }
  ],
  "domains": [
    {
      "domain": "*",
      "use": "Example ID reads an opt-out flag from first-party storage."
    }
  ]
}
```

### Spec patterns

Specs live in `test/spec/modules/<module>_spec.js` and import the module by its source path. They make no network
requests: requests go to the fake server in `test/mocks/xhr.js`. Stubs go in a sandbox restored after each test.

```js
import { expect } from 'chai';
import { spec } from 'modules/exampleBidAdapter.ts';
import { deepClone } from 'src/utils.js';

const BID = {
  bidder: 'example',
  bidId: 'bid-1',
  adUnitCode: 'div-1',
  mediaTypes: { banner: { sizes: [[300, 250]] } },
  params: { placementId: 'p-1' },
};

describe('exampleBidAdapter', () => {
  let bid, bidderRequest;
  beforeEach(() => {
    bid = deepClone(BID);
    bidderRequest = { bidderCode: 'example', bids: [bid], ortb2: { site: { page: 'https://publisher.example/page' } } };
  });

  describe('isBidRequestValid', () => {
    it('accepts a placementId or a publisherId', () => {
      expect(spec.isBidRequestValid(bid)).to.be.true;
      bid.params = { publisherId: 'pub-1' };
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });
    it('rejects missing or empty IDs', () => {
      for (const params of [undefined, {}, { placementId: '' }, { placementId: 42 }]) {
        bid.params = params;
        expect(spec.isBidRequestValid(bid)).to.be.false;
      }
    });
  });

  describe('interpretResponse', () => {
    it('returns the bids, and none for an empty response', () => {
      const request = spec.buildRequests([bid], bidderRequest);
      const body = {
        seatbid: [{ bid: [{ impid: request.data.imp[0].id, price: 1.5, adm: '<div></div>', w: 300, h: 250, crid: 'c1', mtype: 1, adomain: ['advertiser.example'] }] }]
      };
      const [result] = spec.interpretResponse({ body }, request).bids;
      expect(result).to.include({ requestId: 'bid-1', cpm: 1.5, mediaType: 'banner', netRevenue: true, ttl: 300 });
      expect(result.meta.advertiserDomains).to.deep.equal(['advertiser.example']);
      expect(spec.interpretResponse({ body: undefined }, request)).to.deep.equal([]);
    });
  });

  describe('getUserSyncs', () => {
    it('passes consent to the sync URL', () => {
      const [sync] = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: false }, [], { gdprApplies: true, consentString: 'CONSENT' }, '1YNN', { gppString: 'GPP', applicableSections: [7] }, false);
      const params = new URL(sync.url).searchParams;
      expect(params.get('gdpr')).to.equal('1');
      expect(params.get('gdpr_consent')).to.equal('CONSENT');
      expect(params.get('us_privacy')).to.equal('1YNN');
      expect(params.get('gpp_sid')).to.equal('7');
    });
    it('omits missing consent fields and skips syncs for COPPA', () => {
      const options = { iframeEnabled: true, pixelEnabled: false };
      const [sync] = spec.getUserSyncs(options, [], undefined, undefined, { gppString: 'GPP' }, false);
      const params = new URL(sync.url).searchParams;
      expect(params.has('gdpr')).to.be.false;
      expect(params.has('gpp_sid')).to.be.false;
      expect(params.get('gpp')).to.equal('GPP');
      expect(spec.getUserSyncs(options, [], undefined, undefined, undefined, true)).to.deep.equal([]);
    });
  });
});
```

For a User ID module, stub storage in a sandbox and answer requests from the fake server:

```js
import { expect } from 'chai';
import { exampleIdSubmodule, storage } from 'modules/exampleIdSystem.ts';
import { server } from 'test/mocks/xhr.js';

describe('exampleIdSystem', () => {
  let sandbox;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
  });
  afterEach(() => {
    sandbox.restore();
  });

  it('fetches the ID with the consent signals', () => {
    const setId = sinon.spy();
    const { callback } = exampleIdSubmodule.getId({ name: 'exampleId', params: { partnerId: 7 } }, { gdpr: { gdprApplies: true, consentString: 'CONSENT' } });
    callback(setId);
    const request = server.requests[0];
    expect(new URL(request.url).searchParams.get('gdpr_consent')).to.equal('CONSENT');
    request.respond(200, { 'Content-Type': 'application/json' }, JSON.stringify({ id: 'abc' }));
    expect(setId.calledWith('abc')).to.be.true;
  });
});
```

More patterns reviewers ask for:

- Wrap tests of video, native or audio behaviour in `if (FEATURES.VIDEO)` (or `NATIVE`, `AUDIO`): CI also runs the
  suite with those features compiled out.
- Test the module, not core: don't re-run core's floors, currency or ranking logic in an adapter's spec.
- Make assertions exact; `oneOf` or a wide `within` range passes for almost any implementation.
- To get `imp.bidfloor` or `cur` from `ortbConverter` in a spec, import the `priceFloors` or `currency` module first.
- Don't hard-code the test page's address or assume a secure context; see `CONTRIBUTING.md`.

## Pre-PR checklist

1. `npx gulp lint --nolintfix --files <changed files>` reports nothing (drop `--nolintfix` to let it fix what it can).
2. `npx gulp test-only --file <your spec>` passes, then the full `npx gulp test-only` once.
3. Changed lines are at least 80% covered (see [Commands](#commands)).
4. A new or changed TypeScript interface type-checks: `npx gulp ts`, then `npx gulp ts-strict`.
5. New modules: the `.md` with maintainer address and working test params; a submodule listed in
   `modules/.submodules.json`; a disclosure for any storage; no generated `metadata/` files in the diff.
6. The PR title names the module (`Example Bid Adapter: …`), the description says what changed and why, gives test
   params for a new adapter, and links the prebid.github.io docs PR.
7. After opening the PR, answer each automated review finding and get CI green before asking for review.
