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
  "/oklch-light": "<style>body { background: oklch(1 0 0) }</style><body>x",
  "/oklch-dark": "<style>body { background: oklch(0.2 0 0) }</style><body>x",
  "/dialog": "<body><dialog>x</dialog><script>document.querySelector('dialog').showModal()</script>",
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
      headers: { "content-security-policy": "style-src 'unsafe-inline'; script-src 'unsafe-inline'; require-trusted-types-for 'script'" },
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
const suggestions = (popup) => popup.locator("#suggestions label").allInnerTexts();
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

test("one switch auto-closes the whole site, starting with the current tab", async () => {
  const background = await open("https://example.com/other");
  const page = await open("https://zoom.example.com/j/123/start?pwd=x");
  const popup = await popupFor(page);
  assert.deepEqual(await suggestions(popup), [
    "All of example.com", "Only zoom.example.com", "Only example.com/j",
  ]);
  await click(popup, "#suggestions input");
  assert.equal(await closes(page), true);
  // Tabs you aren't looking at stay until they load something new.
  assert.equal(await closes(background), false);
  await background.reload();
  assert.equal(await closes(background), true);
  assert.equal(await closes(await open("https://example.com/")), true);
  await popup.close();
});

test("switching a rule off stops the countdown", async () => {
  await worker.evaluate(() => chrome.storage.local.set({ delay: 3 }));
  const page = await open("https://acme.slack.com/archives/C1");
  const popup = await popupFor(page);
  const box = popup.locator('#suggestions input[value="*.slack.com/archives/*"]');
  assert.equal(await box.isChecked(), true);
  await box.evaluate((el) => el.click());
  await sleep(3000);
  assert.equal(page.isClosed(), false);
  await box.evaluate((el) => el.click());
  await worker.evaluate(() => chrome.storage.local.set({ delay: 1 }));
  assert.equal(await closes(page), true);
  await popup.close();
});

test("sites can be typed in and removed", async () => {
  const page = await open("https://a.site.com/light");
  const popup = await popupFor(page);
  const type = async (text) => {
    await popup.evaluate((t) => {
      document.querySelector("#custom").value = t;
      document.querySelector("#add").requestSubmit();
    }, text);
    await sleep(200);
  };
  await type("*.com");
  assert.match(await popup.textContent("#error"), /Enter a site/);
  await type("typed.com");
  assert.equal(await closes(await open("https://sub.typed.com/a?b")), true);
  await click(popup, '[aria-label="Remove typed.com"]');
  assert.equal(await closes(await open("https://sub.typed.com/a?b")), false);
  await popup.close();
});

test("darkens light pages and leaves dark ones alone", async () => {
  const page = await open("https://a.site.com/light");
  assert.equal(await darkened(page), true);
  await page.goto("https://a.site.com/oklch-light");
  assert.equal(await darkened(page), true);
  for (const path of ["/media", "/meta", "/div", "/oklch-dark"]) {
    await page.goto(`https://a.site.com${path}`);
    assert.equal(await darkened(page), false, path);
  }
});

test("darkens dialogs, which the page's filter can't reach", async () => {
  const page = await open("https://a.site.com/dialog");
  assert.equal(await darkened(page), true);
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector("dialog")).filter), "none");
});

test("is dark from the first paint", async () => {
  const page = await open("about:blank");
  await page.addInitScript(() =>
    requestAnimationFrame(function first() {
      if (!document.body) return requestAnimationFrame(first);
      // Runs after the extension's own check in the same frame, or one frame later.
      requestAnimationFrame(() => (window.firstFilter = getComputedStyle(document.documentElement).filter));
    }),
  );
  for (const host of ["first-visit.com", "first-visit.com"]) {
    await page.goto(`https://${host}/light`);
    await sleep(300);
    assert.notEqual(await page.evaluate(() => window.firstFilter), "none");
  }
});

test("is on whatever the OS theme, and follows the site's own theme switch", async () => {
  const page = await open("https://a.site.com/toggle");
  assert.equal(await darkened(page), true);
  await page.evaluate(() => (document.documentElement.className = "d"));
  assert.equal(await darkened(page), false);
  await page.evaluate(() => (document.documentElement.className = ""));
  assert.equal(await darkened(page), true);
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await darkened(page), true);
  await page.goto("https://a.site.com/media");
  assert.equal(await darkened(page), true);
});

test("popup shows status and switches off the whole domain", async () => {
  const other = await open("https://b.site.com/light");
  const unrelated = await open("https://other.com/light");
  const page = await open("https://a.site.com/light");
  const popup = await popupFor(page);
  assert.match(await popup.innerText("#dark-status"), /^On for all of site\.com/);
  await click(popup, "#dark");
  assert.equal(await darkened(page), false);
  assert.equal(await darkened(other), false);
  assert.equal(await darkened(unrelated), true);
  await page.goto("https://c.site.com/other/path"); // remembered everywhere on the domain
  assert.equal(await darkened(page), false);
  assert.match(await popup.innerText("#dark-status"), /^Off for all of site\.com/);
});

test("says when there is a new version", async () => {
  const popup = await popupFor(await open("https://a.site.com/light"));
  const release = async (tag_name) => {
    await worker.evaluate(async (body) => {
      const real = globalThis.fetch;
      globalThis.fetch = async () => Response.json(body);
      await globalThis.checkForUpdate();
      globalThis.fetch = real;
    }, { tag_name });
    await sleep(200);
    return worker.evaluate(() => chrome.action.getBadgeText({}));
  };
  assert.equal(await release("v9999.10"), "New");
  assert.match(await popup.innerText("#update"), /^Version 9999\.10 is out/);
  const { version } = await popup.evaluate(() => chrome.runtime.getManifest());
  assert.equal(await release(`v${version}`), "");
  assert.equal(await popup.isVisible("#update"), false);
  await popup.close();
});

test("notifies once per version", async () => {
  const shown = (latest) => worker.evaluate(async (latest) => {
    await chrome.storage.local.set({ latest });
    await globalThis.notifyOnce();
    const ids = Object.keys(await chrome.notifications.getAll());
    await chrome.notifications.clear("update");
    return ids;
  }, latest);
  assert.deepEqual(await shown("9999.1"), ["update"]);
  assert.deepEqual(await shown("9999.1"), []);
  assert.deepEqual(await shown("9999.2"), ["update"]);
  assert.deepEqual(await shown("1.0"), []);
});

test("reloads itself when files change on disk", { timeout: 60_000 }, async () => {
  const light = await open("https://already-open.com/light");
  const kept = await open("https://acme.slack.com/archives/KEPT");
  await kept.waitForSelector("chrome-utils-toast");
  await kept.keyboard.type("a");
  const stopped = new Promise((resolve) => worker.once("close", resolve));
  appendFileSync(join(dir, "rules.js"), "\n// changed\n");
  await stopped; // within 30 seconds
  await sleep(1500);
  // Settings survive, and the new files are now the ones loaded.
  // Tabs that were already open keep working without a refresh, and stay open.
  const popup = await popupFor(light);
  assert.match(await popup.innerText("#dark-status"), /^On/);
  await click(popup, "#dark");
  assert.equal(await darkened(light), false);
  assert.equal(kept.isClosed(), false);
  assert.equal(await popup.inputValue("#delay"), "1");
  const { loaded } = await popup.evaluate(() => chrome.storage.session.get("loaded"));
  assert.match(loaded, /\/\/ changed/);
  assert.equal(await closes(await open("https://acme.slack.com/archives/C1")), true);
});
