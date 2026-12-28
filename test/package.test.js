import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const extension = new URL("../extension/", import.meta.url);

test("background.js watches every source file for changes", () => {
  const source = readFileSync(new URL("background.js", extension), "utf8");
  const [, list] = source.match(/const FILES = \[([^\]]*)\]/);
  const watched = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const files = readdirSync(extension, { recursive: true }).filter((f) => /\.(js|json|html|css)$/.test(f));
  assert.deepEqual(watched.sort(), files.sort());
});
