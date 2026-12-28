// Applies the dark palette to the page and keeps it up to date. Most of it comes
// from the page's own style sheets, through sheets.js. The rest needs a look at
// the elements: colors in style and SVG attributes, photos, maps, and surfaces
// whose color was only known once the page put it all together.
//
// Nothing on the page changes except one data attribute, on those elements.
const FIX = "data-chrome-utils-dark";
const TOAST = "chrome-utils-toast"; // ours, from closer.js

// Maps are pictures, so they go dark by inverting, except satellite views.
const INVERT = "filter: invert(0.88) hue-rotate(180deg) !important;";
const MAP_FRAME = ':is([src*="/maps/embed"], [src*="maps.google."], [src*="output=embed"][src*="map"], [src*="openstreetmap.org/export"])';
const MAP_TILE = ':is(.leaflet-tile, .gm-style :not(.gm-style-iw *)):not([src*="satellite" i], [src*="imagery" i], [src*="/kh?"])';

const white = mapColor("#fff", "surface");
const lightInk = mapColor("#000", "ink");
const MARKER = "#chrome-utils-dark-sheet"; // the first rule of every sheet we add
const BASE_CSS = `
  @property --cu-was { syntax: "<color>"; inherits: false; initial-value: transparent; }
  @property --cu-was-image { syntax: "*"; inherits: false; }
  ${[...ROLES.keys()].map((name) => `@property --cu-${name} { syntax: "*"; inherits: false; }`).join("\n")}
  :root { ${FORMULA_VARS} color-scheme: dark !important; }
  :where(:root) { ${CHANGED.replaceAll("!", "")} fill: ${lightInk}; }
  :where(:root:not([${FIX}~="page"])) { background-color: ${white}; }
  :where(mark) { background-color: #5a4800; color: ${lightInk}; }
  :where(dialog) { border-color: #666; }
  :where(dialog, [popover]:not(${TOAST})) { background-color: ${white}; ${CHANGED.replaceAll("!", "")} }
`;

const ours = new WeakSet();
function newSheet(css, options) {
  const sheet = new CSSStyleSheet(options);
  sheet.replaceSync(`${MARKER}{}\n${css}`);
  ours.add(sheet);
  return sheet;
}
const isOurs = (sheet) => ours.has(sheet) || sheet.cssRules[0]?.selectorText === MARKER; // or an older copy of this script's

function createTheme() {
  const base = newSheet(BASE_CSS);
  const attributes = newSheet(""); // for fill="#000" and so on
  const fixes = newSheet(""); // for elements with the FIX attribute
  const withoutTransitions = newSheet("*, ::before, ::after { transition: none !important; }");
  const cover = newSheet("body { opacity: 0 !important; transition: none !important; }");

  let active = false;
  let scheduled = false;
  let coverUntil = 0;
  const roots = new Set(); // the document and shadow roots
  const queue = new Set(); // elements to look at

  // --- The page's style sheets ---

  const built = new WeakMap(); // style sheet -> { sheet, count, first, last, waiting }
  const fetched = new Map(); // URL -> rules, or null while loading or if that failed
  let loading = 0;
  let arrived = 0;

  // Chrome hides rules from other sites' files, so ask background.js for them.
  async function fetchSheet(url) {
    fetched.set(url, null);
    loading++;
    const text = await chrome.runtime.sendMessage({ read: url }).catch(() => null);
    if (text) {
      const sheet = new CSSStyleSheet({ baseURL: url });
      // @import isn't allowed here, so those are looked up one by one.
      const imports = [];
      await sheet.replace(text.replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/gi, (_, link, media) => {
        imports.push({ url: new URL(link, url).href, media });
        return "";
      }));
      fetched.set(url, { sheet, imports });
      for (const item of imports) if (!fetched.has(item.url)) fetchSheet(item.url);
    }
    loading--;
    arrived++;
    flush();
  }

  // The rules in a sheet as { rules, base }, or null if they aren't known yet.
  function readRules(sheet, parentBase) {
    const url = sheet.href ?? parentBase;
    try {
      return { rules: sheet.cssRules, base: url };
    } catch {
      if (!fetched.has(sheet.href)) fetchSheet(sheet.href);
      const found = fetched.get(sheet.href);
      return found && { rules: found.sheet.cssRules, base: url, imports: found.imports };
    }
  }

  const variables = new Map();
  let rootStyle;
  const defined = new Map(); // the last value seen in any rule
  const define = (name, value) => defined.set(name, value);
  // What a variable is on the page as a whole, or else somewhere on it. That can
  // be wrong for a particular element, and fixFor() then corrects the result.
  function lookup(name) {
    if (!variables.has(name)) variables.set(name, rootStyle.getPropertyValue(name).trim());
    return variables.get(name) || defined.get(name);
  }

  function build(source, from, notes) {
    const importRules = (rule) => {
      if (!rule.styleSheet) notes.waiting = true;
      if (!rule.styleSheet) return null;
      const found = readRules(rule.styleSheet, source.base);
      if (!found) notes.waiting = true;
      return found && [found.rules, found.base];
    };
    let css = "";
    for (const { url, media } of source.imports ?? []) {
      const found = fetched.get(url);
      if (!found) {
        notes.waiting = true;
        continue;
      }
      const inside = build({ rules: found.sheet.cssRules, base: url, imports: found.imports }, 0, notes);
      css += media ? `@media ${media}{${inside}}` : inside;
    }
    const rules = from ? Array.from(source.rules).slice(from) : source.rules;
    return css + darkRules(rules, { lookup, define, base: source.base, importRules });
  }

  // Our version of one of the page's sheets. Sites that write their CSS in
  // JavaScript keep adding rules at the end, so only those are read again.
  let changed = false;
  function versionOf(sheet) {
    const known = built.get(sheet);
    const source = readRules(sheet, document.baseURI);
    if (!source) return null;
    const { rules } = source;
    const count = rules.length;
    if (known && known.disabled === sheet.disabled && !(known.waiting && arrived !== known.arrived)) {
      if (known.count === count && known.last === rules[count - 1] && known.first === rules[0]) return known.sheet;
      if (count > known.count && known.count && known.first === rules[0] && known.last === rules[known.count - 1]) {
        const added = newSheet(build(source, known.count, known));
        for (const rule of Array.from(added.cssRules).slice(1)) known.sheet.insertRule(rule.cssText, known.sheet.cssRules.length);
        Object.assign(known, { count, last: rules[count - 1] });
        return known.sheet;
      }
    }
    const notes = { count, first: rules[0], last: rules[count - 1], disabled: sheet.disabled, arrived };
    const css = build(source, 0, notes);
    notes.sheet = css ? newSheet(css, { media: sheet.media.mediaText, disabled: sheet.disabled }) : null;
    built.set(sheet, notes);
    changed = true;
    return notes.sheet;
  }

  function syncSheets(root) {
    const adopted = root.adoptedStyleSheets;
    const theirs = adopted.filter((sheet) => !isOurs(sheet));
    const wanted = [
      ...theirs, base, attributes,
      ...[...root.styleSheets, ...theirs].map(versionOf).filter(Boolean),
      fixes,
      ...(coverUntil && root === document ? [cover] : []),
    ];
    if (wanted.length !== adopted.length || wanted.some((sheet, i) => sheet !== adopted[i])) {
      root.adoptedStyleSheets = wanted;
      changed = true;
    }
  }

  // --- Elements ---

  const FIX_ATTRIBUTES = { fill: "ink", stroke: "ink", "stop-color": "ink", color: "text", text: "text", bgcolor: "surface" };
  const seenAttributes = new Set();
  function readAttributes(el) {
    for (const name in FIX_ATTRIBUTES) {
      const value = el.getAttribute(name);
      if (!value || value.length > 60 || seenAttributes.has(name + value)) continue;
      seenAttributes.add(name + value);
      const property = { bgcolor: "background-color", text: "color" }[name] ?? name;
      if (/^(var\(|url\()/.test(value) || !CSS.supports(property, value)) continue;
      scratch.cssText = `${property}: ${value}`;
      const css = darkStyle(scratch, { lookup, base: document.baseURI });
      attributes.insertRule(`:where([${name}="${CSS.escape(value)}"]) {${css}}`, attributes.cssRules.length);
    }
  }
  const scratch = document.createElement("div").style;

  const HAS_COLOR = /color|background|border|shadow|fill|stroke|outline/i;
  const inlineFixes = new Map(); // style attribute -> CSS
  function inlineFix(el) {
    const text = el.getAttribute("style");
    if (!text || !HAS_COLOR.test(text)) return "";
    if (!inlineFixes.has(text)) {
      if (inlineFixes.size > 2000) inlineFixes.clear(); // e.g. colors that are animated
      inlineFixes.set(text, darkStyle(el.style, { lookup, base: document.baseURI, important: true }));
    }
    return inlineFixes.get(text);
  }

  const fixIds = new Map(); // CSS -> number
  const parts = new WeakMap(); // element -> [inline fix, other fix, fix for being behind a picture]
  function setFix(el, index, css) {
    const now = parts.get(el) ?? ["", "", ""];
    if (now[index] === css) return;
    now[index] = css;
    parts.set(el, now);
    const text = now.join("");
    let value = "";
    if (text) {
      if (!fixIds.has(text)) {
        if (fixIds.size > 5000) return;
        fixIds.set(text, fixIds.size + 1);
        fixes.insertRule(`[${FIX}~="${fixIds.size}"] {${text}}`, fixes.cssRules.length);
      }
      value = fixIds.get(text);
    }
    if (el === document.documentElement && pageHasBackground) value = `page ${value}`.trim();
    if (value) el.setAttribute(FIX, value);
    else el.removeAttribute(FIX);
  }

  const important = (css) => css.replaceAll("!", " !important");
  const isKept = (css) => css.getPropertyValue("--cu-on").trim() === "kept";
  // Canvases can be anything. Maps, charts and documents are light, and are
  // inverted. One that is already dark, like a game, is left as it is. Those
  // that can't be read (most WebGL maps) count as light.
  function isDarkPicture(picture) {
    try {
      const l = averageLuminance(picture);
      return l !== null && l < 0.4;
    } catch {
      return false; // empty, or holds another site's images
    }
  }

  // Dark logos on a see-through background would disappear.
  function isDarkLogo(img) {
    if (!img.complete || !img.naturalWidth || img.offsetHeight > 160 || img.offsetWidth > 480) return false;
    try {
      const { coverage, luminance: l } = inspectPicture(img);
      return coverage > 0.01 && coverage < 0.85 && l < 0.35;
    } catch {
      return false;
    }
  }

  function fixFor(el) {
    const name = el.localName;
    if (name === "iframe") return el.matches(MAP_FRAME) ? INVERT : "";
    if (el instanceof SVGElement) return name === "rect" ? backdropFix(el) : "";
    const css = getComputedStyle(el);
    if (name === "canvas") return isKept(css) || isDarkPicture(el) || showsPhotoMap() ? "" : INVERT;
    if (name === "img") return el.matches(MAP_TILE) || (!isKept(css) && isDarkLogo(el)) ? INVERT : "";

    const isPage = el === document.documentElement || el === document.body;
    const { offsetWidth: width, offsetHeight: height } = el;
    const photo = photos.find(el, css, width, height, isPage);
    if (photo === "keep") return important(KEPT);
    if (photo) return photo; // a page-sized one, dimmed

    const image = css.backgroundImage;
    const color = css.getPropertyValue("--cu-was");
    const was = readColor(color);
    if (/\btext\b/.test(css.backgroundClip) && image !== "none") return `${important(INHERITED)} --cu-surface: ${FORMULAS.text} !important;`;
    if (image.includes("gradient(") && !isPage) return gradientFix(css);
    if (!was || was.alpha < 0.5 || isPage || css.maskImage !== "none") return "";
    const kept = staysAsIs(color);
    if (kept && !el.firstChild && width && height && Math.min(width, height) <= 16 && isDark(was)) {
      return `background-color: ${mapColor(color, "ink")} !important;`; // such as a progress bar
    }
    if (!kept && !el.firstChild && width && height) {
      // Thin ones are dividers, and round ones are knobs and dots.
      if (Math.min(width, height) <= 3) return `background-color: ${mapColor(color, "line")} !important;`;
      const round = /%$/.test(css.borderTopLeftRadius) ? parseFloat(css.borderTopLeftRadius) >= 40 : parseFloat(css.borderTopLeftRadius) >= height * 0.4;
      if (round && Math.max(width, height) <= 32 && !parseFloat(css.borderTopWidth)) return `background-color: ${mapColor(color, "ink")} !important;`;
    }
    let fix = kept === isKept(css) ? "" : important(kept ? KEPT : CHANGED);
    const parent = kept && el.parentElement && getComputedStyle(el.parentElement);
    if (!parent || isKept(parent)) return fix;
    const { r, g, b } = was;
    // Text that nobody gave a color went light, which doesn't suit light surfaces.
    if (0.2126 * r + 0.7152 * g + 0.0722 * b > 110) {
      if (css.color === parent.color || css.color === lightInk) fix += "color: #1a1a1a !important;";
    } else if (height <= 64 && width <= 400 && Math.max(r, g, b) < 72 && Math.max(r, g, b) - Math.min(r, g, b) < 24) {
      // A black button would hardly show on a dark page.
      fix += `background-color: rgb(${[r, g, b].map((v) => Math.round(56 + v * 0.35)).join(", ")}) !important;`;
    }
    return fix;
  }

  function gradientFix(css) {
    let was = css.getPropertyValue("--cu-was-image");
    // Variables in it may already hold a formula, as "oklab(from <color> ...)".
    for (let at; (at = was.indexOf("oklab(from ")) >= 0; ) {
      const start = at + 11;
      const [word] = /^[^\s(]+\(?/.exec(was.slice(start));
      const end = word.endsWith("(") ? closing(was, start + word.length) : start + word.length;
      was = was.slice(0, at) + was.slice(start, end) + was.slice(closing(was, at + 6));
    }
    const colors = [];
    replaceColors(was, (text) => text, (color) => {
      colors.push(color);
      return color;
    });
    if (!colors.length || colors.some((color) => !(readColor(color)?.alpha >= 0.5))) return "";
    const kept = colors.every(staysAsIs);
    return kept === isKept(css) ? "" : important(kept ? KEPT : CHANGED);
  }

  // A light shape behind a whole drawing is its background.
  function backdropFix(rect) {
    const svg = rect.ownerSVGElement;
    const fill = rect.getAttribute("fill");
    const color = fill && readColor(fill);
    if (!svg || !color || color.alpha < 0.5 || isDark(color) || !isPale(color)) return "";
    const [box, all] = [rect.getBoundingClientRect(), svg.getBoundingClientRect()];
    if (all.width < 64 || box.width * box.height < all.width * all.height * 0.6) return "";
    return `fill: ${mapColor(fill, "surface")} !important;`;
  }

  // Elements that a picture fills like a background. Text on them stays as designed.
  function behind(picture) {
    const out = [];
    const { offsetWidth: width, offsetHeight: height } = picture;
    if (Math.min(width, height) < 64 || height > innerHeight * 1.25) return out;
    let floats = false;
    for (let el = picture; el && el !== document.body; el = el.parentElement) {
      if (el.offsetWidth * el.offsetHeight > width * height * 1.3) break;
      if (floats) out.push(el);
      floats ||= /absolute|fixed/.test(getComputedStyle(el).position);
    }
    return out;
  }

  const photos = findPhotos((el) => add(el));

  // Google Maps says in its URL when it shows satellite photos or Street View.
  const showsPhotoMap = () => /\/maps\b.*(!1e3\b|,3a,)/.test(location.pathname);

  // With no background, a page is white. Ours is on <html>, but then a color on
  // <body> would no longer spread to the whole window, so only add it if needed.
  let pageHasBackground = false;
  function checkPage() {
    const { body, documentElement: html } = document;
    const now = [html, body].some((el) => {
      if (!el) return false;
      const css = getComputedStyle(el);
      return readColor(css.getPropertyValue("--cu-was"))?.alpha > 0 || css.backgroundImage !== "none";
    });
    if (now === pageHasBackground) return;
    pageHasBackground = now;
    const rest = (html.getAttribute(FIX) ?? "").replace(/^page ?/, "");
    const value = now ? `page ${rest}`.trim() : rest;
    if (value) html.setAttribute(FIX, value);
    else html.removeAttribute(FIX);
  }

  // --- Keeping up with the page ---

  function add(el, deep = false) {
    queue.add(el);
    if (deep) for (const child of el.getElementsByTagName("*")) queue.add(child);
    schedule();
  }
  function schedule() {
    if (scheduled || !active) return;
    scheduled = true;
    requestAnimationFrame(flush); // before the next paint
  }

  function addRoot(root) {
    if (roots.has(root)) return;
    roots.add(root);
    observer.observe(root, {
      subtree: true, childList: true, attributes: true, characterData: true,
      attributeFilter: ["class", "style", "fill", "stroke", "stop-color", "bgcolor", "color", "media", "disabled", "rel", "src"],
    });
    for (const el of root.querySelectorAll("*")) queue.add(el);
  }

  function flush() {
    scheduled = false;
    if (!active) return;
    if (!chrome.runtime?.id) return stop(); // the extension was updated or removed
    if (document.documentElement !== root) watchRoot();

    // New elements can bring shadow roots, which can bring more elements.
    for (const el of queue) {
      if (el.localName === TOAST || !el.isConnected) {
        queue.delete(el);
        continue;
      }
      const shadow = el.shadowRoot ?? (el.localName.includes("-") ? chrome.dom.openOrClosedShadowRoot(el) : null);
      if (shadow) addRoot(shadow);
    }

    changed = false;
    variables.clear();
    rootStyle = getComputedStyle(document.documentElement);
    if (coverUntil && !loading && document.body) coverUntil = 0;
    for (const root of roots) {
      if (root !== document && !root.host.isConnected) roots.delete(root);
      else syncSheets(root);
    }
    if (changed) skipTransitions();

    for (const el of queue) {
      readAttributes(el);
      if (el.style) setFix(el, 0, inlineFix(el));
    }
    checkPage();
    // Read everything first and write after, so the page is laid out only once.
    const found = [];
    const covered = [];
    for (const el of queue) {
      found.push([el, fixFor(el)]);
      if (/^(img|video)$/.test(el.localName)) covered.push(...behind(el));
    }
    queue.clear();
    for (const [el, css] of found) setFix(el, 1, css);
    for (const el of covered) setFix(el, 2, important(KEPT));
  }

  // Or everything that fades between colors would now fade from light to dark.
  function skipTransitions() {
    if (!document.body) return;
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, withoutTransitions];
    void getComputedStyle(document.body).color; // applies the styles
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== withoutTransitions);
  }

  const observer = new MutationObserver((changes) => {
    for (const { type, target, attributeName, addedNodes } of changes) {
      // A class can restyle everything inside, the others rarely do.
      if (type === "attributes") {
        if (attributeName !== "style" || parts.get(target) || HAS_COLOR.test(target.getAttribute("style") ?? "")) add(target, attributeName === "class");
      } else if (type === "childList") for (const node of addedNodes) if (node instanceof Element) add(node, true);
    }
    schedule();
  });

  // While the page loads, look before every paint, so nothing shows up light.
  function whileLoading() {
    if (!active) return;
    flush();
    if (document.readyState !== "complete" || coverUntil > performance.now()) requestAnimationFrame(whileLoading);
    else if (coverUntil) {
      coverUntil = 0;
      schedule();
    }
  }
  function onLoad({ target }) {
    if (!(target instanceof Element)) return;
    if (target.sheet) arrived++; // with its imports
    if (/^(link|style|img)$/.test(target.localName)) add(target);
  }
  // Elements that get their contents later don't say so.
  let checks = 0;
  function checkShadows() {
    if (!active || checks++ > 6) return;
    for (const root of roots) {
      for (const el of root.querySelectorAll("*")) if (el.localName.includes("-") || el.shadowRoot) queue.add(el);
    }
    if (queue.size) schedule();
    setTimeout(checkShadows, 250 * 2 ** checks);
  }

  let root;
  function watchRoot() {
    root = document.documentElement;
    roots.delete(document);
    addRoot(document);
  }

  function start() {
    if (active) return;
    active = true;
    // Until other sites' files are read, a dark page is better than a light one.
    if (document.readyState === "loading") coverUntil = performance.now() + 1000;
    watchRoot();
    document.addEventListener("load", onLoad, true);
    whileLoading();
    checks = 0;
    checkShadows();
  }

  function stop() {
    if (!active) return;
    active = false;
    observer.disconnect();
    document.removeEventListener("load", onLoad, true);
    for (const root of roots) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => !isOurs(sheet));
    roots.clear();
    queue.clear();
  }

  return {
    start,
    stop,
    refresh() {
      if (!active) return;
      for (const el of document.querySelectorAll("canvas")) add(el);
    },
    // The page's own background color for an element.
    backgroundOf: (el) => getComputedStyle(el).getPropertyValue(active ? "--cu-was" : "background-color"),
    colorScheme: () => getComputedStyle(document.documentElement).getPropertyValue(active ? "--cu-scheme" : "color-scheme").trim() || "normal",
  };
}

// Left by an older copy of this script.
document.getElementById("chrome-utils-dark")?.remove();
if (document.adoptedStyleSheets.some(isOurs)) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => !isOurs(sheet));
