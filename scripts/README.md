# Packaging scripts

The TypeScript entry points under [release](release/) implement the repository's release workflows. For contributor checks use `yarn typecheck:tooling`, `yarn test:tooling` and `yarn pack:check` from the root. These checks do not publish.

| Area | Responsibility |
| --- | --- |
| [npm planning](release/npm-model.ts) | Select compatible package versions and include the host when its runtime dependencies change. |
| [Release selection](release/resolve-release.ts) | Match the selected package tag to the manifest and apply branch requirements. |
| [Archive verification](release/archive-content.ts) | Compare package contents; [registry download](release/download-published-package.ts) verifies the published archive's integrity. |
| [Provenance](release/provenance.ts) | Construct signing metadata and checksums. |
| [Native builds](release/native/) | Select native build definitions and verify release assets. |
| [APT repository](release/apt/) | Verify catalog inputs and construct signed repository snapshots. |

The Pi package's [asset copy step](../packages/raspberry-pi-runtime/scripts/copy-assets.ts) runs as part of its build so Python helpers and installation scripts resolve from the installed package. Release operations, unlike contributor checks, can write to external services; see [release procedures](../docs/releases.md).
