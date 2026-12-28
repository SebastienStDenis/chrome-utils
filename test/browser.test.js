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
  "/photos": `<style>
      .cover { height: 200px; background: url(/photo.png) center/cover; color: #fff }
      .avatar { width: 32px; height: 32px; background: url(/face.jpg) }
      .icon { width: 32px; height: 32px; background: url(/photo.png) }
      .side { height: 150px; background: #eee url(/photo.png) no-repeat }
      .texture { height: 150px; background: url(/texture.png) }
      .pseudo { height: 150px; position: relative }
      .pseudo::before { content: ""; position: absolute; inset: 0; background: url(/photo.png) 0/cover }
      body { background: url(/photo.png) 0/cover }
    </style><body><div class=cover></div><div class=avatar></div><div class=icon></div>
    <div class=side></div><div class=texture></div><div class=pseudo></div><img src=/photo.png>`,
  "/map": `<body><canvas id=map></canvas><canvas id=game></canvas><img class=leaflet-tile src=/photo.png>
    <img src=/photo.png><iframe src="https://www.google.com/maps/embed?pb=x"></iframe><script>
      const gl = map.getContext("webgl"); gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      const g = game.getContext("2d"); g.fillStyle = "#012"; g.fillRect(0, 0, 999, 999);
    </script>`,
  // The colors of a made-up app, set in all the ways a page can.
  "/app": `<style>
      :root { --brand: #1a73e8; --ink: 34 34 34 }
      body { background: #f5f5f5; color: #222; margin: 0 }
      header { background: #1b4332; color: #fff } header small { color: #b7e4c7 }
      .card { background: #fff; border: 1px solid #ddd } .muted { color: #757575 }
      .link { color: var(--brand) } .var { color: rgb(var(--ink) / .9) }
      .button { background: var(--bg, transparent) ; color: var(--fg) } .blue { --bg: #1a73e8; --fg: #fff }
      .pale { --bg: #d2e3fc; --fg: #174ea6 }
      .amber { background: #ffc107 } .tag { background: #d1fae5; color: #065f46 }
      .hover:hover { background: rgba(0, 0, 0, .05); color: #900 }
      footer { background: #212529; color: #adb5bd }
      @layer x { .layered { background: #eef; color: #224 } }
      @media (min-width: 1px) { .media { background: #fee } }
    </style><body><header>Brand <small>sub</small></header><div class=card>Card <p class=muted>muted</p><a class=link>link</a>
    <span class=var>var</span><button class="button blue">blue</button><button class="button pale">pale</button><b class=amber>amber</b>
    <b class=tag>tag</b><p class=hover>hover</p><p id=inline style="color: #333; background: #fffbe6">inline</p>
    <svg width=20 height=20><path id=plain d="M0 0h9v9z"/><path id=filled fill="#333" d="M0 0h9v9z"/></svg>
    <p class=layered>layered</p><p class=media>media</p><x-shadow></x-shadow></div><footer>Footer</footer><script>
      const root = document.querySelector("x-shadow").attachShadow({ mode: "closed" });
      for (const [tag, text] of [["style", "p { color: #224; background: #fff }"], ["p", "shadow"]]) {
        root.append(Object.assign(document.createElement(tag), { textContent: text }));
      }
    </script>`,
  // Variables defined in terms of each other, which once made this loop forever.
  "/loops": `<style>
      .a { --x: var(--y) } .b { --y: var(--x) } .c { background: var(--x) } .d { --q: var(--q) var(--q); color: var(--q) }
      body { background: #fff; color: #111 }
    </style><body><p class="a b c d">x</p>`,
  "/busy": `<style>.card { background: #fff; color: #222; border: 1px solid #ddd } .on .card { color: #333 }</style><body><div id=feed></div><script>
      const card = (i) => { const el = document.createElement("p"); el.className = "card"; el.textContent = i; return el; };
      for (let i = 0; i < 3000; i++) feed.append(card(i));
      window.frames_ = 0;
      const sheet = document.head.appendChild(document.createElement("style")).sheet;
      (function tick() {
        frames_++;
        document.body.classList.toggle("on");
        for (const el of [...feed.children].slice(0, 200)) el.classList.toggle("x");
        feed.lastElementChild.style.background = "rgb(200, 220, " + (frames_ % 255) + ")";
        feed.firstElementChild.remove();
        feed.append(card(frames_));
        sheet.insertRule(".r" + frames_ + " { color: #444 }", sheet.cssRules.length);
        requestAnimationFrame(tick);
      })();
    </script>`,
  // Far more rules than any real site has.
  "/huge": `<body style="background: #fff">x<script>
      const style = document.createElement("style");
      style.textContent = Array.from({ length: 400000 }, (_, i) => ".a" + i + "{color:#123;background:#fff;border:1px solid var(--x" + i % 50 + ")}").join("");
      document.head.append(style);
    </script>`,
  "/stuck": "<body>x<script>setTimeout(() => { const end = Date.now() + 6000; while (Date.now() < end); }, 1000)</script>",
  "/odd": `<style>
      .icon { background-image: url("data:image/svg+xml;utf8,<svg xmlns=\\"http://www.w3.org/2000/svg\\"><g transform=\\"translate(0 -9)\\"/></svg>") }
      .after { background: #f3f3f3; color: #111 }
      :root { --line: #ddd; --w: #fff } body { background: var(--w) }
      .split { background: var(--w); background-clip: padding-box; border: 1px solid var(--line); border-left: 0; color: #111 }
      .scoped { background: var(--back) } .light { --back: #fff } .unused { --back: #111 } .scoped a { color: #000 }
      .black { background: #000 } .black a { color: #000 }
      .orange { background: #ff9800 }
    </style><body><p class=after>after</p><p class=split>split</p><p class="scoped light"><a>link</a></p><p class=black><a>link</a></p><p class=orange>orange</p>
    <img id=ink src=/ink.svg><img id=other src=https://cdn.other.com/ink.svg><img id=photo src=/photo.png>`,
  "/old": '<body bgcolor="#ffffff" text="#000000" link="#525D76"><a href=/x>link</a>',
  "/hero": "<style>body { margin: 0; background: #fdfdfd } .hero { background: #006dad; height: 90vh }</style><body><div class=hero></div><p>x</p>",
  "/cdn": "<link rel=stylesheet href=https://cdn.other.com/site.css><body><p>x</p>",
  "/toggle": "<style>body { background: #fff; transition: background .3s } .d body { background: #111 }</style><body>x",
};
// Solid images: 200x100, or 20x10 for the texture.
const svg = (w) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w / 2}"><rect width="100%" height="100%" fill="#38c"/></svg>`;
// Black text, with nothing behind it.
const INK = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><path d="M20 20h160v12h-160zM20 50h100v12h-100z"/></svg>';
const CDN_CSS = "body { background: #fff } p { color: #111; background: #fafafa }";
const dir = mkdtempSync(join(tmpdir(), "chrome-utils-"));
let context, worker, id;

before(async () => {
  cpSync(fileURLToPath(new URL("../extension", import.meta.url)), dir, { recursive: true });
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    colorScheme: "dark",
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  await context.route(/^https?:.*\.(png|jpg)$/, (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: svg(route.request().url().includes("texture") ? 20 : 200) }),
  );
  await context.route((url) => /^https?:/.test(url) && !/\.(png|jpg)$/.test(url.pathname), (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": "style-src 'unsafe-inline' https://cdn.other.com; script-src 'unsafe-inline'; require-trusted-types-for 'script'" },
      body: `<!doctype html>${PAGES[new URL(route.request().url()).pathname] ?? "<body>page"}`,
    }),
  );
  await context.route("https://cdn.other.com/site.css", (route) => route.fulfill({ contentType: "text/css", body: CDN_CSS }));
  await context.route(/^https:.*\/ink\.svg$/, (route) => route.fulfill({ contentType: "image/svg+xml", body: INK }));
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
  return page.evaluate(isDarkened);
};
// Whether our style sheets are on the page. (Runs in the page.)
const isDarkened = () => document.adoptedStyleSheets.some((sheet) => sheet.cssRules[0]?.selectorText === "#chrome-utils-dark-sheet");
// The colors of an element as they show: { text, back, contrast }, where text and
// back are [red, green, blue, lightness from 0 to 1].
const colors = (page, selector) => page.evaluate((s) => {
  const pixel = new OffscreenCanvas(1, 1).getContext("2d");
  const read = (...layers) => {
    for (const color of layers) {
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
    const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return [r, g, b, 0.2126 * x + 0.7152 * y + 0.0722 * z];
  };
  const el = document.querySelector(s);
  const backs = [];
  for (let e = el; e; e = e.parentElement) backs.unshift(getComputedStyle(e).backgroundColor);
  const back = read(...backs);
  const text = read(...backs, getComputedStyle(el).color);
  const [low, high] = [text[3], back[3]].sort((a, b) => a - b);
  return { text, back, contrast: (high + 0.05) / (low + 0.05) };
}, selector);
// The popup, opened in a background tab so that `page` stays the active one.
async function popupFor(page) {
  const popup = await open(`chrome-extension://${id}/popup.html`);
  await page.bringToFront();
  await popup.reload();
  await sleep(300);
  return popup;
}
// What background.js gets from cdn.other.com, as its requests can't be faked in Playwright.
const fakeDownload = (body, type) => worker.evaluate(([body, type]) => {
  globalThis.realFetch ??= globalThis.fetch;
  globalThis.fetch = async (url, ...rest) => (String(url).includes("cdn.other.com")
    ? new Response(body, { headers: { "content-type": type } }) : globalThis.realFetch(url, ...rest));
}, [body, type]);
const suggestions = (popup) => popup.locator("#choices button").allInnerTexts();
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

test("a site can be added to auto-close, starting with the current tab", async () => {
  const background = await open("https://example.com/other");
  const page = await open("https://zoom.example.com/j/123/start?pwd=x");
  const popup = await popupFor(page);
  assert.equal(await popup.isVisible("#choices"), false);
  await click(popup, "#close-add");
  assert.deepEqual(await suggestions(popup), [
    "All of example.com", "Only zoom.example.com", "Only example.com/j",
  ]);
  await click(popup, "#choices button");
  await popup.waitForSelector("#close-saved");
  assert.equal(await popup.innerText("#close-status"), "example.com");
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
  assert.equal(await popup.innerText("#close-title"), "Closes after 3s");
  await click(popup, "#close-remove");
  await popup.waitForSelector("#close-add");
  await sleep(3000);
  assert.equal(page.isClosed(), false);
  await click(popup, '#choices [value="*.slack.com/archives/*"]');
  await popup.waitForSelector("#close-saved");
  // Another choice replaces it.
  await click(popup, "#close-change");
  assert.equal(await popup.getAttribute("#choices [aria-current=true]", "value"), "*.slack.com/archives/*");
  await click(popup, '#choices [value="acme.slack.com/*"]');
  await sleep(200);
  const { rules } = await worker.evaluate(() => chrome.storage.local.get("rules"));
  assert.deepEqual(rules.filter((r) => r.includes("slack")), ["acme.slack.com/*"]);
  await worker.evaluate(() => chrome.storage.local.remove("rules"));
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

test("dialogs go dark too", async () => {
  const page = await open("https://a.site.com/dialog");
  assert.equal(await darkened(page), true);
  assert.ok((await colors(page, "dialog")).back[3] < 0.05);
});

test("each color changes by what it is for", async () => {
  const page = await open("https://a.site.com/app");
  assert.equal(await darkened(page), true);
  const get = (selector) => colors(page, selector);
  const rgb = ({ back }) => back.slice(0, 3);

  // Colors that already suit dark mode stay exactly the same, with what's on them.
  assert.deepEqual(rgb(await get("header")), [27, 67, 50]);
  assert.deepEqual((await get("header small")).text.slice(0, 3), [183, 228, 199]);
  assert.deepEqual(rgb(await get(".blue")), [26, 115, 232]);
  assert.deepEqual((await get(".blue")).text.slice(0, 3), [255, 255, 255]);
  assert.deepEqual(rgb(await get(".amber")), [255, 193, 7]);
  assert.deepEqual((await get("footer")).text.slice(0, 3), [173, 181, 189]);

  // Layers keep their order: the page is a bit darker than the cards on it.
  const [body, card] = [await get("body"), await get(".card")];
  assert.ok(body.back[3] < card.back[3] && card.back[3] < 0.03);
  const border = await page.evaluate(() => getComputedStyle(document.querySelector(".card")).borderTopColor);
  assert.ok(Number(/\d+/.exec(border)[0]) > card.back[0] + 20, border);
  // Tints keep their hue: a pale green tag is dark green with light green text.
  const tag = await get(".tag");
  assert.ok(tag.back[1] > tag.back[0] + 20 && tag.back[3] < 0.05 && tag.text[1] > tag.text[0] + 20);
  assert.ok((await get(".muted")).text[3] < card.text[3]);

  for (const selector of [
    "body", "header", "header small", ".card", ".muted", ".link", ".var", ".blue", ".pale", ".amber", ".tag",
    "#inline", ".layered", ".media", "footer",
  ]) {
    const { contrast } = await get(selector);
    assert.ok(contrast >= 4, `${selector} has a contrast of ${contrast}`);
  }
  const fills = await page.evaluate(() => ["plain", "filled"].map((id) => getComputedStyle(document.getElementById(id)).fill));
  for (const fill of fills) assert.ok(Number(/\d+/.exec(fill)[0]) > 200, fill);

  // Things that show up later.
  await page.hover(".hover");
  const hover = await get(".hover");
  assert.ok(hover.contrast >= 4 && hover.back[3] > card.back[3] && hover.text[0] > hover.text[1]);
  await page.evaluate(() => {
    const style = document.head.appendChild(document.createElement("style"));
    style.sheet.insertRule(".new { background: #fff3e0; color: #5d4037 }");
    const el = document.querySelector("footer").appendChild(document.createElement("p"));
    el.className = "new";
    el.textContent = "new";
    document.querySelector("#inline").style.cssText = "background: #fff; color: #000";
  });
  await sleep(100);
  for (const selector of [".new", "#inline"]) {
    const { back, contrast } = await get(selector);
    assert.ok(back[3] < 0.05 && contrast >= 4, selector);
  }
  // Nothing is left behind.
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await darkened(page), false);
  assert.deepEqual(rgb(await get(".card")), [255, 255, 255]);
  assert.deepEqual(rgb(await get("#inline")), [255, 255, 255]);
});

test("closed shadow roots go dark", async () => {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const real = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) {
      return (window.lastRoot = real.call(this, options));
    };
  });
  await page.goto("https://a.site.com/app");
  await sleep(500);
  const color = await page.evaluate(() => getComputedStyle(window.lastRoot.querySelector("p")).backgroundColor);
  assert.equal(color, "rgb(30, 30, 30)");
});

test("reads style sheets from other sites", async () => {
  await fakeDownload(CDN_CSS, "text/css");
  const page = await open("https://a.site.com/cdn");
  assert.equal(await darkened(page), true);
  const { back, contrast } = await colors(page, "p");
  assert.ok(back[3] < 0.05 && contrast > 7);
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).opacity), "1");
  await worker.evaluate(() => (globalThis.fetch = globalThis.realFetch));
});

test("never leaves dark text on dark, or black images on dark", async () => {
  await fakeDownload(INK, "image/svg+xml");
  const page = await open("https://a.site.com/odd");
  assert.equal(await darkened(page), true);
  await sleep(700); // the page is looked at again
  for (const selector of [".split", ".scoped a", ".black a", ".orange", ".after"]) {
    const { contrast } = await colors(page, selector);
    assert.ok(contrast >= 4, `${selector} has a contrast of ${contrast}`);
  }
  assert.ok((await colors(page, ".split")).back[3] < 0.05);
  const filters = await page.evaluate(() => Object.fromEntries([...document.images].map((i) => [i.id, getComputedStyle(i).filter !== "none"])));
  assert.deepEqual(filters, { ink: true, other: true, photo: false });
  await worker.evaluate(() => (globalThis.fetch = globalThis.realFetch));
});

test("darkens light pages with a large colorful header, or colors in old HTML", async () => {
  const page = await open("https://a.site.com/hero");
  assert.equal(await darkened(page), true);
  await page.goto("https://a.site.com/old");
  assert.equal(await darkened(page), true);
  assert.ok((await colors(page, "a")).contrast >= 4);
});

test("never holds up a page", async () => {
  const page = await open("https://a.site.com/loops");
  assert.equal(await darkened(page), true);
  await page.goto("https://a.site.com/busy");
  assert.equal(await darkened(page), true);
  const before = await page.evaluate(() => window.frames_);
  await sleep(2000);
  assert.ok(await page.evaluate(() => window.frames_) > before + 10);
  // With too much to go through, it inverts the page instead.
  await page.goto("https://a.site.com/huge");
  await sleep(1000);
  assert.match(await page.evaluate(() => getComputedStyle(document.documentElement).filter), /invert/);
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await darkened(page), false);
});

test("the popup opens while the page is stuck", async () => {
  const page = await open("https://stuck.com/stuck");
  const popup = await open(`chrome-extension://${id}/popup.html`);
  await page.bringToFront();
  await sleep(1500);
  const start = Date.now();
  await popup.reload();
  await popup.waitForSelector("#site-view", { timeout: 3000 });
  assert.ok(Date.now() - start < 3000);
  assert.match(await popup.innerText("#dark-status"), /Waiting for the page/);
  await popup.waitForFunction(() => document.querySelector("#dark-status").textContent === "On", null, { timeout: 8000 });
  await popup.close();
});

test("photos in backgrounds keep their colors", async () => {
  const page = await open("https://a.site.com/photos");
  assert.equal(await darkened(page), true);
  const { body, ...rest } = await page.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll("body, div")].map((el) => {
      const css = getComputedStyle(el);
      return [el.className || "body", `${css.backgroundImage} ${css.filter} ${css.getPropertyValue("--cu-on").trim()}`];
    })));
  assert.match(body, /^linear-gradient.*photo\.png/); // dimmed, as text on it goes light
  const plain = (file, on) => `url("https://a.site.com/${file}") none ${on}`;
  assert.deepEqual(rest, {
    cover: plain("photo.png", "kept"), avatar: plain("face.jpg", "kept"), icon: plain("photo.png", "changed"),
    side: plain("photo.png", "changed"), texture: plain("texture.png", "changed"), pseudo: "none none kept",
  });
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("img")).filter), "none");
  // Once settled, nothing keeps changing.
  await page.evaluate(() => {
    window.changes = 0;
    new MutationObserver((c) => (window.changes += c.length)).observe(document, { attributes: true, subtree: true });
  });
  await sleep(1200);
  assert.equal(await page.evaluate(() => window.changes), 0);
});

test("maps go dark, except satellite photos", async () => {
  const page = await open("https://a.site.com/map");
  assert.equal(await darkened(page), true);
  const inverted = (selector) =>
    page.evaluate((s) => getComputedStyle(document.querySelector(s)).filter !== "none", selector);
  for (const selector of ["#map", ".leaflet-tile", "iframe"]) assert.equal(await inverted(selector), true, selector);
  for (const selector of ["#game", "img:not([class])"]) assert.equal(await inverted(selector), false, selector);

  // Google's own map is on a black box, and can't be told apart from it.
  PAGES["/maps/@1,2,3z"] = PAGES["/map"].replace("<canvas id=map></canvas>", "<div style='background: #000'><canvas id=map></canvas></div>");
  await page.goto("https://www.google.com/maps/@1,2,3z");
  assert.equal(await darkened(page), true);
  assert.equal(await inverted("#map"), true);
  await page.evaluate(() => history.pushState(0, "", "/maps/@1,2,3z/data=!3m1!1e3"));
  await sleep(100);
  assert.equal(await inverted("#map"), false);
});

test("is dark from the first paint", async () => {
  const page = await open("about:blank");
  await page.addInitScript(() =>
    requestAnimationFrame(function first() {
      if (!document.body) return requestAnimationFrame(first);
      // Runs after the extension's own check in the same frame, or one frame later.
      requestAnimationFrame(() => (window.firstColor = getComputedStyle(document.documentElement).backgroundColor));
    }),
  );
  for (const host of ["first-visit.com", "first-visit.com"]) {
    await page.goto(`https://${host}/light`);
    await sleep(300);
    assert.equal(await page.evaluate(() => window.firstColor), "rgb(30, 30, 30)");
  }
});

test("follows the OS theme and the site's own theme switch", async () => {
  const page = await open("https://a.site.com/toggle");
  assert.equal(await darkened(page), true);
  await page.evaluate(() => (document.documentElement.className = "d"));
  assert.equal(await darkened(page), false);
  await page.evaluate(() => (document.documentElement.className = ""));
  assert.equal(await darkened(page), true);
  const popup = await popupFor(page);
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await darkened(page), false);
  assert.match(await popup.innerText("#dark-status"), /system is in light mode/);
  assert.equal(await popup.isVisible("#dark"), false);
  await page.goto("https://a.site.com/light");
  assert.equal(await darkened(page), false);
  await page.emulateMedia({ colorScheme: "dark" });
  assert.equal(await darkened(page), true);
  assert.equal(await popup.innerText("#dark-status"), "On");
  await popup.close();
});

test("popup shows status and switches off the whole domain", async () => {
  const other = await open("https://b.site.com/light");
  const unrelated = await open("https://other.com/light");
  const page = await open("https://a.site.com/light");
  const popup = await popupFor(page);
  assert.match(await popup.innerText("#dark-status"), /^On$/);
  await click(popup, "#dark");
  assert.equal(await darkened(page), false);
  assert.equal(await darkened(other), false);
  assert.equal(await darkened(unrelated), true);
  await page.goto("https://c.site.com/other/path"); // remembered everywhere on the domain
  assert.equal(await darkened(page), false);
  assert.match(await popup.innerText("#dark-status"), /^Off$/);
  assert.equal(await popup.getAttribute("#dark", "aria-checked"), "false");
  await click(popup, '[aria-label="Remove site.com"]'); // from the list in settings
  assert.equal(await darkened(page), true);
});

test("popup doesn't claim credit for sites that are already dark", async () => {
  const page = await open("https://dark.com/oklch-dark");
  const popup = await popupFor(page);
  assert.equal(await popup.innerText("#dark-status"), "Already dark");
  assert.equal(await popup.isVisible("#dark"), false);
  // Unless you say it isn't.
  const other = await open("https://sub.dark.com/oklch-dark");
  await page.bringToFront();
  await click(popup, "#dark-force");
  await click(popup, "#dark-choices button"); // all of dark.com
  assert.equal(await darkened(page), true);
  assert.equal(await darkened(other), true);
  assert.equal(await popup.innerText("#dark-status"), "On");
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await darkened(page), false);
  await page.emulateMedia({ colorScheme: "dark" });
  assert.equal(await darkened(page), true);
  await click(popup, "#dark");
  assert.equal(await darkened(page), false);
  assert.equal(await popup.innerText("#dark-status"), "Already dark");
  await popup.close();
});

test("handles a domain where only some parts are already dark, like Google", async () => {
  PAGES["/search"] = PAGES["/meta"];
  PAGES["/maps/place"] = PAGES["/light"];
  PAGES["/panel"] = PAGES["/oklch-dark"];
  const page = await open("about:blank");
  // Records whether the page was darkened at any moment, however briefly.
  await page.addInitScript(() => {
    window.seenDark = new Set();
    requestAnimationFrame(function look() {
      if (document.body) window.seenDark.add(getComputedStyle(document.documentElement).backgroundColor === "rgb(30, 30, 30)");
      requestAnimationFrame(look);
    });
  });
  const history = () => page.evaluate(() => [...window.seenDark]);
  for (let i = 0; i < 2; i++) {
    await page.goto("https://www.mixed.com/search");
    assert.equal(await darkened(page), false);
    assert.deepEqual(await history(), [false]);
    await page.goto("https://www.mixed.com/maps/place");
    assert.equal(await darkened(page), true);
    assert.equal((await history()).at(-1), true);
  }
  // Darkening one part anyway leaves the part that really is dark alone.
  await page.goto("https://www.mixed.com/panel");
  const popup = await popupFor(page);
  await click(popup, "#dark-force");
  await click(popup, '#dark-choices [value="*.mixed.com/panel/*"]');
  assert.equal(await darkened(page), true);
  await page.goto("https://www.mixed.com/search");
  assert.equal(await darkened(page), false);
  await popup.close();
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
    return worker.evaluate(() => chrome.action.getTitle({}));
  };
  assert.equal(await release("v9999.10"), "Version 9999.10 is out");
  assert.match(await popup.innerText("#update"), /^Version 9999\.10 is out/);
  const { version } = await popup.evaluate(() => chrome.runtime.getManifest());
  assert.equal(await release(`v${version}`), "Auto Dark Mode and auto-close");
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
  assert.match(await popup.innerText("#dark-status"), /^On$/);
  await click(popup, "#dark");
  assert.equal(await darkened(light), false);
  assert.equal(kept.isClosed(), false);
  assert.equal(await popup.inputValue("#delay :checked"), "1");
  const { loaded } = await popup.evaluate(() => chrome.storage.session.get("loaded"));
  assert.match(loaded, /\/\/ changed/);
  assert.equal(await closes(await open("https://acme.slack.com/archives/C1")), true);
});
