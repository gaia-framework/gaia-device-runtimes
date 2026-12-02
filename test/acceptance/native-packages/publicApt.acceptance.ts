import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadManifest, suites, type Suite } from "../../../scripts/release/apt/model.ts";

const component = process.argv[2] ?? "testing";
const suite = process.argv[3];

if (!["main", "testing"].includes(component) || !suites.includes(suite as Suite)) {
  throw new Error("Usage: node publicApt.acceptance.ts <main|testing> <bookworm|trixie>");
}

const manifest = fileURLToPath(new URL("../../../packaging/apt/native-packages.json", import.meta.url));
const item = loadManifest(manifest).find(item => item.suite === suite)!;
const checks = fileURLToPath(new URL("../../../packaging/raspberry-pi/", import.meta.url));
const completionMarker = `GAIA_APT_ACCEPTANCE_COMPLETED:${suite}:${component}`;

// Runs only when explicitly invoked. No SDK, GitHub token or physical device is
// needed; the native ARM64 container installs from the public HTTPS endpoint.
const script = `set -eu
export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y --no-install-recommends ca-certificates curl gnupg python3-gi gir1.2-gst-plugins-bad-1.0

curl --fail --location --proto '=https' --tlsv1.2 \
  https://gaia-framework.github.io/gaia-apt/gaia-archive-keyring.gpg --output /tmp/gaia.gpg

actual="$(gpg --batch --with-colons --show-keys /tmp/gaia.gpg \\
  | awk -F: '$1 == "pub" { keys++ } $1 == "fpr" && !fingerprint { fingerprint=$10 }
    END { if (keys != 1) exit 1; print fingerprint }')"
test "$actual" = E21F88CABC881AEFA003D7CCA417F02C189C4BE2

install -d /etc/apt/keyrings
install -m 0644 /tmp/gaia.gpg /etc/apt/keyrings/gaia.gpg

printf '%s\\n' 'Types: deb' 'URIs: https://gaia-framework.github.io/gaia-apt/' \
  "Suites: $SUITE" "Components: $COMPONENT" 'Architectures: arm64' \
  'Signed-By: /etc/apt/keyrings/gaia.gpg' > /etc/apt/sources.list.d/gaia.sources

apt-get -o APT::Update::Error-Mode=any update

mkdir /download
cd /download

apt-get download "$PACKAGE=$VERSION"
printf '%s  %s\\n' "$SHA256" "$PACKAGE"_"$VERSION"_arm64.deb | sha256sum --check --strict

apt-get install -y --no-install-recommends "$PACKAGE=$VERSION"
test "$(dpkg-query -W -f='\${Version}' "$PACKAGE")" = "$VERSION"

bash "/checks/$SUITE/validate-installed.sh"

echo "$SUITE public signed apt installation and plugin validation passed"
echo '${completionMarker}'
`;

const output = execFileSync(process.env.DOCKER_BIN ?? "docker", [
  "run", "--rm", "--interactive", "--platform", "linux/arm64",
  "--env", `SUITE=${suite}`,
  "--env", `COMPONENT=${component}`,
  "--env", `PACKAGE=${item.name}`,
  "--env", `VERSION=${item.version}`,
  "--env", `SHA256=${item.sha256}`,
  "--mount", `type=bind,source=${checks},target=/checks,readonly`,
  `debian:${suite}-slim`, "sh", "-s",
], {
  input: script,
  encoding: "utf8",
  stdio: ["pipe", "pipe", "inherit"],
  maxBuffer: 4 * 1024 * 1024,
  timeout: 20 * 60 * 1000,
});

process.stdout.write(output);

if (!output.split(/\r?\n/).includes(completionMarker)) {
  throw new Error("The container exited without completing the public apt checks");
}
