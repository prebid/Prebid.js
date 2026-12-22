# GitHub configuration

This folder holds the repo's CI and automation: workflows, composite actions and the scripts they run, CodeQL
queries, Dependabot and release-drafter settings, and the issue and PR templates.

## How CI is organised

- **`test.yml`** is the main gate, on pull requests and pushes to master. It checks out and installs once, then runs
  `npx eslint`, the unit tests in Chromium (`vitest-chromium.yml`: two shards per feature variant), and, once those
  pass, coverage and the other browsers (`vitest-browsers.yml`, on BrowserStack). `browser-tests.yml` runs the
  build-logic specs, type-checks the packed npm package, and runs the e2e tests; the ES5 bundle is built and checked
  with `es-check`. Coverage is compared with the base branch.
- **Checks that comment on PRs:** `linter.yml` (new lint warnings in changed files), `jscpd.yml` (duplicated code),
  `adapter-naming.yml` (module names and codes) and `build-metadata.yml` (metadata, polyfills).
- **Other checks:** `npm-consumer-smoke.yml` (installs the packed package into `consumer-smoke/`), `codeql-analysis.yml`
  (CodeQL with the queries in `codeql/queries/`, over `src`, `modules` and `libraries`), and
  `prebid-code-scanner.yml`.
- **Automation:** `PR-assignment.yml` (assigns reviewers, labels core PRs `core` and new bid adapters `feature`),
  `code-path-changes.yml` (emails module maintainers about changes to their files), `release-drafter.yml`,
  `issue_tracker.yml`, and the opt-in local-model reviewers `bounded-qwen-review.yml` and `open-code-review.yml`,
  which run only for same-repo branches whose names opt in.
- **Shared steps** are composite actions in `actions/` (`npm-ci`, `save` / `load`, `precompile-cache`,
  `trusted-pr`, `unzip-artifact`, `polyfills`) and Node scripts in `workflows/scripts/`.

## What reviewers check

- **No PR code with privileges.** Nothing here uses `pull_request_target`. A workflow triggered by `pull_request` runs
  the PR's code with read-only permissions and no secrets for fork PRs. Work that needs write access or secrets runs
  in a separate `workflow_run` workflow that checks out `master`, never the PR, and reads only artifacts the PR's run
  uploaded, as untrusted data: `comment.yml` posts the `comment.json` the checks above leave; `pr-info.yml` uploads a
  PR number that `actions/trusted-pr` verifies against the triggering commit before `code-path-changes.yml`,
  `prebid-code-scanner.yml` and others use it.
- **Least permissions.** Workflows set `permissions:` at the top, read-only (`contents: read`) or `{}`, and a job
  that needs more asks for it itself, for example `security-events: write`. Give every new workflow that block, and
  don't widen it at the workflow level.
- **Secrets are optional on PRs.** Fork PRs get no secrets, so a job that needs one checks first and skips without
  it, as the BrowserStack jobs do (`browserstack-check` in `vitest-browsers.yml`, `setup-es5` in `test.yml`). Never
  print a secret or pass it to PR code.
- **Pin actions.** GitHub's own actions (`actions/*`, `github/codeql-action`) are used at a major version tag. Pin
  any other new action to a full commit SHA with its version in a comment, as with
  `browserstack/github-actions/setup-local@<sha> # v1.1.0`. Dependabot updates both monthly.
- **Untrusted input in scripts.** Pass PR titles, branch names and file names to scripts through `env:`, not by
  `${{ }}` inside `run:` (a few older steps still interpolate `github.head_ref`; don't copy them), and escape them in
  anything rendered as HTML or Markdown, as `send-notification-on-change.js` does.
- **Labels.** Release-drafter turns category labels (`feature`, `fix`, `bugfix`, `bug`, `core`) into release notes
  and versions the next release from `major`, `minor` and `patch`; agents never add SemVer labels (see
  [PR message guidelines](../AGENTS.md#pr-message-guidelines)).

## Dependabot

`dependabot.yml` updates GitHub Actions monthly; npm updates go quarterly to the `dependabotTarget` branch for an
allowlist of packages (IAB types, `@types/*`, ESLint, Babel, webpack), with no major versions. Security updates are
grouped, and they are the only npm PRs it opens against master.

## Templates

`ISSUE_TEMPLATE.md` and `PULL_REQUEST_TEMPLATE.md` are what contributors fill in; the root
[`AGENTS.md`](../AGENTS.md#issue-template) says when agents use the issue template.

## Testing

Workflows only run on GitHub, so test a change on a branch: push it and read the run, or for `workflow_run`
workflows, which use the version on `master`, merge first and watch the next PR. The scripts in
`workflows/scripts/` have specs in `test/build-logic/` (`moduleNotifications_spec.mjs`, `bidAdapterFiles_spec.mjs`,
`browsers_spec.mjs`):

```
npx mocha test/build-logic/moduleNotifications_spec.mjs
```

## Pitfalls

- **`workflow_run` workflows run from `master`.** A PR that changes one isn't exercised by its own checks.
- **`comment.yml` lists the workflows it comments for by name.** Renaming a check, or adding one that leaves a
  `comment.json`, means updating that list.
- **The precompile cache key** in `actions/precompile-cache` lists the build-system files; add any new one there.
- **`codeql/queries/autogen_fp*.qll` is generated** by `gulp update-codeql` during the release; edit
  `fingerprintApis.mjs` instead.
