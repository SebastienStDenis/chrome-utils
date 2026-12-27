import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../extension/rules.js", import.meta.url), "utf8");
const { DEFAULTS, matches, suggest, domain } = new Function(
  `${source}; return { DEFAULTS, matches, suggest, domain };`,
)();
const closes = (url) => DEFAULTS.rules.some((rule) => matches(rule, url));

test("default rules match hand-off pages only", () => {
  for (const url of [
    "https://acme.slack.com/archives/C1/p2?thread_ts=1",
    "https://acme.enterprise.slack.com/archives/C1",
    "https://www.notion.so/native/abc?x=1&deepLinkOpenNewTab=true",
    "https://linear.app/acme/issue/ENG-1/title?noRedirect=1",
  ]) assert.ok(closes(url), url);
  for (const url of [
    "https://app.slack.com/client/T1/C1",
    "https://www.notion.so/acme/Page-123",
    "https://linear.app/acme/issue/ENG-1/title",
    "https://evil.com/x.slack.com/archives/1",
  ]) assert.ok(!closes(url), url);
});

test("suggestions are simplified and always match the original URL", () => {
  const url = "https://acme.slack.com/archives/C1/p2?thread_ts=1";
  assert.deepEqual(suggest(url), [
    "acme.slack.com/archives/C1/p2",
    "acme.slack.com/archives/C1/*",
    "acme.slack.com/archives/*",
    "*.slack.com/archives/*",
    "acme.slack.com/*",
    "acme.slack.com/archives/C1/p2?thread_ts=1",
  ]);
  for (const u of [url, "https://www.bbc.co.uk/news/x", "http://localhost:3000/a/b?c=d"])
    for (const rule of suggest(u)) assert.ok(matches(rule, u), `${rule} vs ${u}`);
});

test("domain groups subdomains", () => {
  assert.equal(domain("a.b.slack.com"), "slack.com");
  assert.equal(domain("news.bbc.co.uk"), "bbc.co.uk");
  assert.equal(domain("localhost"), "localhost");
  assert.equal(domain("127.0.0.1"), "127.0.0.1");
});
