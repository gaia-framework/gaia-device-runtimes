import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import { repository, verifyVersion } from "../../scripts/release/platform.ts";
import { publishPlatform } from "../../scripts/release/publish-platform.ts";

const sha = "1".repeat(40);
const other = "2".repeat(40);
const version = "1.0.0";
const notes = "Reviewed component list";
const dispatch = { GH_TOKEN: "fixture", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: sha, GITHUB_REPOSITORY: repository };

describe("overall runtime release", () => {
  const saved = { ...process.env };
  beforeEach(() => { Object.assign(process.env, dispatch); });
  afterEach(() => {
    for (const key of Object.keys(dispatch)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("binds a stable GitVersion result to the reviewed commit and main branch", () => {
    const info = { BranchName: "main", Sha: sha, SemVer: version };
    verifyVersion(version, sha, info);
    for (const change of [{ BranchName: "feature" }, { Sha: other }, { SemVer: "1.0.1" }]) {
      assert.throws(() => verifyVersion(version, sha, { ...info, ...change }));
    }
    assert.throws(() => verifyVersion("1.0.0-rc.1", sha, { ...info, SemVer: "1.0.0-rc.1" }));
  });

  it("creates once, resumes after a tag-only interruption, and rejects conflicts", async t => {
    const base = `https://api.github.com/repos/${repository}`;
    let ref: { object: { sha: string; type: string } } | undefined;
    let release: { name: string; body: string; make_latest: string } | undefined;
    let main = sha;
    const writes: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      assert.ok(url.startsWith(base));
      const endpoint = url.slice(base.length);
      const respond = (value: unknown) => Response.json(value ?? {}, { status: value ? 200 : 404 });
      if (init.method === "POST") {
        const data = JSON.parse(String(init.body));
        writes.push(endpoint);
        if (endpoint === "/git/refs") {
          assert.equal(data.ref, "refs/tags/v1.0.0");
          ref = { object: { sha: data.sha, type: "commit" } };
          return respond(ref);
        }
        assert.equal(endpoint, "/releases");
        assert.equal(data.tag_name, "v1.0.0");
        assert.equal(data.target_commitish, sha);
        release = data;
        return respond({ ...release, draft: false, prerelease: false, html_url: base + "/releases/tag/v1.0.0" });
      }
      switch (endpoint) {
        case "/git/ref/heads/main": return respond({ object: { sha: main } });
        case "/git/ref/tags/v1.0.0": return respond(ref);
        case "/releases/tags/v1.0.0": return respond(release && { ...release, draft: false, prerelease: false, html_url: "untrusted\nextra line" });
        default: throw new Error(`Unexpected endpoint ${endpoint}`);
      }
    });
    const run = () => publishPlatform(version, sha, notes);
    await run();
    assert.deepEqual(writes, ["/git/refs", "/releases"]);
    assert.equal(release?.make_latest, "true");
    const log = t.mock.method(console, "log", () => {});
    await run();
    assert.deepEqual(log.mock.calls[0].arguments, [`Verified existing release https://github.com/${repository}/releases/tag/v1.0.0`]);
    assert.equal(writes.length, 2);
    release = undefined;
    await run();
    assert.deepEqual(writes, ["/git/refs", "/releases", "/releases"]);
    await assert.rejects(() => publishPlatform(version, sha, "Changed selection"), /differs/);
    ref = { object: { sha: other, type: "commit" } };
    await assert.rejects(run, /Conflicting tag/);
    main = other;
    await assert.rejects(run, /current main/);
    main = sha;
    process.env.GITHUB_REPOSITORY = "fork/gaia-device-runtimes";
    await assert.rejects(run, /official main/);
    assert.equal(writes.length, 3);
  });
});
