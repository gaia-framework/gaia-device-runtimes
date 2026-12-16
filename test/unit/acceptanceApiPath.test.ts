import assert from "node:assert/strict";
import { test } from "node:test";
import { pathSegment, stripTrailingSlash } from "../acceptance/raspberry-pi/apiPath.ts";

test("acceptance API keeps the configured base and treats each resource ID as one segment", () => {
  const base = "http://127.0.0.1:3201/api/v1";
  assert.equal(stripTrailingSlash(base), base);
  assert.equal(stripTrailingSlash(base + "/".repeat(100_000)), base);
  assert.equal(pathSegment("pi-12_34"), "pi-12_34");
  assert.equal(pathSegment("id?x=1#y"), "id%3Fx%3D1%23y");
  assert.equal(pathSegment("%2e%2e"), "%252e%252e");
  for (const id of ["", ".", "..", "/other", "a/../b", "a\\b"]) {
    assert.throws(() => pathSegment(id), /resource ID/);
  }
});
