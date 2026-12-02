# npm release checklist for maintainers

Developers installing the runtime can start with [installation](installation.md). Use this checklist when preparing a public npm release. The [root manifest](../package.json) pins the firmware and protocol tooling. The [host manifest](../apps/device-runtime-host/package.json) and [lockfile](../yarn.lock) identify the Framework dependencies used for the build.

## Qualify the dependency graph

1. When updating Framework dependencies, review the host dependencies, both
   runtimes' development and peer dependencies, and the root tooling. Keep
   compatible peer ranges and regenerate the lockfile with Yarn 4.12.0.
2. In a fresh checkout with no registry credentials, no `node_modules` and an empty
   cache, run `yarn install --immutable`, `yarn test`, `yarn pack:check` and
   `yarn firmware:check`. Inspect packed peer/host dependency ranges and MIT
   license files. Require complete hosted CI, including MQTT, firmware compile
   and both Debian suites. A failure, skipped job, or partial suite is not a pass.
3. For release readiness, separately qualify supported hardware and install/run
   the packed CLI in a clean consumer project. Production availability, native
   package qualification and hardware behavior are not proven by unit tests.

## Configure the publication boundary

- Use the official repository `gaia-framework/gaia-device-runtimes`.
  Public npm packages can be released while the GitHub repository is private.
  Protect `main` and release tags, require review/CI for release changes, and
  protect the `npm` GitHub environment (main only, maintainer approval).
  Fork PRs use `pull_request`, read-only repository access, no registry secret
  and no shared private dependency cache. CI scans the full checked-out source
  with pinned, redacted Gitleaks on every run, including the initial push.
  A separate PR check compares actual added lines to the merge base.
  Do not use `pull_request_target` to
  run contributed code or enable sending secrets/write tokens to fork PRs.
- Install the locked dependencies from public npm without a registry token.
  Keep publication credentials separate from contributor and fork CI.
- Register each npm package's [trusted publisher](https://docs.npmjs.com/trusted-publishers/)
  for GitHub Actions, owner `gaia-framework`, repo `gaia-device-runtimes`,
  **calling** workflow `release-plan.yml`, environment `npm`. Use GitHub-hosted
  runners and a supported npm CLI (11.5.1+). Verify repository metadata and
  ownership of all three npm names. Before approving the initial plan, verify
  from authoritative package publication records that each planned
  `name@1.0.0` has **never** been published, or is the exact existing release
  being verified on retry. An anonymous 404 after unpublishing does not make
  a previously used name/version reusable. If history is unclear, stop;
  if the version was used and removed, review a plan with a new unused version.
  If npm cannot establish trust for a new
  package yet, stop and obtain a separately authorized bootstrap decision;
  never add a write token to these workflows.
- Leave repository variables `PUBLIC_RELEASE_ENABLED` and `NPM_PUBLISH_ENABLED`
  unset until launch is explicitly approved. Neither a version bump, a tag,
  switching visibility, nor merging the initial plan publishes packages.
  `NPM_RELEASE_AUTOMATION_ENABLED` controls draft PR preparation only.
- Audit the source and packed archives for credentials, deployment state and
  unintended files. Confirm the reviewed plan, complete exact-SHA CI results
  and recovery procedure in [versioning and releases](releases.md) before
  enabling either publication flag. Native and apt publication are separate.
