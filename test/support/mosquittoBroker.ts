import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const image = "eclipse-mosquitto:2.0.22-openssl";

export async function startMosquittoBroker() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "gaia-mqtt-broker-"));
  const name = `gaia-pi-mqtt-${randomUUID()}`;
  const configuration = path.join(directory, "mosquitto.conf");

  try {
    const openssl = await resolveOpenSsl();

    await execute(openssl, [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
      "-keyout", path.join(directory, "server.key"), "-out", path.join(directory, "server.crt"),
    ], { timeout: 15_000, windowsHide: true });
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });

    throw error;
  }

  await fs.writeFile(configuration, [
    "listener 8883",
    "allow_anonymous false",
    "password_file /mosquitto/fixture/passwords",
    "certfile /mosquitto/fixture/server.crt",
    "keyfile /mosquitto/fixture/server.key",
    "persistence false",
    "log_dest stdout",
    "",
  ].join("\n"));

  const close = async () => {
    try {
      await docker("rm", "--force", name);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  };

  try {
    const port = await reservePort();

    // This container owns its temporary keys. Restarting preserves its certificate.
    await docker("run", "--detach", "--name", name,
      "--publish", `127.0.0.1:${port}:8883`,
      "--mount", `type=bind,source=${directory},target=/fixtures,readonly`,
      image, "sh", "-ec", [
        "mkdir -p /mosquitto/fixture;",
        "if [ ! -f /mosquitto/fixture/server.key ]; then",
        "cp /fixtures/server.key /mosquitto/fixture/server.key;",
        "cp /fixtures/server.crt /mosquitto/fixture/server.crt;",
        "mosquitto_passwd -b -c /mosquitto/fixture/passwords fixture fixture-only-password;",
        "chown mosquitto:mosquitto /mosquitto/fixture/server.key /mosquitto/fixture/passwords;",
        "chmod 600 /mosquitto/fixture/server.key /mosquitto/fixture/passwords;",
        "fi;",
        "exec mosquitto -c /fixtures/mosquitto.conf",
      ].join(" "));

    await waitForBroker(name);

    const certificate = await fs.readFile(path.join(directory, "server.crt"), "utf8");

    return {
      url: `mqtts://127.0.0.1:${port}`,
      certificate,
      username: "fixture",
      password: "fixture-only-password",
      stop: () => docker("stop", "--timeout", "1", name),
      restart: async () => {
        await docker("start", name);
        await waitForBroker(name);
      },
      close,
    };
  } catch (error) {
    const logs = await docker("logs", name).catch(() => ({ stdout: "", stderr: "" }));

    await close();

    throw new Error(`Disposable MQTT broker failed: ${logs.stdout}${logs.stderr}`, { cause: error });
  }
}

async function docker(...arguments_: string[]) {
  return execute("docker", arguments_, { timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true });
}

async function waitForBroker(name: string): Promise<void> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      await execute("docker", ["exec", name, "mosquitto_pub", "-h", "127.0.0.1", "-p", "8883",
        "--cafile", "/mosquitto/fixture/server.crt", "-u", "fixture", "-P", "fixture-only-password",
        "-V", "mqttv5", "-t", "fixture/readiness", "-m", "ready", "-q", "1"],
      { timeout: 2_000, windowsHide: true });

      return;
    } catch (error) {
      lastError = error;

      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }

  const logs = await docker("logs", name);

  throw new Error(`TLS broker did not become ready: ${logs.stdout}${logs.stderr}`, { cause: lastError });
}

async function reservePort(): Promise<number> {
  const server = createServer();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();

  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));

  if (!address || typeof address === "string") throw new Error("Broker port was not assigned.");

  // An explicit host port survives Docker stop/start; an automatically published port does not.
  return address.port;
}

async function resolveOpenSsl(): Promise<string> {
  if (process.env.GAIA_TEST_OPENSSL) return process.env.GAIA_TEST_OPENSSL;

  if (process.platform === "win32") {
    for (const directory of ["usr", "mingw64"]) {
      const candidate = path.join(process.env.ProgramFiles ?? "C:/Program Files", "Git", directory, "bin", "openssl.exe");

      if (await fs.access(candidate).then(() => true, () => false)) return candidate;
    }
  }

  return "openssl";
}
