# Versioning and releases

## Overall Device Runtimes releases

An overall GitHub Release such as `v1.0.0` lists the three stable npm packages
and both qualified ARM64 Debian packages. Use the table in that release to
find the versions tested together. Unchanged component versions carry forward.

For the changes in a particular npm package, read its Changesets-generated changelog:
[Pi](../packages/raspberry-pi-runtime/CHANGELOG.md), [Arduino](../packages/arduino-serial-runtime/CHANGELOG.md) or [host](../apps/device-runtime-host/CHANGELOG.md).
Starting after `v1.0.0`, **What changed** compares the reviewed commit with the previous reachable stable platform tag. The workflow includes the Changesets entries for every npm version shipped since that tag and the version transitions for changed native packages. **Component versions** lists the full installable set, including unchanged packages. The overall GitHub Releases serve as the platform changelog.

For a native or cross-component change that needs context, add a short Markdown paragraph to `docs/release-notes/vX.Y.Z.md` in the reviewed commit, replacing `X.Y.Z` with the target platform version. If users need to take action, add a `## Upgrade notes` heading and the steps in that same file. The workflow includes the file after the generated changes and before the component table. Omit the file for releases that need no additional guidance. Review the generated notes in the rehearsal summary before approving publication.

The platform publisher runs in the official `gaia-framework/gaia-device-runtimes` repository. It creates the release with the GitHub Actions workflow token after the checks and protected environment approval.

GitVersion 6.8 evaluates `main` with the checked-in configuration. The initial
overall version is `1.0.0`. After a platform tag, ordinary changes advance the
next patch. Use `+semver: minor` or `+semver: major` in a commit that reaches
main (the squash title or message for a squash merge) for a larger overall
release. Component Changesets and Debian revisions are managed independently.
Reserve plain `vX.Y.Z` tags and the GitHub **Latest** badge for overall releases.

1. Publish the selected stable components through their existing workflows.
   Qualify both native versions in APT `main`. Keep the exact reviewed commit
   on official `main` and wait for its full CI run.
2. Dispatch **Device Runtimes platform release** on `main` with the expected
   version and full reviewed SHA. Leave **publish** unchecked for rehearsal.
   It verifies GitVersion, each public npm tarball against its GitHub release,
   a clean anonymous Yarn install and host CLI startup, the approved native
   release digests, and installation from signed APT on
   both OS suites. The run summary contains the component table. Missing
   packages, RCs and incomplete native approvals block the release.
3. For an authorized launch, protect the `platform-release` environment and
   stable tags. Enable `PUBLIC_RELEASE_ENABLED=true` and
   `PLATFORM_RELEASE_ENABLED=true` in the public org repository. Dispatch again
   with **publish** checked. Only this step creates the tag and release.
   Retries must use the same revision and component table. Disable publication
   after the approved window.

An overall release does not require a new APT publisher pin. Update
`gaia-apt/config.json` through **Prepare apt update** when adopting a changed
approved native catalog or publisher tooling. The reviewed source SHA containing
the catalog can differ from the build commit of either Debian package. Regular
npm releases and archive metadata refreshes use the existing pin.

## Component releases

The npm registry, signed GitHub release assets, native Debian releases and the
apt archive are separate destinations. An npm release does not build, copy or
publish native assets. Native versioning and apt distribution are independent
of npm; see the [native apt guide](native-apt.md).

| npm package (under `@gaia-framework`) | Version source | GitHub release tag |
| --- | --- | --- |
| `raspberry-pi-runtime` | `packages/raspberry-pi-runtime/package.json` | `raspberry-pi-runtime-v<version>` |
| `arduino-serial-runtime` | `packages/arduino-serial-runtime/package.json` | `arduino-serial-runtime-v<version>` |
| `device-runtime-host` | `apps/device-runtime-host/package.json` | `device-runtime-host-v<version>` |

## What belongs in .changeset

Use Node 24 and Yarn 4.12. For a shipped package change, run `yarn changeset`,
select its compatibility bump and explain the user-visible change. General
docs, CI and internal test updates need no empty note. Example:

```markdown
---
"@gaia-framework/raspberry-pi-runtime": patch
---

Fix camera capture cleanup after an upload failure.
```

Feature PRs should not hand-edit package versions, changelogs or the generated
plan. The version wrapper includes a host patch when a bundled runtime changes.
Yarn packs the host's `workspace:^` references as concrete semver ranges.

## Draft release PR

Merge reviewed notes to main. Dispatch **npm release PR and publication** on
main with `operation=prepare`, or set `NPM_RELEASE_AUTOMATION_ENABLED=true`
for preparation on main pushes. Allow Actions to create PRs for this mode.
New version PRs are drafts; CI is dispatched for the generated branch.
The maintainer reviews package selection, versions, changelogs, dependencies,
lockfile, plan and CI before marking it ready. Merging does **not** publish.

Stable releases consume pending notes. For an intentional prerelease series,
use `yarn changeset pre enter rc`, add notes normally, and use
`yarn changeset pre exit` in a reviewed PR to graduate. RCs publish under
`next`; stable versions publish under `latest`. Each plan supersedes its
predecessor; complete or explicitly resolve an interrupted release first.

## Publish the reviewed plan

1. Satisfy the [public launch checklist](public-release.md). Use the reviewed plan committed on `main`. Preparing a second bump changes the versions selected for publication.
2. Review the exact commit on official `main`. Ensure the most recent main CI
   push or dispatch run for that SHA completed with every required job passing.
   The coordinator also checks for the successful anonymous runtime CI
   step. The same credential-free checks run on private and public main.
   Keep the main tip fixed during launch.
3. Only after authorization, set **both repository variables**
   `PUBLIC_RELEASE_ENABLED=true` and `NPM_PUBLISH_ENABLED=true`. Dispatch
   **npm release PR and publication** on main with `operation=publish` and
   `reviewed_sha` set to its full SHA. A fork, tag, branch, missing
   flag or different revision cannot publish. Direct package dispatch is
   verification-only. There is no tag-triggered npm publication.
4. The coordinator validates the plan and publishes selected runtimes before the
   host. Each package builds/tests anonymously, checks its public manifest and
   packs using Yarn. The protected `npm` job publishes that exact archive with
   npm OIDC and public access. Public source releases include npm provenance.
   Private source releases omit npm registry provenance and still sign the GitHub
   release assets with Cosign. The signing identity and digest enter the public
   Sigstore transparency log. Making the repository public later exposes those
   GitHub Releases and does not add registry provenance to existing versions.
5. Verify the anonymous registry tarballs, gitHead, provenance and dist-tags.
   Check each GitHub tag, its npm tarball, SPDX SBOM, checksums and Cosign
   bundle. Perform a fresh consumer install. Disable launch flags after the
   approved window. Never equate a partially completed matrix with a release.

## Recovery and verification

Rerun the original reviewed coordinator run or dispatch it at the same main
SHA with the same inputs and flags. A registry lookup permits publication
only to be attempted on an exact version 404, not proof that a removed version
can be reused. An existing version must have an ancestor gitHead,
valid SHA-512 integrity and identical packed contents. Changed dependency
ranges or implementation bytes require investigation and a new version, not
overwrite. Partial npm success is recoverable even when GitHub release
assembly failed. If main advanced, review the change; do not reuse a different
SHA as though it were the approved one.

A completed GitHub release is reused only after verifying the signed source,
tag and payloads. Incomplete drafts or mismatches require maintainer inspection;
never move tags or replace successful assets. Directly dispatch **Release
runtime package** with `dry_run=true` on official main to validate an
already-published unchanged version without publishing. An unpublished version
cannot pass that verification. CI artifacts are temporary, not install sources.

Native-only releases use suite-specific tags and catalog review. An empty
approved catalog does not imply qualified new binaries. Keep npm recovery
independent of native or apt publication and retain their separate signing and hardware qualification requirements.
