## Summary

We take PR review seriously. Please read https://medium.com/@mrjoelkemp/giving-better-code-reviews-16109e0fdd36#.xa8lc4i23 to understand how a PR review should be conducted. Be rational and strict in your review, make sure you understand exactly what the submitter's intent is. Anyone in the community can review a PR, but a Prebid Org member is also required. A Prebid Org member should take ownership of a PR and do the initial review.

If the PR is for a standard bid adapter or a standard analytics adapter, just the one review from a core member is sufficient. The reviewer will check against [required conventions](http://prebid.org/dev-docs/bidder-adaptor.html#required-adapter-conventions) and may merge the PR after approving and confirming that the documentation PR against prebid.org is open and linked to the issue.

For modules and core platform updates, the initial reviewer should request an additional team member to review as a sanity check. Merge should only happen when the PR has 2 `LGTM` from the core team and a documentation PR if required.

### Running Tests and Verifying Integrations

General gulp commands include separate commands for serving the codebase on a built in webserver, creating code coverage reports and allowing serving integration examples. The `review-start` gulp command combines those into one command.

- Run `gulp review-start`, adding the host parameter `gulp review-start --host=0.0.0.0` will bind to all IPs on the machine
    - A page will open which provides a hub for common reviewer tools.
    - If you need to manually access the tools:
        - Navigate to build/coverage/lcov-report/index.html to view coverage
        - Navigate to integrationExamples/gpt/hello_world.html for basic integration testing
        - The hello_world.html and other examples can be edited and used as needed to verify functionality

### General PR review Process

- New modules and changes to module parameters must provide exported TypeScript types for their public interface. Define the types in TypeScript, or import them into JavaScript from an adjacent `.d.ts` file. Examples include bid parameters and configuration for analytics, userId, and real time data modules.
- All required global and bidder-adapter rules defined in the [Module Rules](https://docs.prebid.org/dev-docs/module-rules.html) must be followed. Please review these rules often - we depend on reviewers to enforce them.
- The points reviewers raise most often on module PRs, per module type, are listed under "What reviewers check" in [modules/AGENTS.md](modules/AGENTS.md#what-reviewers-check), with worked examples in [modules/AGENTS-examples.md](modules/AGENTS-examples.md). When a review expectation changes, update that section too.
- Changes to `libraries/`, the User ID module itself (`modules/userId/`), the Prebid Server adapter (`modules/prebidServerBidAdapter/`) and `integrationExamples/` have their own checklists in the `AGENTS.md` in each folder: [libraries](libraries/AGENTS.md#what-reviewers-check), [User ID module](modules/userId/AGENTS.md#what-reviewers-check), [Prebid Server adapter](modules/prebidServerBidAdapter/AGENTS.md#what-reviewers-check), [integration examples](integrationExamples/AGENTS.md#what-reviewers-check).
- Checkout the branch (these instructions are available on the GitHub PR page as well).
- Verify PR is a single change type. Example, refactor OR bugfix. If more than 1 type, ask submitter to break out requests.
- Verify code under review has at least 80% unit test coverage. If legacy code doesn't have enough unit test coverage, require that additional unit tests to be included in the PR.
- Hold breaking changes for a major release unless a reviewer independently verifies that the module has no users, or a defunct bidder's adapter is being replaced with a no-op stub. A module maintainer's assertion that there are no users is not sufficient.
- Verify tests are green in GitHub Actions and run the relevant spec and full `npx gulp test-only` locally. See the [commands](AGENTS.md#commands) for coverage and type checks.
- Verify lint passes with `npx gulp lint --nolintfix --files <changed files>`.
- Make sure the code is not setting cookies or localstorage directly -- it must use the `StorageManager`.
- Review for obvious errors or bad coding practice / use best judgement here.
- Don't allow needless code duplication with other js files; require both files import common code. Do not allow commits designed to fool the code duplication checker.
- Module filenames should match module codes. Exceptions in https://github.com/prebid/Prebid.js/blob/master/metadata/overrides.mjs should almost never be needed.
- If the change is a new feature / change to core prebid.js - review the change with a Tech Lead on the project and make sure they agree with the nature of change.
- If the change results in needing updates to docs (such as public API change, module interface etc), add a label for "needs docs" and inform the submitter they must submit a docs PR to update the appropriate area of Prebid.org **before the PR can merge**. Help them with finding where the docs are located on prebid.org if needed. 
- If all above is good, add a `LGTM` comment.
- If the PR is for a standard bid adapter or a standard analytics adapter, 1 `LGTM` from a core member is sufficient and the PR may be merged.
- If the PR is for modules or core platform updates, request 1 additional core member review and merge only after there are 2 `LGTM` from the core team.
- The [draft release](https://github.com/prebid/Prebid.js/releases) notes are managed by [release drafter](https://github.com/release-drafter/release-drafter). To get the PR added to the release notes do the steps below. A GitHub action will use that information to build the release notes.
    - Adjust the PR Title to be appropriate for release notes
    - Add a label for `feature`, `maintenance`, `fix`, `bugfix` or `bug` to categorize the PR
    - Maintainers decide whether a SemVer label is needed; agents must not apply `major`, `minor` or `patch`. A `patch` label overrides the release drafter's `minor` default.

### Reviewing a New or Updated Bid Adapter

Documentation: https://docs.prebid.org/dev-docs/bidder-adaptor.html

Checklist: [every module PR](modules/AGENTS.md#every-module-pr), [new bidder adapters](modules/AGENTS.md#new-bidder-adapters) and [changes to existing bidder adapters](modules/AGENTS.md#changes-to-existing-bidder-adapters) in `modules/AGENTS.md`.

Follow steps above for general review process. In addition, please verify the following:
- Verify the biddercode and aliases are valid:
    - Lower case alphanumeric with the only special character allowed is underscore.
    - The bidder code should be unique for the first 6 characters
    - Reserved words that cannot be used as bidder names: all, context, data, general, prebid, and skadn
- Verify that bidder has submitted valid bid params and that bids are being received.
- Verify filenames are correct, eg bidderCode must match {{biddermodule}}BidAdapter
- Verify that bidder is not manipulating the prebid.js auction in any way or doing things that go against the principles of the project. If unsure check with the Tech Lead.
- Verify the adapter doesn't trade the publisher's page performance, data or settings for the bidder's benefit (see "Review guidelines" in [AGENTS.md](AGENTS.md)). In particular, timeout, win, error and other telemetry must stay off the critical path (`politeTriggerPixel` or `runBackgroundTask`, never one immediate request per bid), and changes that make such beacons more urgent should be turned down, however they're justified.
- Verify that code re-use is being done properly and that changes introduced by a bidder don't impact other bidders.
- If the adapter being submitted is an alias type, check with the bidder contact that is being aliased to make sure it's allowed.
- Look for redundant validations, core already validates the types of mediaTypes.video for example.
- All bidder parameter conventions must be followed:
    - Video params must be read from AdUnit.mediaTypes.video when available; however bidder config can override the ad unit. 
    - First party data must be read from the bid request object: bidrequest.ortb2
    - Adapters should not import the global `config` (`src/config.js`). Bidder-specific settings belong in bid params or bidder settings (`bidderSettings.get(bidderCode, key)`), and publisher data in the bidder config merged into the request (`bidderRequest.ortb2`). Data the request carries comes from the request: `bidderRequest.timeout`, `getCurrencyFromBidderRequest(bidderRequest)`, `bidderRequest.refererInfo`, and the `syncOptions` passed to `getUserSyncs`; debug mode comes from `debugTurnedOn()`. Push back on new bidder-named `setConfig` keys (e.g. `pbjs.setConfig({ mybidder: { endpoint } })`), and never accept an adapter that writes global config. See "Review guidelines" in [modules/AGENTS.md](modules/AGENTS.md#review-guidelines).
    - Adapters that accept a floor parameter must also support the [floors module](https://docs.prebid.org/dev-docs/modules/floors.html) -- look for a call to the `getFloor()` function.
    - Adapters must not accept a separate schain parameter. Read `bidderRequest.ortb2.source.ext.schain` or `bidRequest.ortb2.source.ext.schain`; core normalizes publisher input from `source.schain` to this location before the auction.
    - An adapter that takes a page URL in a bidder-specific parameter must also read `bidderRequest.refererInfo.page` (falling back to `topmostLocation` when `page` is null), and `refererInfo.ref` for the referrer.
    - The page URL, referrer and domain sent to the bidder (in requests, user syncs or pixels) must come from `bidderRequest.refererInfo` (`page`, `ref`, `domain`, `topmostLocation`, and `frameLocation` only where the adapter needs the frame's own URL) or `ortb2.site`, never from `window.location`, `document.referrer`, `getWindowLocation()` or the global `getRefererInfo()`. The `pageUrl` setting and the `transmitPageDetail` activity only apply to the request's copies. See "Review guidelines" in [modules/AGENTS.md](modules/AGENTS.md#review-guidelines).
    - Page position must come from bidrequest.mediaTypes.banner.pos or bidrequest.mediaTypes.video.pos
    - Eids object is to be preferred to Userids object in the bid request, as the userid object may be removed in a future version
    - Adapters must not read `document.title` directly; use `getDocumentTitle(params, win)` from `src/activities/pageDetail.ts`. Flag an adapter that starts sending a page title it did not send before.
    - Adapters must not read `<meta>` tags (description, keywords, `og:*`) from the global `document` for data they send; read them from `getPageDocument(params, win)` in `src/activities/pageDetail.ts` (null when denied), with its helpers `getTitle` and `getMeta`. Flag an adapter that starts sending page metadata it did not send before.
    - Global OpenRTB fields should come from bidrequest.ortb2
        - bcat, badv
    - Impression-specific OpenRTB fields should come from bidrequest.ortb2imp
        - instl
        - battr (from media objects, e.g. bidrequest.ortb2imp.banner.battr or bidrequest.ortb2imp.video.battr)
- Below are some examples of bidder specific updates that should require docs update (in their dev-docs/bidders/BIDDER.md file):
    - If they support the TCF consentManagementTcf module and TCF2, add `tcf2_supported: true`
    - If they support the US Privacy consentManagementUsp module, add `usp_supported: true`
    - If they support the GPP consentManagementGpp module, add `gpp_supported: true`
    - If they support one or more userId modules, add `userId: (list of supported vendors) or (all)`
    - If they support video and/or native mediaTypes add `media_types: video, native`. Note that display is added by default. If you don't support display, add "no-display" as the first entry, e.g. `media_types: no-display, native`
    - If they support COPPA, add `coppa_supported: true`
    - If they support SChain, add `schain_supported: true`
    - If their bidder doesn't work well with safeframed creatives, add `safeframes_ok: false`. This will alert publishers to not use safeframed creatives when creating the ad server entries for their bidder.
    - If they're setting a deal ID in some scenarios, add `bidder_supports_deals: true`
    - If they have an IAB Global Vendor List ID, add `gvl_id: ID`. There's no default.


### Reviewing a New or Updated Analytics Adapter

Documentation: https://docs.prebid.org/dev-docs/integrate-with-the-prebid-analytics-api.html

Checklist: [every module PR](modules/AGENTS.md#every-module-pr) and [analytics adapters](modules/AGENTS.md#analytics-adapters) in `modules/AGENTS.md`.

The base adapter provides `disableAnalytics`. Check that an adapter's own listeners, timers, and queued data are cleaned up on disable, including when it overrides `enableAnalytics`, and that any override of `disableAnalytics` calls the base implementation.

Make sure events are sent off the critical path (batched, `sendBeacon`, or `politeTriggerPixel`/`runBackgroundTask`), not as an immediate request per bid or auction event, and that the adapter collects only what its reporting needs.

No additional steps above the general review process and making sure it conforms to the [Module Rules](https://docs.prebid.org/dev-docs/module-rules.html).

Make sure there's a docs pull request

### Reviewing a New or Updated User ID Sub-Module

Documentation: https://docs.prebid.org/dev-docs/modules/userId.html#id-providers

Checklist: [every module PR](modules/AGENTS.md#every-module-pr) and [User ID modules](modules/AGENTS.md#user-id-modules) in `modules/AGENTS.md`.

Follow steps above for general review process. In addition:
- Try running the new user ID module with a basic config and confirm it hits the endpoint and stores the results.
- the filename should be camel case ending with `IdSystem` (e.g. `myCompanyIdSystem.js`)
- the `const MODULE_NAME` value should be camel case ending with `Id` (e.g. `myCompanyId` )
- the response of the `decode` method should be an object with the key being ideally camel case similar to the module name and ending in `id` or `Id`, but in some cases this value is a shortened name and sometimes with the `id` part being all lowercase, provided there are no other uppercase letters. if there's no id or it's an invalid object, the response should be `undefined`. example "valid" values (although this is more style than a requirement)
   - `mcid`
   - `mcId`
   - `myCompanyId`
- Make sure the submodule is listed under `userId` in `modules/.submodules.json` and declares its `eids` on the submodule, keyed by the key returned by `decode`. The EID `source` should be the provider's actual domain.
- tests can go either within the userId_spec.js file or in their own _spec file if they wish
- GVLID is recommended in the *IdSystem file if they operate in EU
- Make sure example configurations align with the code. Prefer the User ID module's publisher-configured storage; if a submodule must manage its own ID storage, use the `handle` passed to `getId` or `extendId`.
- the 3 available methods (getId, extendId, decode) should be used as they were intended
  - decode (required method) should not be making requests to retrieve a new ID, it should just be decoding a response
  - extendId (optional method) should not be making requests to retrieve a new ID, it should just be adding additional data to the id object
  - getId (required method) should be the only method that gets a new ID (from ajax calls or a cookie/local storage). this ensures that decode and extend do not unnecessarily delay the auction in places where it is not expected.
- make sure all supported config params align in the submodule js file and the docs / examples
- make sure there's a docs pull request

### Reviewing a New or Updated Real-Time-Data Sub-Module

Documentation: https://docs.prebid.org/dev-docs/add-rtd-submodule.html

Checklist: [every module PR](modules/AGENTS.md#every-module-pr) and [RTD modules](modules/AGENTS.md#rtd-modules) in `modules/AGENTS.md`.

Follow steps above for general review process. In addition:

- The RTD Provider must include a `providerRtdProvider.md` file. This file must have example parameters and document a sense of what to expect: what should change in the bidrequest, or what targeting data should be added?
- Try running the new sub-module and confirm the provided test parameters.
- Confirm that the module
  - is not loading external code. If it is, escalate to the #prebid-js Slack channel. 
  - is reading `config` from the function signature rather than calling `getConfig`.
  - Is practicing reasonable data minimization, eg not sending all eids over the wire without publisher whitelisting
  - adds data as first-party data in the appropriate OpenRTB `user`, `site`, or impression fields, namespaced so it doesn't overwrite publisher or other provider data.
  - is making HTTPS requests as early as possible, but not more often than needed.
  - doesn't force bid adapters to load additional code.
- Consider whether the kind of data the module is obtaining could have privacy implications. If so, make sure they're utilizing the `consent` data passed to them.
- Make sure there's a docs pull request

### Storage use

- Make sure every storage key the module reads or writes is disclosed by the vendor's GVL device storage disclosure or an appropriate local disclosure. A local disclosure must cover every key when selected, and should not be empty. Describe storage use in the module's `.md` file. When installed, `storageControl` blocks undisclosed keys under its default strict enforcement.
- Make sure the gvlid is published on https://vendor-list.consensu.org/v3/vendor-list.json if it is declared and that the company name roughly matches.

### Reviewing changes to the `debugging` module

The debugging module cannot import from core in the same way that other modules can. See this [warning](https://github.com/prebid/Prebid.js/blob/master/modules/debugging/WARNING.md) for more details.

## Ticket Coordinator

Each week, Prebid Org assigns one person to keep an eye on incoming issues and PRs. Every Monday morning a reminder is sent to the prebid-js slack channel with a link to the spreadsheet. If you're on rotation, please check that list each Monday to see if you're on-duty.

When on-duty:
- Review issues and PRs at least once per weekday for new items. Encourage a 48 "SLA" on PRs/issues assigned. Aim for touchpoint once every 48 hours. 
- For PRs: assign PRs to individuals on the **PR review list**. Try to be equitable -- not all PRs are created equally. Use the "Assigned" field and add the "Needs Review" label.
- For Issues: try to address questions and troubleshooting requests on your own, assigning them to others as needed. Please add labels as appropriate (I.E. bug, question, backlog etc).
- Issues that are questions or troubleshooting requests may be closed if the originator doesn't respond within a week to requests for confirmation or details.
- Issues that are bug reports should be left open and assigned to someone in PR rotation to confirm or deny the bug status.
- It's polite to check with others before assigning them extra-large tasks.
- If possible, check in on older PRs and Issues and see if they can be unstuck.
- Perform the weekly Prebid.js release per instructions at https://github.com/prebid/Prebid.js/blob/master/RELEASE_SCHEDULE.md . This generally takes place on Tues or Weds.
