# User ID module

This folder is the User ID module itself: it registers ID submodules, stores and refreshes their IDs, and adds them to
bid requests as EIDs. The submodules are separate files, `modules/<name>IdSystem.js` or `.ts`; what reviewers check in
those is under [User ID modules](../AGENTS.md#user-id-modules) in `modules/AGENTS.md`.

## Files

- `index.ts`: `userSync.userIds` config and its validation (`getValidSubmoduleConfigs`), submodule registration
  (`attachIdSystem`, reached through `submodule('userId', spec)`), the `getId` / `extendId` / `decode` calls, the
  auction delay, `refreshUserIds`, `idPriority` and `primaryIds`, the GAM PPID, and data deletion requests
  (`onDataDeletionRequest`).
- `storage.ts`: reading, writing and deleting stored IDs and their bookkeeping keys (`COOKIE_SUFFIXES`,
  `HTML5_SUFFIXES`), the consent hash, `refreshInSeconds`, `storage.serverSet`, and the handle passed to submodules.
- `spec.ts`: the submodule interface (`IdProviderSpec`, `IdHandle`, `ProviderResponse`) and the config types.
- `eids.js`: builds the EIDs from the `eids` config each submodule declares.
- `userId.md`, `eids.md`: example configuration and EIDs for the submodules.

## What reviewers check

- **`spec.ts` is a public contract.** Submodules, including ones outside this repo, implement it. Keep changes to
  `IdProviderSpec`, `IdHandle` and `ProviderResponse` backward compatible in a minor release, and keep their doc
  comments in step with the behaviour.
- **Every path releases the auction.** An invocation finishes when `getId` / `extendId` returns without a callback, or
  when its callback first calls `setId`. An error, an opt-out, a refresh that supersedes the invocation, or storage
  access lost on a refresh must not leave the auction waiting out `auctionDelay`.
- **Superseded work changes nothing.** A refresh or a config update starts a new invocation; a late `setId` or storage
  write from the earlier one is ignored (`superseded` and `isCurrent` in `storage.ts`).
- **One submodule's failure stays its own.** Errors thrown by a submodule's `getId`, `decode` or callback are caught
  and logged with `logError`, and only that submodule is skipped. Invalid config is logged with `logWarn` and dropped
  or ignored, never thrown.
- **Two storage modes, kept apart.** By default the module stores the ID data a submodule reports. A submodule that
  calls `set`, `remove`, `touch` or `manage` on its handle manages storage itself, and the reported ID then only
  updates the in-memory ID. With `storage.serverSet`, an unchanged ID is not written back over a server-set cookie.
- **Storage access per submodule.** Each submodule's stored ID is read and written through its own storage manager
  (`MODULE_TYPE_UID` and its name), so activity controls and `enforceStorageType` apply to it. Storage access is
  checked again on every refresh, not only at the first init.
- **Consent and opt-out.** A changed consent hash calls `getId` rather than `extendId`. The `_pbjs_id_optout` cookie
  or local storage key (`PBJS_USER_ID_OPTOUT_NAME`) turns off every submodule. Each submodule is checked against the
  `enrichEids` activity.
- **New `userSync` options** are typed in the `UserSyncConfig` augmentation in `index.ts`, with a doc comment, and
  follow [Core, libraries and cross-module changes](../../AGENTS.md#core-libraries-and-cross-module-changes).

## Testing

```
npx gulp test-only --file test/spec/modules/userId_spec.js,test/spec/modules/eids_spec.js
```

Submodule specs exercise this code too: `git grep -l "modules/userId/index" test/spec` lists them. For changes to the
handle or to who writes storage, also run the specs of submodules that manage their own storage, such as
`test/spec/modules/sharedIdSystem_spec.js` and `test/spec/modules/lotamePanoramaIdSystem_spec.js`.

## Pitfalls

- **Control time through `mkDelay`, not real timers.** `init` and `startAuctionHook` take a `mkDelay` option for
  `syncDelay` and `auctionDelay`; `userId_spec.js` drives them with the `initModule` and `runBidsHook` helpers.
- **Stub activity checks through `dep.isAllowed`**, which `index.ts` exports for that purpose.
- **Cookies in WebKit** settle late within a test; see "Things that will cost you a wrong answer" in the root
  [`AGENTS.md`](../../AGENTS.md#things-that-will-cost-you-a-wrong-answer).
- **The publisher names the storage key**, so the submodule's storage manager doesn't advertise it to
  `storageControl` (`advertiseKeys: false`). Keys a submodule writes under names of its own still need disclosing.
