# Metadata

This folder holds what the build knows about each module's components: bidder codes and aliases, GVL IDs, storage
disclosures and GVL purposes. The build bundles each module's metadata with it, for activity controls and
`storageControl` at runtime, ties requests to modules with it (`plugins/callerContext.js`), and summarizes storage use
in a `*_disclosures.json` next to each bundle.

## Generated and hand-written files

| Path | Written by |
|---|---|
| `modules.json` | `gulp extract-metadata`: loads the full bundle in headless Chrome (`extractMetadata.mjs`, `extractMetadata.html`) and records every registered component (`modules/_moduleMetadata.js`) |
| `modules/<module>.json` | `gulp compile-metadata` (`compileMetadata.mjs`): one file per module, with its components, their disclosures and the GVL purposes of their vendors |
| `core.json` | by hand: the core components that use storage, as passed to `getStorageManager`, with their disclosures |
| `disclosures/modules/*.json`, `disclosures/prebid/*.json` | by hand: local storage disclosures |
| `overrides.mjs` | by hand: module file name to component code, where the two differ |

`gulp update-metadata` runs `build`, `extract-metadata` and `compile-metadata`; the release runs it and commits the
generated files, which say "do not edit" in their first lines. Never edit them by hand, and don't commit them in a
PR: change a hand-written file or the module instead.

How the scripts fit together:

- `compileMetadata.mjs` matches each module file to its components by name (`BidAdapter` → `bidder`, `IdSystem` →
  `userId`, `RtdProvider` → `rtd`, `AnalyticsAdapter` → `analytics`, or `overrides.mjs`), and fails, listing them, when
  a module matches no component or several, or a component matches no module. It validates every GVL ID against the
  GVL and deletes `modules/<module>.json` files of modules that no longer exist.
- `storageDisclosure.mjs` finds each component's disclosure: its `disclosureURL`, or the
  `deviceStorageDisclosureUrl` of its GVL vendor(s) (`gvl.mjs`). It reads `local://` URLs from `disclosures/`, and
  writes them as public jsDelivr URLs in the generated files. With `--no-fetch`, or when a fetch fails, it reuses a
  disclosure fetched up to 14 days before.
- `validateNaming.mjs` (`gulp validate-names`) reports bidder codes that aren't lower case letters, digits and
  underscores, and components whose codes collide (bidders in their first six characters).

In CI, `.github/workflows/adapter-naming.yml` runs `update-metadata --no-fetch` on pull requests to report naming and
mapping problems, and `.github/workflows/build-metadata.yml` runs it on master so that a deleted GVL ID fails master
before release day.

## Local disclosures

When a module's GVL vendor disclosure doesn't cover every key it uses (the rule is under
[Every module PR](../modules/AGENTS.md#every-module-pr) in `modules/AGENTS.md`), add
`disclosures/modules/<module>.json` and set `disclosureURL: 'local://modules/<module>.json'` on the component. The
format is the IAB device storage disclosure; the
[User ID worked example](../modules/AGENTS-examples.md#a-user-id-submodule) has one.

- **List every key** the module reads or writes, by its exact `identifier`, with `type` `cookie` or `web` (local and
  session storage) and its `purposes`; for cookies also `maxAgeSeconds` and `cookieRefresh`.
- **Use `"*"` as the domain** (`"domains": ["*"]`) for first-party storage. Only entries with `"*"` as a domain, a
  `cookie` or `web` type, and an identifier that isn't only `*` reach the generated metadata; the rest are dropped.
- **Never add an empty disclosure**, or one for storage the module doesn't use.

## When a module is removed

- **Local disclosure files can be shared** between modules, and their names don't always follow the module's. Find
  every reference to the removed module's file before touching it:

  ```
  git grep -n "local://modules/<file>.json" -- modules libraries src metadata/core.json
  ```

  Delete the file only when nothing else references it. Otherwise keep it, and remove only the entries for keys that
  the removed module alone used.
- **`overrides.mjs`**: each entry is keyed by one module's file name; remove the removed module's own entry, if it has
  one, and no other. `compile-metadata` warns about entries for modules it can't find.
- **Leave `modules.json` and `modules/<module>.json` to the release**, whose `update-metadata` drops them.

## Testing

```
npx mocha test/build-logic/compileMetadata_spec.mjs test/build-logic/disclosure_spec.mjs test/build-logic/gvl_spec.mjs
```

`npx gulp test-build-logic` runs every build-logic spec. To see what a change produces, run
`npx gulp update-metadata --no-fetch` locally (it needs Chrome; set `CHROME_BIN`), check the diff, then discard the
generated files.

## Pitfalls

- **A new module has no `modules/<module>.json` until a release generates it.** Until then the build can't tie its
  plain `ajax` calls to it and warns that its metadata may need updating; that is expected in a module's first PR.
- **`overrides.mjs` is for modules whose file name and code can't match.** A new module names its file after its code
  instead of adding an entry.
- **A GVL ID that is missing from the GVL, or deleted from it, fails metadata compilation** on master and at release,
  so check a new `gvlid` on the GVL before opening the PR.
