# Runtime release notes

For a change shipped in an npm package, run `yarn changeset`, select the
affected packages, choose a compatibility bump and describe the change for a
consumer. General docs, CI and internal tests do not need empty notes.

Changesets prepares a separate draft PR with updated versions, changelogs,
lockfile and `release-plan.json`. A bundled runtime change also releases the
host. Stable release preparation consumes the notes. For an RC series, follow the prerelease steps in the release guide. Do not edit the generated plan in feature PRs.

The initial reviewed plan already selects all three packages at `1.0.0`.
Preparation is not publication. Publishing that plan later requires a separate
authorized main-branch dispatch; do not create another changeset just to launch.

See [versioning and releases](../docs/releases.md) for the release-note example,
draft PR workflow, validation gates and retry procedure. Native releases do
not use Changesets.
