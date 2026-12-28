// While the OS is in dark mode, darkens every page that isn't already dark. Each
// page is judged on its own, so Google Search can be dark already while Google
// Maps needs darkening. Two choices are saved: "off" for a whole domain, and
// "force", a list of rules for pages wrongly seen as already dark.
(() => {
  const ID = "chrome-utils-dark";
  const key = darkKey(location.hostname);
  // Pages are remembered by section, as one site can hold very different apps.
  const seenKey = () => `seen:${location.hostname}/${location.pathname.split("/")[1]}`;
  const osDark = matchMedia("(prefers-color-scheme: dark)");
  let state; // "active" | "off" | "site-dark" | "forced" | "os-light"
  let seenAt, seen; // what this section was last time: "active" | "site-dark"
  let generation = 0;
  let pending;

  // Invert everything, then invert photos and videos back so they look normal.
  const INVERT = "invert(0.9) hue-rotate(180deg)";
  const RESTORE = "invert(1) hue-rotate(180deg)";
  // Maps go dark with the page, except satellite views. Most are drawn on a
  // <canvas>, which isn't listed here; these are the ones made of images.
  const MAP_FRAME = ':is([src*="/maps/embed"], [src*="maps.google."], [src*="output=embed"][src*="map"], [src*="openstreetmap.org/export"])';
  const MAP_TILE = ':is(.leaflet-tile, .gm-style :not(.gm-style-iw *)):not([src*="satellite" i], [src*="imagery" i], [src*="/kh?"])';
  const mark = (name) => `[${MARK}~="${name}"]`;
  const MEDIA = `:is(img:not(${MAP_TILE}), video, iframe:not(${MAP_FRAME}), embed, object, svg image, ${mark("whole")})`;
  document.getElementById(ID)?.remove(); // left by an older version of this script
  const style = document.createElement("style");
  style.id = ID;
  const layer = (p) => `
    ${mark(`layer-${p}`)}::${p} {
      content: "" !important; display: block !important; position: absolute !important; inset: 0 !important;
      z-index: -1 !important; background: inherit !important; background-color: transparent !important;
      border-radius: inherit !important; pointer-events: none !important;
      /* Dimmed, so that text on top stays readable. */
      filter: brightness(0.6) ${RESTORE} !important;
    }
    ${mark(p)}::${p} { filter: brightness(0.6) ${RESTORE} !important; }
    :is(html, body)${mark(`layer-${p}`)}::${p} { min-height: 100vh !important; }
    ${mark("fixed")}${mark(`layer-${p}`)}::${p} { position: fixed !important; }
    ${mark("whole")} ${mark(p)}::${p}, ${mark("whole")} ${mark(`layer-${p}`)}::${p} { filter: none !important; }
  `;
  style.textContent = `
    html { filter: ${INVERT} !important; background-color: #fff !important; scrollbar-color: #6b6b6b #1a1a1a; }
    body { scrollbar-color: auto; }
    ${MEDIA} { filter: ${RESTORE} !important; }
    html[data-chrome-utils-photo-map] canvas { filter: ${RESTORE} !important; }
    ${mark("layer")} { isolation: isolate !important; }
    ${mark("static")} { position: relative !important; }
    ${layer("before")}
    ${layer("after")}
    /* Already restored along with the element around it. */
    ${mark("whole")} ${MEDIA} { filter: none !important; }
    /* Dialogs and popovers are drawn outside <html>, so its filter misses them. */
    :is(:modal, :popover-open):not(:fullscreen, chrome-utils-toast) { filter: ${INVERT} !important; }
    /* So is a full-screen video or player, which should look normal. */
    ${MEDIA}:fullscreen, :fullscreen:not(html) ${MEDIA} { filter: none !important; }
  `;

  const images = watchImages();
  // Google Maps says in its URL when it shows satellite photos or Street View.
  const markPhotoMap = () => document.documentElement.toggleAttribute(
    "data-chrome-utils-photo-map",
    /\/maps\b.*(!1e3\b|,3a,)/.test(location.pathname),
  );

  // With no background set, the browser's own canvas shows through. While the
  // OS is dark, it is dark if the page opts in with color-scheme (via CSS or a
  // meta tag).
  function canvasIsLight() {
    // On short pages, <body>'s background covers the canvas below it too.
    const body = document.body && luminance(getComputedStyle(document.body).backgroundColor);
    if (typeof body === "number") return body > 0.5;
    const css = getComputedStyle(document.documentElement).colorScheme;
    const meta = document.querySelector('meta[name="color-scheme"]')?.content ?? "";
    return !(css === "normal" ? meta : css).includes("dark");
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

  function darken() {
    document.documentElement.append(style);
    markPhotoMap();
    images.start();
  }

  async function update() {
    const mine = ++generation;
    const { [key]: choice, force } = await chrome.storage.local.get({ [key]: null, force: [] });
    if (mine !== generation) return; // a newer check has started
    style.remove(); // measure the page's own colors, not ours
    if (!osDark.matches) state = "os-light";
    else if (pageIsLight()) state = choice === "off" ? "off" : "active";
    else state = choice !== "off" && force.some((r) => matches(r, location.href)) ? "forced" : "site-dark";
    if (state === "active" || state === "forced") darken();
    else images.stop();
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
    requestAnimationFrame(function first() {
      if (skip || state) return;
      if (!document.body) requestAnimationFrame(first);
      else if (pageIsLight()) darken();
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
    if (!off && (forced || seen === "active")) darken();
    else if (skip) {
      style.remove();
      images.stop();
    }
  }

  osDark.addEventListener("change", () => { update(); updateSoon(); });
  navigation.addEventListener("currententrychange", () => {
    markPhotoMap();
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
