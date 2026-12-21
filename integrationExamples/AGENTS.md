# Integration examples

This folder holds standalone HTML pages that show Prebid.js on a page: hello-world setups, ad server integrations, and
examples for individual modules, grouped by setup (`gpt/`, `noadserver/`, `postbid/`, `videoModule/` and others).

## What reviewers check

- **Pages load the local build**, `../../build/dev/prebid.js` from a page one folder down, so they show the code in
  the repo, including a module the PR adds. A CDN build doesn't have unreleased modules.
- **Test values only.** Use the test params from the module's `.md` that return a bid, and placeholder publisher,
  account and site IDs. Never commit a real publisher's account ID, an API key or a token: the pages are public and get
  copied.
- **Current APIs.** Use `pbjs.getBestBids()` rather than `getHighestCpmBids()`, and the config the module documents
  today; an example is the first thing a publisher copies.
- **The module's `.md` links its example** with the URL it is served at, for example
  `http://localhost:9999/integrationExamples/gpt/<name>_example.html`.
- **One scenario per page**, named after the module it shows (`<module>_example.html` is the common form).

## Running them

```
npx gulp serve-fast
```

This builds `build/dev/prebid.js` with every module (narrow it with `--modules=a,b`), rebuilds on changes, and serves
the repo root at `http://localhost:9999` (add `--https` for HTTPS). Like every `gulp serve*` task it never exits; see
the root [`AGENTS.md`](../AGENTS.md#things-that-will-cost-you-a-wrong-answer).

## Pitfalls

- **Nothing in CI opens these pages.** The end-to-end tests use `test/pages/` (see `test/helpers/testing-utils.js`),
  so a broken example fails no check: open the page and look at the console with `?pbjs_debug=true`.
- **`gpt/x-domain/creative.html` is generated** by the release build; see
  [General guidance](../AGENTS.md#general-guidance).
- **`postbid/oas/postbid.js` and `postbid-config.js` are build inputs**: `gulp build-postbid` combines them into
  `build/postbid/`.
