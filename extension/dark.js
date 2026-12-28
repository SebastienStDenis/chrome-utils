// While the OS is in dark mode, darkens every page that isn't already dark. Each
// page is judged on its own, so Google Search can be dark already while Google
// Maps needs darkening. Two choices are saved: "off" for a whole domain, and
// "force", a list of rules for pages wrongly seen as already dark.
(() => {
  const key = darkKey(location.hostname);
  // Pages are remembered by section, as one site can hold very different apps.
  const seenKey = () => `seen:${location.hostname}/${location.pathname.split("/")[1]}`;
  const osDark = matchMedia("(prefers-color-scheme: dark)");
  let state; // "active" | "off" | "site-dark" | "forced" | "os-light"
  let seenAt, seen; // what this section was last time: "active" | "site-dark"
  let generation = 0;
  let pending;

  const theme = createTheme();
  // Keeps the window dark while it is still blank, before there is a page to judge.
  const blank = new CSSStyleSheet();
  blank.replaceSync(":root { color-scheme: dark !important; }");
  const fillBlank = () => document.adoptedStyleSheets.push(blank);
  const clearBlank = () => (document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== blank));

  // With no background set, the browser's own canvas shows through. While the
  // OS is dark, it is dark if the page opts in with color-scheme (via CSS or a
  // meta tag).
  function canvasIsLight() {
    // On short pages, <body>'s background covers the canvas below it too.
    const body = document.body && luminance(theme.backgroundOf(document.body));
    if (typeof body === "number") return body > 0.5;
    const css = theme.colorScheme();
    const meta = document.querySelector('meta[name="color-scheme"]')?.content ?? "";
    return !(css === "normal" ? meta : css).includes("dark");
  }

  function lightAt(x, y) {
    let el = document.elementFromPoint(innerWidth * x, innerHeight * y);
    for (; el; el = el.parentElement) {
      const color = theme.backgroundOf(el);
      const l = luminance(color);
      // A bright blue header is the same on light and dark sites, so look behind it.
      if (l !== null && !isColorful(color)) return l > 0.5;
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
    const { [key]: choice, force } = await chrome.storage.local.get({ [key]: null, force: [] });
    if (mine !== generation) return; // a newer check has started
    clearBlank();
    if (!osDark.matches) state = "os-light";
    else if (pageIsLight()) state = choice === "off" ? "off" : "active";
    else state = choice !== "off" && force.some((r) => matches(r, location.href)) ? "forced" : "site-dark";
    if (state === "active" || state === "forced") theme.start();
    else theme.stop();
    if ((state === "active" || state === "site-dark") && (state !== seen || seenKey() !== seenAt)) {
      seen = state;
      seenAt = seenKey();
      chrome.storage.session.set({ [seenAt]: seen }).catch(() => {});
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
    if (!osDark.matches) return;
    let skip = false;
    fillBlank();
    requestAnimationFrame(function first() {
      if (skip || state) return;
      if (!document.body) requestAnimationFrame(first);
      else {
        clearBlank();
        if (pageIsLight()) theme.start();
      }
    });
    const [saved, session] = await Promise.all([
      chrome.storage.local.get({ [key]: null, force: [] }),
      chrome.storage.session.get(seenKey()).catch(() => ({})), // not available yet
    ]);
    if (state) return;
    seenAt = seenKey();
    seen = session[seenAt];
    const off = saved[key] === "off";
    const forced = saved.force.some((r) => matches(r, location.href));
    skip = off || forced || !!seen;
    if (skip) clearBlank();
    if (!off && (forced || seen === "active")) theme.start();
    else if (skip) theme.stop();
  }

  osDark.addEventListener("change", () => { update(); updateSoon(); });
  navigation.addEventListener("currententrychange", () => {
    theme.refresh(); // Maps can switch to satellite photos
    if (seenKey() !== seenAt) updateSoon(); // another part of the site, without a page load
  });
  chrome.storage.onChanged.addListener((c) => (key in c || c.force) && update());
  chrome.runtime.onMessage.addListener((m, _, reply) => { if (m === "dark-state") reply(state); });
  if (document.readyState === "loading") {
    start();
    addEventListener("DOMContentLoaded", ready);
  } else ready();
  addEventListener("load", () => { update(); updateSoon(); });
})();
