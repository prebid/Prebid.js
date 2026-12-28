# Build and lint plugins

This folder holds the Babel plugins that transform every source file during precompilation, and in `eslint/` the
repo's custom ESLint rules. A change here changes the output, or the lint result, of every module at once.

## Babel plugins

`babelConfig.js` runs `pbjsGlobals.js`, `callerContext.js` and `gvlPurposes.js` on every source file it precompiles
(the folders in `SOURCE_FOLDERS` in `gulpHelpers.js`), and `polyfills.js` when the build is asked for a polyfill
report. `webpack.common.js` runs
`polyfillFetch.js` when it bundles.

- `pbjsGlobals.js` replaces each `FEATURES.<NAME>` with `true` or `false` from `features.json` and `--disable`, deletes
  `logMessage`, `logInfo`, `logWarn` and `logResult` calls (arguments included) when `LOG_NON_ERROR` is disabled, and
  `logError` calls when `LOG_ERROR` is, substitutes macros such as `$prebid.version$`, rewrites `.ts` imports to
  `.js`, drops `.d.ts` imports, and registers each module file in `installedModules`.
- `buildOptions.js` turns the build's options (global name, features, the chunk URL base) into what
  `pbjsGlobals.js` and `src/buildOptions.ts` read.
- `callerContext.js` ties the `ajax`, `ajaxBuilder`, `fetch`, `fetcherFactory`, `sendBeacon`, `noCredsAjax` and
  `noCredsFetch` a module imports from `src/ajax.js` to that module's components, read from
  `metadata/modules/<module>.json`, so activity controls decide its credentials and `Referer`.
- `gvlPurposes.js` adds the GVL purposes from the module's metadata to `GVL_PURPOSES` in `src/consentHandler.js`.
- `polyfills.js` writes the core-js polyfills the code would need to `build/dist/polyfills.json`, which CI compares
  between a PR and its base. `polyfillFetch.js` injects the `libraries/fetchPonyfill` ponyfill only for targets that
  lack the fetch family.
- `utils.js` holds what they share: `getModuleName` (only `modules/<name>.js` or `.ts` and `modules/<name>/index.js` or
  `index.ts` count as modules) and `getMetadata`.

## ESLint rules

`eslint/index.js` registers the rules under the `prebid/` prefix; `eslint.config.js` enables each for the files it
applies to.

| Rule | Enforces |
|---|---|
| `validate-imports` | import paths with extensions, only allowlisted npm packages per folder (`allowedImports`), no imports from another module or into or out of `creative/` |
| `declaration-filename` | consistent `.d.ts` file names |
| `augmentation-reachable` | `declare module` augmentations that every consumer's TypeScript program can see |
| `no-implicit-operand-conversion` | no negated operand in `<`, `<=`, `>`, `>=` |
| `no-redundant-validated-condition` | no condition on a value an earlier exiting guard already checked |
| `no-extra-function-args` | no more arguments than a locally declared function takes |
| `no-deep-access-import` (warn) | optional chaining instead of `deepAccess` for fixed paths |
| `no-window-top` | no reaching other frames through `window.top`, `parent` or `frameElement` |
| `referer-info-params` | `getRefererInfo` called with activity params; `getUnredactedRefererInfo` kept in core |
| `no-direct-page-detail-read` | page title, meta tags, `<base>` and canonical link read through `src/activities/pageDetail.ts` in modules and libraries |
| `no-synchronous-layout-read` | no uncached synchronous layout reads in bid, RTD and analytics adapters |

`eslint/approvedLoadExternalScriptPaths.js` lists the files allowed to call `loadExternalScript`; adding one needs
maintainers' approval (see [Every module PR](../modules/AGENTS.md#every-module-pr)).

### Adding or tightening a rule

1. Write it in `eslint/<ruleName>.js` with `meta.docs.description` and a message that says what to use instead, and
   register it in `eslint/index.js`.
2. Add `test/build-logic/<ruleName>_spec.mjs` with ESLint's `RuleTester`, covering valid and invalid code.
3. Enable it in `eslint.config.js` for only the files it is meant for, and run `npx gulp lint --nolintfix` over the
   repo.
4. Land it as `error` only when master passes it: fix the violations in the same PR, or exempt what remains with the
   config's `ignores` or inline disables that say why. Otherwise land it as `warn`. The "Check for linter warnings /
   exceptions" workflow comments on new warnings in the files a PR changes, so warnings stop growing without
   failing anyone's PR, and the rule can become `error` once the last one is fixed.

## Testing

```
npx mocha test/build-logic/callerContext_spec.mjs
npx gulp test-build-logic
```

Each rule and plugin has a spec in `test/build-logic/` named after it (`noWindowTop_spec.mjs`, `babelConfig_spec.mjs`
and so on); `test-build-logic` runs them all. A change to a Babel plugin also needs a full `npx gulp test-only`, since
it reaches every module.

## Pitfalls

- **The precompile cache doesn't notice plugin changes.** After editing a Babel plugin, run `npx gulp clean-cache`
  before trusting a build or a test run; otherwise files you didn't touch keep their old output (see
  `gulp.precompilation.js`).
- **Keep new Babel plugins directly in `plugins/`.** CI keys its precompile cache on `plugins/*.js`
  (`.github/actions/precompile-cache`), and the build hashes the same files (`getBuildScripts` in `gulpHelpers.js`).
- **ESLint's cache keys on file contents and config, not on rule code.** After changing a rule, delete `.eslintcache`
  before linting, or unchanged files keep their old results.
- **Removed macros throw.** `pbjsGlobals.js` maps them to `false` so a build that still uses one fails; their
  replacements are in `src/buildOptions.ts`.
