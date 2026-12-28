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
  @property --cu-said { syntax: "*"; inherits: false; }
  @property --cu-was-image { syntax: "*"; inherits: false; }
  ${[...ROLES.keys(), "background"].map((name) => `@property --cu-${name} { syntax: "*"; inherits: false; }`).join("\n")}
  :root { ${FORMULA_VARS} color-scheme: dark !important; }
  :where(:root) { ${CHANGED.replaceAll("!", "")} fill: ${lightInk}; }
  :where(:root:not([${FIX}~="page"])) { background-color: ${white}; }
  :where(mark) { background-color: #5a4800; color: ${lightInk}; }
  :where(dialog) { border-color: #666; }
  :where(dialog, [popover]:not(${TOAST})) { background-color: ${white}; ${CHANGED.replaceAll("!", "")} }
`;

// Inverts the whole page, and pictures back. Not pretty, but it costs nothing.
const INVERTED_CSS = `
  :root { ${INVERT} background-color: #fff !important; }
  :is(img, video, iframe, embed, object, svg image):not(${MAP_TILE}, ${MAP_FRAME}) { filter: invert(1) hue-rotate(180deg) !important; }
  :is(:modal, :popover-open):not(:fullscreen, ${TOAST}) { ${INVERT} }
`;
class TooSlow extends Error {}
const BLACK = readColor("#000");
const SURFACE = readColor(white);

const ours = new WeakSet();
function newSheet(css, options) {
  const sheet = new CSSStyleSheet(options);
  sheet.replaceSync(`${MARKER}{}\n${css}\n${MARKER}{}`);
  ours.add(sheet);
  return sheet;
}
// Something odd in a page's CSS could swallow all that follows it in ours.
const isWhole = (sheet) => sheet.cssRules.length > 1 && sheet.cssRules[sheet.cssRules.length - 1].selectorText === MARKER;
const isOurs = (sheet) => ours.has(sheet) || sheet.cssRules[0]?.selectorText === MARKER; // or an older copy of this script's

function createTheme() {
  const base = newSheet(BASE_CSS);
  const attributes = newSheet(""); // for fill="#000" and so on
  const fixes = newSheet(""); // for elements with the FIX attribute
  const withoutTransitions = newSheet("*, ::before, ::after { transition: none !important; }");
  const cover = newSheet("body { opacity: 0 !important; transition: none !important; }");

  const inverted = newSheet(INVERTED_CSS);

  let active = false;
  let simple = false; // inverting the page instead
  let scheduled = false;
  let coverUntil = 0;
  const roots = new Set(); // the document and shadow roots
  const queue = new Set(); // elements to look at
  const deepQueue = new Set(); // the same, with everything inside
  const toCheck = new Set(); // elements whose colors are in place, to look at next
  const toFinish = new Set(); // and then for their text, or if they are pictures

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
      await sheet.replace(keepShorthands(text).replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/gi, (_, link, media) => {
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

  // Some rules can only be understood from the text of the file; see sheets.js.
  const sources = new WeakMap(); // style sheet -> { rules, base, imports }, from its text
  const triedSources = new WeakSet();
  function readSource(sheet) {
    if (triedSources.has(sheet)) return false;
    if (sheet.href) {
      if (!/^https?:/.test(sheet.href)) return false;
      if (!fetched.has(sheet.href)) fetchSheet(sheet.href);
      const found = fetched.get(sheet.href);
      if (!found) return false; // not yet
      triedSources.add(sheet);
      if (found.sheet.cssRules.length + found.imports.length !== sheet.cssRules.length) return false; // changed since
      sources.set(sheet, { rules: found.sheet.cssRules, base: sheet.href, imports: found.imports, count: sheet.cssRules.length });
      return true;
    }
    triedSources.add(sheet);
    const text = sheet.ownerNode?.localName === "style" ? sheet.ownerNode.textContent : "";
    const copy = new CSSStyleSheet();
    copy.replaceSync(keepShorthands(text));
    if (!text || copy.cssRules.length !== sheet.cssRules.length) return false;
    sources.set(sheet, { rules: copy.cssRules, base: document.baseURI, count: copy.cssRules.length });
    return true;
  }

  // The rules in a sheet as { rules, base }, or null if they aren't known yet.
  function readRules(sheet, parentBase) {
    const url = sheet.href ?? parentBase;
    if (sources.has(sheet)) return sources.get(sheet);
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
  const defined = new Map(); // the values seen in rules, a few for each variable
  function define(name, value) {
    if (!defined.has(name)) defined.set(name, new Set());
    if (defined.get(name).size < 8) defined.get(name).add(value);
  }
  const valuesOf = (name) => defined.get(name);
  // What a variable is on the page as a whole, or else somewhere on it. That can
  // be wrong for a particular element, and fixFor() then corrects the result.
  function lookup(name) {
    if (!variables.has(name)) variables.set(name, rootStyle.getPropertyValue(name).trim());
    return variables.get(name) || [...(defined.get(name) ?? [])].at(-1);
  }

  function build(source, from, notes, strict = false) {
    const importRules = (rule) => {
      if (!rule.styleSheet) notes.waiting = true;
      if (!rule.styleSheet) return null;
      const found = readRules(rule.styleSheet, source.base);
      if (!found) notes.waiting = true;
      return found && [found.rules, found.base];
    };
    let css = "";
    for (const { url, media } of source.imports ?? []) {
      if (notes.inside.includes(url)) continue; // files that import each other
      const found = fetched.get(url);
      if (!found) {
        notes.waiting = true;
        continue;
      }
      notes.inside.push(url);
      const inside = build({ rules: found.sheet.cssRules, base: url, imports: found.imports }, 0, notes, strict);
      notes.inside.pop();
      css += media ? `@media ${media}{${inside}}` : inside;
    }
    const rules = from ? Array.from(source.rules).slice(from) : source.rules;
    return css + darkRules(rules, { lookup, define, valuesOf, onRule: checkTime, onHidden: () => (notes.hidden = true), base: source.base, importRules, strict });
  }

  // Our version of one of the page's sheets. Sites that write their CSS in
  // JavaScript keep adding rules at the end, so only those are read again.
  let changed = false;
  let rebuilt = false;
  function versionOf(sheet) {
    const known = built.get(sheet);
    const source = readRules(sheet, document.baseURI);
    if (!source) return null;
    const { rules } = source;
    const count = rules.length;
    if (sources.has(sheet) && sheet.cssRules.length !== source.count) sources.delete(sheet); // the page changed it
    if (known && known.disabled === sheet.disabled && !(known.waiting && arrived !== known.arrived)) {
      if (known.count === count && known.last === rules[count - 1] && known.first === rules[0]) return known.sheet;
      if (count > known.count && known.count && known.first === rules[0] && known.last === rules[known.count - 1]) {
        let added = newSheet(build(source, known.count, known));
        if (!isWhole(added)) added = newSheet(build(source, known.count, known, true));
        for (const rule of Array.from(added.cssRules).slice(1, -1)) known.sheet.insertRule(rule.cssText, known.sheet.cssRules.length);
        Object.assign(known, { count, last: rules[count - 1] });
        rescanSoon();
        return known.sheet;
      }
    }
    const notes = { count, first: rules[0], last: rules[count - 1], disabled: sheet.disabled, arrived, inside: [] };
    let from = source;
    let css = build(from, 0, notes);
    if (notes.hidden && !sources.has(sheet)) {
      if (readSource(sheet)) {
        from = sources.get(sheet);
        css = build(from, 0, notes);
        Object.assign(notes, { count: from.rules.length, first: from.rules[0], last: from.rules[from.rules.length - 1] });
      } else if (fetched.get(sheet.href) === null) notes.waiting = true;
    }
    const options = { media: sheet.media.mediaText, disabled: sheet.disabled };
    notes.sheet = css ? newSheet(css, options) : null;
    if (css && !isWhole(notes.sheet)) notes.sheet = newSheet(build(from, 0, notes, true), options);
    built.set(sheet, notes);
    changed = rebuilt = true;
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

  const FIX_ATTRIBUTES = { fill: "ink", stroke: "ink", "stop-color": "ink", color: "text", text: "text", link: "text", bgcolor: "surface" };
  const seenAttributes = new Set();
  function readAttributes(el) {
    for (const name in FIX_ATTRIBUTES) {
      const value = el.getAttribute(name);
      if (!value || value.length > 60 || seenAttributes.has(name + value)) continue;
      seenAttributes.add(name + value);
      const property = { bgcolor: "background-color", text: "color", link: "color" }[name] ?? name;
      if (/^(var\(|url\()/.test(value) || !CSS.supports(property, value)) continue;
      scratch.cssText = `${property}: ${value}`;
      const css = darkStyle(scratch, { lookup, base: document.baseURI });
      const inside = name === "link" ? " :any-link" : "";
      attributes.insertRule(`:where([${name}="${CSS.escape(value)}"]${inside}) {${css}}`, attributes.cssRules.length);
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
  const parts = new WeakMap(); // element -> [for its style attribute, for its colors, for being behind a picture, for unreadable text]
  function setFix(el, index, css) {
    const now = parts.get(el) ?? ["", "", "", ""];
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

  // Some fixes hide what they were for, so they stay until something changes.
  function forget(el) {
    const [, fix, , text] = parts.get(el) ?? [];
    if (fix?.startsWith(TEXTURE) || fix?.startsWith(LEFTOVER)) setFix(el, 1, "");
    if (text) setFix(el, 3, "");
  }

  const important = (css) => css.replaceAll("!", " !important");
  const isKept = (css) => css.getPropertyValue("--cu-on").trim() === "kept";
  const said = (css) => css.getPropertyValue("--cu-said").trim();
  // Canvases can be anything. Maps, charts and documents are light, and are
  // inverted. One that is already dark, like a game, is left as it is. Most maps
  // can't be read, and come out empty or plain black. Those count as light,
  // unless they are on something dark.
  const MAP_CANVAS = ".mapboxgl-canvas, .maplibregl-canvas, .gm-style canvas, .ol-viewport canvas, .esri-view canvas";
  const isMap = (canvas) => canvas.matches(MAP_CANVAS) || (/(^|\.)google\.[a-z.]+$/.test(location.hostname) && /^\/maps\b/.test(location.pathname));
  function canvasFix(canvas, css) {
    if (showsPhotoMap()) return "";
    if (isMap(canvas)) return INVERT;
    if (isKept(css)) return "";
    try {
      const l = averageLuminance(canvas);
      return l && l < 0.4 ? "" : INVERT;
    } catch {
      return INVERT; // empty, or holds another site's images
    }
  }

  // Black text or a dark logo on a see-through background would disappear.
  const drawings = new Map(); // image URL -> whether it is one, or null while checking
  function isDarkLogo(img) {
    const url = img.currentSrc;
    if (!img.complete || !img.naturalWidth || !url) return false;
    if (!drawings.has(url)) {
      drawings.set(url, null);
      try {
        drawings.set(url, isDarkDrawing(img));
      } catch {
        if (!/\.(jpe?g|avif)\b/i.test(url)) {
          readImage(url).then((copy) => {
            drawings.set(url, !!copy && isDarkDrawing(copy));
            if (drawings.get(url) && active) add(img);
          });
        }
      }
    }
    return drawings.get(url) === true;
  }

  // Pages can't look into images from other sites, so ask background.js.
  let requestsLeft = 80; // per page
  async function readImage(url) {
    const load = async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      pixelsOf(image, 1, 1); // throws if that isn't allowed
      return image;
    };
    try {
      return await load(url);
    } catch {
      if (!/^https?:/.test(url) || requestsLeft-- <= 0) return null;
    }
    const data = await chrome.runtime.sendMessage({ readImage: url }).catch(() => null);
    return data ? load(data).catch(() => null) : null;
  }

  // A light texture or gradient made of an image. A CSS gradient with the same
  // colors, darkened, takes its place.
  const TEXTURE = "--cu-texture: 1;";
  const textures = new Map(); // image URL -> CSS, or null while loading or if it isn't one
  function textureFix(el, css, width, height) {
    const before = parts.get(el)?.[1] ?? "";
    if (before.startsWith(TEXTURE)) return before;
    const url = /^url\("([^"]*)"\)$/.exec(css.backgroundImage)?.[1];
    if (!url || width * height < 2000) return "";
    if (!textures.has(url)) {
      textures.set(url, null);
      readImage(url).then((image) => {
        textures.set(url, image && describeTexture(image));
        if (textures.get(url) && active) add(el);
      });
    }
    const texture = textures.get(url);
    if (!texture) return "";
    const covers = /repeat/.test(css.backgroundRepeat.replaceAll("no-repeat", "")) || texture.width * texture.height > width * height * 0.6;
    if (!covers) return "";
    const size = css.backgroundSize === "auto" ? ` background-size: ${texture.width}px ${texture.height}px !important;` : "";
    return `${TEXTURE} background-image: ${texture.image} !important;${size} ${important(CHANGED)}`;
  }

  const isPicture = (el) => /^(img|canvas|iframe)$/.test(el.localName);
  function pictureFix(el) {
    const name = el.localName;
    if (name === "iframe") return el.matches(MAP_FRAME) ? INVERT : "";
    const css = getComputedStyle(el);
    if (name === "canvas") return canvasFix(el, css);
    return el.matches(MAP_TILE) || (!isKept(css) && isDarkLogo(el)) ? INVERT : "";
  }

  function fixFor(el) {
    if (el instanceof SVGElement) return el.localName === "rect" ? backdropFix(el) : "";
    const css = getComputedStyle(el);

    const isPage = el === document.documentElement || el === document.body;
    const { offsetWidth: width, offsetHeight: height } = el;
    const photo = photos.find(el, css, width, height, isPage);
    if (photo === "keep") return important(KEPT);
    if (photo) return photo; // a page-sized one, dimmed

    const texture = css.maskImage !== "none" ? "" : textureFix(el, css, width, height);
    if (texture) return texture;

    const image = css.backgroundImage;
    const color = css.getPropertyValue("--cu-was");
    const was = readColor(color);
    if (/\btext\b/.test(css.backgroundClip) && image !== "none") return `${important(INHERITED)} --cu-surface: ${FORMULAS.text} !important;`;
    if (image.includes("gradient(") && !isPage) return gradientFix(css);
    if (isPage || css.maskImage !== "none") return "";
    const leftover = was?.alpha >= 0.5 ? "" : leftoverFix(el, css, image);
    if (leftover) return leftover;
    if (!was || was.alpha < 0.5) {
      // Something see-through is like what it is on.
      return image === "none" && /^(kept|changed)$/.test(said(css)) ? important(INHERITED) : "";
    }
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
    const fix = said(css) === (kept ? "kept" : "changed") ? "" : important(kept ? KEPT : CHANGED);
    // A black button would hardly show on a dark page.
    const { r, g, b } = was;
    const isBlack = Math.max(r, g, b) < 72 && Math.max(r, g, b) - Math.min(r, g, b) < 24;
    if (!isBlack || height > 64 || width > 400 || !el.parentElement || isKept(getComputedStyle(el.parentElement))) return fix;
    return `${fix} background-color: rgb(${[r, g, b].map((v) => Math.round(56 + v * 0.35)).join(", ")}) !important;`;
  }

  // Light backgrounds that got past everything else.
  function leftoverFix(el, css, image) {
    const before = parts.get(el)?.[1] ?? "";
    if (before.startsWith(LEFTOVER)) return before;
    const now = readColor(css.backgroundColor);
    if (image !== "none" || !(now?.alpha >= 0.5) || contrast(now, BLACK) < 6 || staysAsIs(css.backgroundColor)) return "";
    const { r, g, b, alpha } = now;
    return `${LEFTOVER} background-color: ${mapColor(`rgba(${r}, ${g}, ${b}, ${alpha})`, "surface")} !important; ${important(CHANGED)}`;
  }
  const LEFTOVER = "--cu-leftover: 1;";

  // The last check: whatever the reason, no text that can't be read.
  const surfaces = new Map(); // element -> what shows behind its text, for one flush
  function surfaceOf(el) {
    if (!el) return { color: SURFACE };
    if (surfaces.has(el)) return surfaces.get(el);
    const css = getComputedStyle(el);
    const color = readColor(css.backgroundColor);
    let result;
    if (css.backgroundImage !== "none" || parts.get(el)?.[2]) result = {}; // can't tell
    else if (color?.alpha >= 0.5) result = { el, color };
    else result = surfaceOf(el.parentElement ?? el.getRootNode().host);
    surfaces.set(el, result);
    return result;
  }
  function textFix(el) {
    let hasText = false;
    for (let node = el.firstChild; node && !hasText; node = node.nextSibling) hasText = node.nodeType === 3 && /\S/.test(node.data);
    if (!hasText || el instanceof SVGElement) return "";
    const surface = surfaceOf(el);
    if (!surface.color) return "";
    const isLight = contrast(surface.color, BLACK) > 5;
    const fixed = parts.get(el)?.[3]; // stays for as long as it suits the surface
    if (fixed) return fixed.startsWith("color: #1a1a1a") === isLight ? fixed : "";
    const { color } = getComputedStyle(el);
    const c = readColor(color);
    if (!c || c.alpha < 0.2 || contrast(c, surface.color) >= 2.5) return "";
    if (!isLight) return contrast(c, BLACK) < 5 ? `color: ${mapColor(color, "text")} !important;` : "";
    // On something light, only text that nobody gave a color, so it went light.
    const around = surface.el?.parentElement && getComputedStyle(surface.el.parentElement);
    return around?.color === color && !isKept(around) ? "color: #1a1a1a !important;" : "";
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
    return said(css) === (kept ? "kept" : "changed") ? "" : important(kept ? KEPT : CHANGED);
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
    (deep ? deepQueue : queue).add(el);
    schedule();
  }
  // Adds everything inside those in deepQueue, once, however many of them overlap.
  function expandQueue() {
    for (const el of deepQueue) {
      let outer = el.parentElement;
      while (outer && !deepQueue.has(outer)) outer = outer.parentElement;
      if (outer || !el.isConnected) continue;
      queue.add(el);
      for (const child of el.getElementsByTagName("*")) queue.add(child);
    }
    deepQueue.clear();
  }

  // Updates run right before a paint, so changes never show up light. A page
  // comes first though: after a slow update, the next one waits long enough for
  // all of them together to take at most a fifth of the time.
  let lastEnd = 0;
  let lastCost = 0;
  const waitLeft = () => (lastCost < 8 ? 0 : lastEnd + lastCost * 4 - performance.now());
  function schedule() {
    if (scheduled || !active) return;
    scheduled = true;
    const wait = waitLeft();
    if (wait <= 0) requestAnimationFrame(flush);
    else setTimeout(() => requestAnimationFrame(flush), wait);
  }

  // For new rules, which can also be about elements that were already there.
  let rescan;
  function rescanSoon() {
    clearTimeout(rescan);
    rescan = setTimeout(() => {
      for (const root of roots) for (const el of root.children) add(el, true);
    }, 500);
  }

  // Style sheets so large that they would freeze the page get the simple version.
  let deadline = 0;
  function checkTime() {
    if (performance.now() > deadline) throw new TooSlow();
  }

  function addRoot(root) {
    if (roots.has(root)) return;
    roots.add(root);
    observer.observe(root, {
      subtree: true, childList: true, attributes: true, characterData: true,
      attributeFilter: ["class", "style", "fill", "stroke", "stop-color", "bgcolor", "color", "media", "disabled", "rel", "src"],
    });
    for (const el of root.children) deepQueue.add(el);
  }

  function flush() {
    scheduled = false;
    if (!active) return;
    const start = performance.now();
    try {
      runUpdate(start);
    } catch (error) {
      if (!(error instanceof TooSlow)) throw error;
      stop();
      simple = true;
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, inverted];
    } finally {
      lastEnd = performance.now();
      lastCost = lastEnd - start;
    }
  }

  function runUpdate(start) {
    if (!chrome.runtime?.id) return stop(); // the extension was updated or removed
    if (document.documentElement !== root) watchRoot();
    expandQueue();

    // New elements can bring shadow roots, which can bring more elements.
    for (const el of queue) {
      if (el.localName === TOAST || !el.isConnected) {
        queue.delete(el);
        continue;
      }
      const shadow = el.shadowRoot ?? (el.localName.includes("-") ? chrome.dom.openOrClosedShadowRoot(el) : null);
      if (!shadow || roots.has(shadow)) continue;
      addRoot(shadow);
      expandQueue();
    }

    changed = rebuilt = false;
    variables.clear();
    rootStyle = getComputedStyle(document.documentElement);
    if (coverUntil && !loading && document.body) coverUntil = 0;
    deadline = start + 1000;
    for (const root of roots) {
      if (root !== document && !root.host.isConnected) roots.delete(root);
      else syncSheets(root);
    }
    if (rebuilt) rescanSoon();
    if (changed) skipTransitions();

    for (const el of queue) {
      readAttributes(el);
      if (el.style) setFix(el, 0, inlineFix(el));
      toCheck.add(el);
    }
    queue.clear();
    checkPage();

    // Read everything first and write after, so the page is laid out only once.
    // If there is a lot to go through, the rest is for next time.
    const found = [];
    const covered = [];
    const until = performance.now() + 100;
    for (const el of toCheck) {
      if (performance.now() > until) break;
      toCheck.delete(el);
      found.push([el, isPicture(el) ? null : fixFor(el)]);
      if (/^(img|video)$/.test(el.localName)) covered.push(...behind(el));
    }
    for (const [el, css] of found) if (css !== null) setFix(el, 1, css);
    for (const el of covered) setFix(el, 2, important(KEPT));

    // Pictures and text depend on what the elements above turned into. That is
    // slow to find out on a large page, so it gets a turn of its own.
    if (found.length > 1000 || toCheck.size) {
      for (const [el] of found) toFinish.add(el);
    } else finish([...toFinish, ...found.map(([el]) => el)]);
    if (toCheck.size || toFinish.size) schedule();
  }

  function finish(elements) {
    toFinish.clear();
    surfaces.clear();
    const found = [];
    const until = performance.now() + 100;
    for (const el of elements) {
      if (!el.isConnected) continue;
      if (performance.now() > until) toFinish.add(el);
      else found.push(isPicture(el) ? [el, 1, pictureFix(el)] : [el, 3, textFix(el)]);
    }
    for (const [el, index, css] of found) setFix(el, index, css);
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
        if (attributeName === "class") forget(target);
        if (attributeName !== "style" || parts.get(target) || HAS_COLOR.test(target.getAttribute("style") ?? "")) add(target, attributeName === "class");
      } else if (type === "childList") for (const node of addedNodes) if (node instanceof Element) add(node, true);
    }
    schedule();
  });

  // While the page loads, look before every paint, so nothing shows up light.
  function whileLoading() {
    if (!active) return;
    if (waitLeft() <= 0) flush();
    if (!active) return;
    if (document.readyState !== "complete" || coverUntil > performance.now()) requestAnimationFrame(whileLoading);
    else {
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
    if (active || simple) return;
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
    if (simple) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== inverted);
    simple = false;
    if (!active) return;
    active = false;
    observer.disconnect();
    document.removeEventListener("load", onLoad, true);
    for (const root of roots) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => !isOurs(sheet));
    roots.clear();
    for (const set of [queue, deepQueue, toCheck, toFinish]) set.clear();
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
