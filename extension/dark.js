// Darkens every page that isn't already dark. On by default; turning it off is
// saved per domain, covering every page and subdomain.
(() => {
  const ID = "chrome-utils-dark";
  const key = darkKey(location.hostname);
  const seenKey = `seen:${location.hostname}`;
  let state; // "active" | "off" | "site-dark"
  let seen; // what this site was last time: "active" | "site-dark"
  let generation = 0;
  let pending;

  // Invert everything, then invert media back so photos look normal.
  const INVERT = "invert(0.9) hue-rotate(180deg)";
  const MEDIA = ":is(img, video, canvas, iframe, embed, object, svg image)";
  document.getElementById(ID)?.remove(); // left by an older version of this script
  const style = document.createElement("style");
  style.id = ID;
  style.textContent = `
    html { filter: ${INVERT} !important; background: #fff !important; scrollbar-color: #6b6b6b #1a1a1a; }
    body { scrollbar-color: auto; }
    ${MEDIA} { filter: invert(1) hue-rotate(180deg) !important; }
    /* Dialogs and popovers are drawn outside <html>, so its filter misses them. */
    :is(:modal, :popover-open):not(:fullscreen, chrome-utils-toast) { filter: ${INVERT} !important; }
    /* So is a full-screen video or player, which should look normal. */
    ${MEDIA}:fullscreen, :fullscreen:not(html) ${MEDIA} { filter: none !important; }
  `;

  // Let the browser convert colors, since sites also use oklch(), lab() and so on.
  const canvas = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  function luminance(color) {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    if (a < 128) return null; // transparent: look further up
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  // With no background set, the browser's own canvas shows through. It is dark
  // only if the page opts in with color-scheme (via CSS or a meta tag) and
  // either accepts nothing else or the OS is dark.
  function canvasIsLight() {
    // On short pages, <body>'s background covers the canvas below it too.
    const body = document.body && luminance(getComputedStyle(document.body).backgroundColor);
    if (typeof body === "number") return body > 0.5;
    const css = getComputedStyle(document.documentElement).colorScheme;
    const meta = document.querySelector('meta[name="color-scheme"]')?.content ?? "";
    const scheme = css === "normal" ? meta : css;
    if (!scheme.includes("dark")) return true;
    return scheme.includes("light") && !matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function lightAt(x, y) {
    let el = document.elementFromPoint(innerWidth * x, innerHeight * y);
    for (; el; el = el.parentElement) {
      const l = luminance(getComputedStyle(el).backgroundColor);
      if (l !== null) return l > 0.5;
    }
    return canvasIsLight();
  }

  // Sample what is really on screen, and go with the majority.
  function pageIsLight() {
    const points = [[0.5, 0.5], [0.1, 0.3], [0.9, 0.3], [0.1, 0.9], [0.9, 0.9]];
    return points.filter(([x, y]) => lightAt(x, y)).length >= 3;
  }

  async function update() {
    const mine = ++generation;
    const off = (await chrome.storage.local.get(key))[key] === "off";
    if (mine !== generation) return; // a newer check has started
    style.remove(); // measure the page's own colors, not ours
    state = off ? "off" : pageIsLight() ? "active" : "site-dark";
    if (state === "active") document.documentElement.append(style);
    if (!off && state !== seen) {
      seen = state;
      chrome.storage.session.set({ [seenKey]: seen }).catch(() => {});
    }
    chrome.runtime.sendMessage({ dark: state }).catch(() => {});
  }

  // Wait for theme changes and their color transitions to settle.
  function updateSoon() {
    clearTimeout(pending);
    pending = setTimeout(update, 500);
  }

  function ready() {
    update();
    updateSoon();
    // Sites switch themes by changing a class or attribute on <html> or <body>.
    const observer = new MutationObserver(updateSoon);
    observer.observe(document.documentElement, { attributes: true });
    if (document.body) observer.observe(document.body, { attributes: true });
  }

  // Avoid a white flash while the page loads. Darken right away if this site
  // needed it last time, or else check just before the first paint. That can
  // come before storage answers, so it assumes dark mode is on, as it usually is.
  async function start() {
    let skip = false;
    requestAnimationFrame(function first() {
      if (skip || state) return;
      if (!document.body) requestAnimationFrame(first);
      else if (pageIsLight()) document.documentElement.append(style);
    });
    const [saved, session] = await Promise.all([
      chrome.storage.local.get(key),
      chrome.storage.session.get(seenKey).catch(() => ({})), // not available yet
    ]);
    if (state) return;
    seen = session[seenKey];
    const off = saved[key] === "off";
    skip = off || !!seen;
    if (off || seen === "site-dark") style.remove();
    else if (seen) document.documentElement.append(style);
  }

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { update(); updateSoon(); });
  chrome.storage.onChanged.addListener((c) => key in c && update());
  chrome.runtime.onMessage.addListener((m, _, reply) => { if (m === "dark-state") reply(state); });
  if (document.readyState === "loading") {
    start();
    addEventListener("DOMContentLoaded", ready);
  } else ready();
  addEventListener("load", () => { update(); updateSoon(); });
})();
