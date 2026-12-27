import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../extension/rules.js", import.meta.url), "utf8");
const { DEFAULTS, matches, suggest, domain, label, toRule } = new Function(
  `${source}; return { DEFAULTS, matches, suggest, domain, label, toRule };`,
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

test("rules cover every form of a URL", () => {
  for (const [rule, url] of [
    ["*.slack.com/*", "https://slack.com/"],
    ["*.slack.com/*", "https://a.b.slack.com/x/y?z#w"],
    ["*.zoom.us/j/*", "https://zoom.us/j"],
    ["linear.app/*?noRedirect=1", "https://linear.app/a?x=2&noRedirect=1&y=3"],
    ["localhost/*", "http://localhost:3000/a"],
  ]) assert.ok(matches(rule, url), `${rule} vs ${url}`);
  for (const [rule, url] of [
    ["*.slack.com/*", "https://notslack.com/"],
    ["*.zoom.us/j/*", "https://zoom.us/join"],
    ["linear.app/*?noRedirect=1", "https://linear.app/a?noRedirect=12"],
    ["localhost:3000/*", "http://localhost:4000/a"],
  ]) assert.ok(!matches(rule, url), `${rule} vs ${url}`);
});

test("suggestions go from the whole site to this section", () => {
  for (const [url, expected] of [
    ["https://acme.slack.com/archives/C1/p2?thread_ts=1", ["*.slack.com/*", "acme.slack.com/*", "*.slack.com/archives/*"]],
    ["https://www.bbc.co.uk/news/x", ["*.bbc.co.uk/*", "*.bbc.co.uk/news/*"]],
    ["https://example.com/en-us/launch/1", ["*.example.com/*", "*.example.com/*/launch/*"]],
    ["https://example.com/123456789", ["*.example.com/*"]],
    ["https://me.github.io/", ["*.me.github.io/*"]],
    ["http://localhost:3000/a/b?c=d", ["localhost:3000/*", "localhost:3000/a/*"]],
  ]) {
    assert.deepEqual(suggest(url), expected);
    for (const rule of expected) assert.ok(matches(rule, url), `${rule} vs ${url}`);
  }
});

test("typed text becomes a sensible rule, or nothing", () => {
  for (const [text, rule] of [
    ["example.com", "*.example.com/*"],
    ["https://www.example.com/", "*.example.com/*"],
    ["https://zoom.us/j/1?pwd=x", "zoom.us/j/1?pwd=x"],
    ["*.slack.com/archives/*", "*.slack.com/archives/*"],
    ["localhost:3000", "localhost:3000/*"],
    ["", null], ["*", null], ["slack", null], ["*.com", null], ["*.co.uk/*", null], ["*/a", null], ["a b.com", null],
  ]) assert.equal(toRule(text), rule, text);
});

test("labels read like a site", () => {
  assert.equal(label("*.slack.com/*"), "slack.com");
  assert.equal(label("*.slack.com/archives/*"), "slack.com/archives");
  assert.equal(label("*.example.com/*/launch/*"), "example.com/…/launch");
  assert.equal(label("linear.app/*?noRedirect=1"), "linear.app?noRedirect=1");
});

test("domain groups subdomains", () => {
  assert.equal(domain("a.b.slack.com"), "slack.com");
  assert.equal(domain("news.bbc.co.uk"), "bbc.co.uk");
  assert.equal(domain("localhost"), "localhost");
  assert.equal(domain("127.0.0.1"), "127.0.0.1");
});
