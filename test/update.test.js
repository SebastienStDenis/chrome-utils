import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../extension/update.js", import.meta.url), "utf8");
const { isNewer } = new Function(`${source}; return { isNewer };`)();

test("versions compare by number, not by letter", () => {
  assert.ok(isNewer("1.2", "0.4.0"));
  assert.ok(isNewer("1.10", "1.9"));
  assert.ok(!isNewer("1.9", "1.10"));
  assert.ok(!isNewer("1.10", "1.10"));
});
