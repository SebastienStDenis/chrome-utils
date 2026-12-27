// Loads the real extension in Chromium. All web pages are faked.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const PAGES = {
  "/light": "<body>hi",
  "/media": "<style>@media (prefers-color-scheme: dark) { body { background: #111 } }</style><body>x",
  "/meta": '<meta name="color-scheme" content="light dark"><body>x',
  "/div": '<body><div style="position: fixed; inset: 0; background: #111">x</div>',
  "/toggle": "<style>body { background: #fff; transition: background .3s } .d body { background: #111 }</style><body>x",
};
const dir = mkdtempSync(join(tmpdir(), "chrome-utils-"));
let context, worker, id;

before(async () => {
  cpSync(fileURLToPath(new URL("../extension", import.meta.url)), dir, { recursive: true });
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    colorScheme: "dark",
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  await context.route(/^https?:/, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html>${PAGES[new URL(route.request().url()).pathname] ?? "<body>page"}`,
    }),
  );
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  id = new URL(worker.url()).host;
  await worker.evaluate(() => chrome.storage.local.set({ delay: 1 }));
  // Chrome only re-enables a reloaded unpacked extension in Developer mode.
  const extensions = await open("chrome://extensions");
  await extensions.evaluate(() =>
    chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }),
  );
  await extensions.close();
});
after(() => context?.close());

async function open(url) {
  const page = await context.newPage();
  await page.goto(url);
  return page;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function closes(page) {
  for (let i = 0; i < 30 && !page.isClosed(); i++) await sleep(100);
  return page.isClosed();
}
const darkened = async (page) => {
  await sleep(900);
  return page.evaluate(() => getComputedStyle(document.documentElement).filter !== "none");
};
// The popup, opened in a background tab so that `page` stays the active one.
async function popupFor(page) {
  const popup = await open(`chrome-extension://${id}/popup.html`);
  await page.bringToFront();
  await popup.reload();
  await sleep(300);
  return popup;
}
const click = (popup, selector) => popup.evaluate((s) => document.querySelector(s).click(), selector);

test("closes hand-off tabs, not the web apps", async () => {
  assert.equal(await closes(await open("https://acme.slack.com/archives/C1/p2?t=1")), true);
  assert.equal(await closes(await open("https://www.notion.so/native/a?deepLinkOpenNewTab=true")), true);
  assert.equal(await closes(await open("https://www.notion.so/a")), false);
});

test("notices URL changes without a page load", async () => {
  const page = await open("https://linear.app/a/issue/E-1/t");
  assert.equal(await closes(page), false);
  await page.evaluate(() => history.replaceState(0, "", "?noRedirect=1"));
  assert.equal(await closes(page), true);
});

test("typing keeps the tab open", async () => {
  const page = await open("https://acme.slack.com/archives/C1");
  await sleep(200);
  await page.keyboard.type("a");
  assert.equal(await closes(page), false);
});

test("a suggested rule applies right away", async () => {
  const page = await open("https://zoom.example.com/j/123/start?pwd=x");
  const popup = await popupFor(page);
  await click(popup, "#suggestions button");
  assert.equal(await closes(page), true);
  await popup.close();
});

test("darkens light pages and leaves dark ones alone", async () => {
  const page = await open("https://a.site.com/light");
  assert.equal(await darkened(page), true);
  for (const path of ["/media", "/meta", "/div"]) {
    await page.goto(`https://a.site.com${path}`);
    assert.equal(await darkened(page), false, path);
  }
});

test("follows the OS and the site's own theme switch", async () => {
  const page = await open("https://a.site.com/toggle");
  assert.equal(await darkened(page), true);
  await page.evaluate(() => (document.documentElement.className = "d"));
  assert.equal(await darkened(page), false);
  await page.evaluate(() => (document.documentElement.className = ""));
  assert.equal(await darkened(page), true);
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await darkened(page), false);
});

test("popup shows status and switches off the whole domain", async () => {
  const other = await open("https://b.site.com/light");
  const unrelated = await open("https://other.com/light");
  const page = await open("https://a.site.com/light");
  const popup = await popupFor(page);
  assert.match(await popup.innerText("#dark-status"), /^Active/);
  await click(popup, "#dark");
  assert.equal(await darkened(page), false);
  assert.equal(await darkened(other), false);
  assert.equal(await darkened(unrelated), true);
  assert.match(await popup.innerText("#dark-status"), /^Off/);
});

test("reloads itself when files change on disk", { timeout: 60_000 }, async () => {
  const stopped = new Promise((resolve) => worker.once("close", resolve));
  appendFileSync(join(dir, "rules.js"), "\n// changed\n");
  await stopped; // within 30 seconds
  await sleep(1500);
  // Settings survive, and the new files are now the ones loaded.
  const popup = await open(`chrome-extension://${id}/popup.html`);
  assert.equal(await popup.inputValue("#delay"), "1");
  const { loaded } = await popup.evaluate(() => chrome.storage.session.get("loaded"));
  assert.match(loaded, /\/\/ changed/);
  assert.equal(await closes(await open("https://acme.slack.com/archives/C1")), true);
});
