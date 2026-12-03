# AGENTS.md

This repository contains official GAIA hardware integrations. Preserve runtime behavior and public identifiers unless a task explicitly changes the protocol.

## Boundaries

- Generic enrollment, transport, protocol, CLI scaffolding, firmware templates, artifact, and realtime-media contracts belong in `gaia-framework`.
- Pi and Arduino hardware implementations, physical acceptance, and native Pi packaging belong here.
- Deployment catalogs, backend configuration, LiveKit/MQTT topology, and app-level system acceptance belong in consuming applications.
- Never commit credentials, pairing codes, device keys, `.npmrc`, `.env`, `gaia_config.h`, logs, or local device state.

## Compatibility

- Preserve runtime keys `pi`, `arduino`, and `linux`.
- Preserve device kinds, action/event names, source/profile IDs, defaults, environment variables, credential paths, and failure codes.
- Keep Python helpers module-relative and present in packed archives.
- Keep virtual hardware and camera fakes under the `/testing` export only.
- Use Yarn 4.12 and Node.js 24. Do not use npm or pnpm for dependency management.

## Validation

Run the narrow package test first, then `yarn test`, `yarn pack:check`, `yarn firmware:check`, and `git diff --check`. Native or physical changes require the corresponding Bookworm, Trixie, or Arduino acceptance matrix.

## Change notes

- Include a Changeset in the same PR as a user-visible npm package change. Name each directly affected package, choose its semver bump, and describe the impact on users. General docs, CI, and internal tests alone do not need a Changeset.
- Leave package versions, package changelogs, and the release plan to the version-preparation workflow. It includes the host when a bundled runtime changes. Review those generated files in the release PR.
- Use the overall GitHub Release for the GitVersion platform version, generated change summary and complete component table. Keep package change history in the three package changelogs. See [Contributing](CONTRIBUTING.md#document-a-package-change) for their locations.
- Put durable hardware guidance in the relevant guide and test evidence in the PR. Keep development journals out of the repository.
