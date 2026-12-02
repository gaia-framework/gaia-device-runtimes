# Test the runtimes

From the repository root, install the locked dependencies with Node.js 24 and Yarn 4.12.0. Use `yarn test` for the default suite: it builds the workspaces, type-checks tooling, then runs package, tooling and integration tests. It uses temporary files, local protocol fixtures and simulated hardware; it does not require an enrolled device or a production backend.

| Command | When to use it |
| --- | --- |
| `yarn test:unit` | Build and run the workspace unit tests. |
| `yarn test:tooling` | Check release and native manifest logic. |
| `yarn test:integration` | Build and exercise runtime behavior, generated projects and package contents. |
| `yarn pack:check` | Inspect packed exports, required files and module-relative helpers. |
| `yarn firmware:check` | Check assembly and regeneration of firmware projects; does not compile or flash a board. |
| `yarn test:integration:mqtt` | Exercise MQTT 5 with TLS, a local Mosquitto container and simulated GPIO. Requires Docker Linux containers and OpenSSL; `GAIA_TEST_OPENSSL` can select the executable. |

The MQTT suite covers registration, command deduplication, event acknowledgment and broker restart. It is separate from default test discovery. Passing fixture tests does not establish device wiring, direct LAN reachability, camera performance or application authorization.

See [firmware projects](acceptance/firmware/README.md) for generated source and compilation and [device benchmarks](benchmarks/README.md) for optional hardware measurements. Live-device programs are opt-in: they can operate real outputs or capture images. Do not point them at an ordinary user's device or production deployment.
