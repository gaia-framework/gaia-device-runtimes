# Contributing

Branch from `develop` in your checkout or fork and target `develop` with one focused change per pull request. Use Node 24 and the repository's Yarn 4.12.0. A normal contribution never needs npm publishing credentials, APT signing keys, or a real device enrollment.

```sh
corepack enable
yarn install --immutable
yarn test
yarn pack:check
yarn firmware:check
git diff --check
```

The Framework dependencies are public on npm. A clean checkout can install and test them without registry credentials.

## Document a package change

In the same PR as a user-visible npm change, run `yarn changeset` from the repository root and commit the Markdown file it creates under `.changeset/`. Select each package directly affected. Choose **patch** for a compatible fix, **minor** for a compatible feature, or **major** for a breaking change. Write what changes for someone upgrading and include any migration steps. General docs, CI, and internal tests alone do not need a Changeset.

For example, a fix to Pi camera capture needs a Pi Changeset. Release preparation includes the host patch for its bundled Pi dependency. Select the host yourself if you also changed its public behavior.

After maintainers promote the changes to `main`, the release workflow collects the notes into a draft version PR and updates the affected package changelogs, versions, lockfile, and release plan. Maintainers review the generated entries there. The three changelogs are [Raspberry Pi](packages/raspberry-pi-runtime/CHANGELOG.md), [Arduino serial](packages/arduino-serial-runtime/CHANGELOG.md), and [device host](apps/device-runtime-host/CHANGELOG.md).

For the overall platform version, use the corresponding `vX.Y.Z` GitHub Release. Its component table links the exact npm and Debian versions that shipped together. The release workflow generates that table during a separately approved platform release. After publication it opens a sync PR to bring the tagged commit back into `develop`. Merge that PR with a merge commit. See [versioning and releases](docs/releases.md) for preparation and publication.

## Validate the change

Describe what you tested and what hardware was unavailable. For runtime changes preserve device identities, credential paths, event/action IDs, and wire compatibility. Use test credentials and virtual hardware for CI. For physical behavior, report the OS, board, firmware, expected result and observed result without uploading credentials, private topology, logs with tokens, or camera captures.

Native packaging changes use a new Debian revision and follow the [APT maintainer guide](docs/native-apt.md). Never replace previously released bytes. See [security reporting](SECURITY.md) for sensitive issues.
