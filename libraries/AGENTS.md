# Shared libraries

This folder holds code that several modules share: the build packages each directory under it as a chunk of its own,
so the code ships once however many of the modules in a bundle import it.

When to move code here is a rule for module authors, under [Every module PR](../modules/AGENTS.md#every-module-pr) in
`modules/AGENTS.md`. This file covers writing and changing the libraries themselves.

## What reviewers check

- **Shared libraries take the calling module's type and name, so activity controls apply per module.** A library acts
  on behalf of the module that called it, so it takes that module's type and name as arguments and uses them for
  everything activity controls check: the qualified network helpers (`qualifiedAjaxBuilder(moduleType, moduleName)`,
  `qualifiedFetcherFactory`, `qualifiedSendBeacon` from `src/ajax.ts`; `qualifiedTriggerPixel`,
  `qualifiedPoliteTriggerPixel` from `src/pixels.ts`), storage managers, and `activityParams` (for a bid adapter,
  `activityParams(MODULE_TYPE_BIDDER, bidRequest.bidder)`).
- **No copies.** The `check-duplication` job (jscpd over `.js` files) fails a PR whose changed files repeat 100 or more
  tokens of other code. Answer it by moving the shared code here and importing it from both places; renaming variables
  or reordering code to hide the match is not acceptable (`PR_REVIEW.md`).
- **A library serving bid adapters follows the bid adapter rules**, although lint only applies some of them to
  `*BidAdapter` files: no `src/events.js` or `src/adloader.js` imports, no synchronous layout reads, and the request
  rules in [Review guidelines](../modules/AGENTS.md#review-guidelines) (no global `config`, page data from the request).
- **A change reaches every module that imports the library**, so it is reviewed like a sweep across them (see
  [Core, libraries and cross-module changes](../AGENTS.md#core-libraries-and-cross-module-changes)). A library that a
  core module imports counts as core for review (`.github/workflows/scripts/coreFiles.js`).
- **Typed exports.** Write new libraries in TypeScript, or in JavaScript with an adjacent `.d.ts` that the code
  imports, as for modules.

## Testing

Specs are under `test/spec/libraries/` (`<name>_spec.js` or a `<name>/` directory), except `ortbConverter` and
`pbsExtensions`, under `test/spec/ortbConverter/`. Run the library's specs and those of the modules that import it:

```
git grep -l "libraries/<name>/" -- modules src libraries
npx gulp test-only --file test/spec/libraries/<name>_spec.js,test/spec/modules/<module>_spec.js
```

## Pitfalls

- **Put a new library in a directory**, `libraries/<name>/`. Only directories are packaged as library chunks; a file
  directly under `libraries/` is copied into each module that imports it.
- **Unqualified `ajax`, `fetch` and `sendBeacon` don't know the caller here.** The build ties those to the module that
  imports them (`plugins/callerContext.js`), which only works for files in `modules/`. Called from a library, the
  request goes out without credentials or a `Referer` header, and the build warns. Use the qualified variants.
- **Imports are restricted.** A library may not import from `modules/`, and the only npm package it may import at runtime is
  `whatwg-fetch` (`allowedImports` in `eslint.config.js`).
- **Module-level state is shared** by every module that imports the library, because the chunk is loaded once. Key
  caches, counters and queues by the calling module.
