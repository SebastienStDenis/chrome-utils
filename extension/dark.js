// Darkens a page only when the OS is dark AND the page is still light.
// Turning it off is saved per domain, covering every page and subdomain.
(() => {
  const key = darkKey(location.hostname);
  const osDark = matchMedia("(prefers-color-scheme: dark)");
  let state = "os-light"; // "active" | "off" | "os-light" | "site-dark"
  let generation = 0;
  let pending;

  // Invert everything, then invert media back so photos look normal.
  const style = document.createElement("style");
  style.textContent = `
    html { filter: invert(0.9) hue-rotate(180deg) !important; background: #fff !important; }
    img, video, canvas, iframe, embed, object { filter: invert(1) hue-rotate(180deg) !important; }
  `;

  function luminance(color) {
    const [r, g, b, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
    if (r === undefined || a < 0.5) return null; // transparent: look further up
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  // With no background set, the browser's own canvas shows through. It is
  // dark only if the page opts in with color-scheme (via CSS or a meta tag).
  function canvasIsLight() {
    // On short pages, <body>'s background covers the canvas below it too.
    const body = document.body && luminance(getComputedStyle(document.body).backgroundColor);
    if (typeof body === "number") return body > 0.5;
    const css = getComputedStyle(document.documentElement).colorScheme;
    const meta = document.querySelector('meta[name="color-scheme"]')?.content ?? "";
    return !(css + meta).includes("dark");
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
    state = !osDark.matches ? "os-light" : off ? "off" : pageIsLight() ? "active" : "site-dark";
    if (state === "active") document.documentElement.append(style);
    chrome.runtime.sendMessage({ dark: state }).catch(() => {});
  }

  // Wait for theme changes and their color transitions to settle.
  function updateSoon() {
    clearTimeout(pending);
    pending = setTimeout(update, 500);
  }

  osDark.addEventListener("change", () => { update(); updateSoon(); });
  chrome.storage.onChanged.addListener((c) => key in c && update());
  chrome.runtime.onMessage.addListener((m, _, reply) => { if (m === "dark-state") reply(state); });
  addEventListener("load", () => { update(); updateSoon(); });
  addEventListener("DOMContentLoaded", () => {
    update();
    // Sites switch themes by changing a class or attribute on <html> or <body>.
    const observer = new MutationObserver(updateSoon);
    observer.observe(document.documentElement, { attributes: true });
    if (document.body) observer.observe(document.body, { attributes: true });
  });
})();
