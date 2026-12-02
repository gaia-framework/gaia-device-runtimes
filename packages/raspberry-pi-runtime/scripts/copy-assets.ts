import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(packageRoot, "../..");
const assets = [
  {
    source: path.join(packageRoot, "src/camera/rpicamWhipPublisherHelper.py"),
    destination: path.join(packageRoot, "dist/camera/rpicamWhipPublisherHelper.py"),
  },
  {
    source: path.join(packageRoot, "src/hardware/pi-gpiod-helper.py"),
    destination: path.join(packageRoot, "dist/hardware/pi-gpiod-helper.py"),
  },
  ...["install-systemd.sh", "install-whip.sh", "install-whip-compat.sh"].map(fileName => ({
    source: path.join(repositoryRoot, "packaging/raspberry-pi", fileName),
    destination: path.join(packageRoot, "dist/installation", fileName),
  })),
];

for (const asset of assets) {
  await fs.mkdir(path.dirname(asset.destination), { recursive: true });
  await fs.copyFile(asset.source, asset.destination);
  if (asset.destination.endsWith(".sh")) {
    await fs.chmod(asset.destination, 0o755);
  }
}
