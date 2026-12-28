// Turns the colors of a light page into a dark palette, by what each color is
// for. This file only deals with colors and CSS text; theme.js applies it.
//
// Light mode's logic is kept: a card that is lighter than the page stays
// lighter, muted text stays muted, and a brand color stays itself where it can.
//
//   surface  Backgrounds. White becomes dark gray and the light grays around it
//            slightly darker, in the same order. Tints keep their hue. Colors
//            that are already dark or vivid enough are left exactly as they are.
//   text     Dark becomes light, and grays keep their order of importance.
//   line     Borders and dividers: subtle stays subtle, strong stays strong.
//   ink      Icons and small shapes: like text, but colored ones keep their color.
//
// The formulas are CSS, so the browser can also apply them to colors that are
// only known on the page, such as var(--brand). They use OKLAB, where equal steps
// look equal: l is the original lightness (0 to 1), a and b its hue, and C how
// colorful it is (0 for gray, about 0.2 for a vivid blue).
const C = "hypot(a, b)";
const above = (condition) => `clamp(0, (${condition}) * 500, 1)`; // 1 if positive, else 0
const isWhite = above(`l - .93 - 2 * ${C}`);
const isVivid = above(`${C} - .105 - .25 * max(0, l - .75)`);
const faded = "(.93 - .52 * max(0, l - .25))"; // black .93, mid gray .75, light gray .6
const lightSurface = `(.165 + 1.17 * (l - .94)) * ${above("l - .937")}`; // white .235
const midSurface = `(.659 - .4 * l) * (1 - ${above("l - .937")})`;
const tint = (scale) => `calc(a * ${scale}) calc(b * ${scale}) / alpha`;
const paleTint = `(1 + ${above("l - .6")} * (1 - ${isVivid}) * clamp(-.1, .08 / max(${C}, .001) - 1, .6))`;
const isLightest = above("l - .98");
const inkLightness = `max(l * ${isWhite}, l * min(1, 10 * ${C}), ${faded} - 1.1 * ${C})`;
// A faint dark layer, such as a hover effect, becomes a faint light one.
const isFaint = `${above("alpha - .002")} * ${above(".4 - alpha")} * (1 - ${above("l - .9")})`;
const FORMULAS = {
  // Vivid colors stay as they are, however light.
  surface: `max(${isFaint} * (${inkLightness} - alpha), min(l, ${lightSurface} + ${midSurface} + min(.16, 2.2 * ${C}) + ${isVivid})) ${tint(paleTint)}`,
  // White text is on something dark, such as a photo, so it stays white.
  text: `max(l * ${isWhite}, l * min(1, 6 * ${C}), ${faded} - .3 * ${C}) ${tint(`min(1, .14 / max(${C}, .001))`)}`,
  // White lines are there to blend in with a white surface.
  line: `max(l * ${isVivid}, ${isLightest} * .235 + (1 - ${isLightest}) * (.8 - .5 * l + .3 * ${C})) a b / alpha`,
  ink: `${inkLightness} a b / alpha`,
};
// As variables, so that "oklab(from <color> var(--cu-text))" works.
const FORMULA_VARS = Object.entries(FORMULAS).map(([role, f]) => `--cu-${role}: ${f};`).join(" ");

// --- Reading colors ---

const pixel = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
const pixels = new Map();
// Any CSS color as { r, g, b, alpha }, or null if it isn't one.
function readColor(color) {
  if (pixels.has(color)) return pixels.get(color);
  pixel.fillStyle = "#010203";
  pixel.fillStyle = color;
  let result = null;
  if (pixel.fillStyle !== "#010203") {
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
    result = { r, g, b, alpha: a / 255 };
  }
  if (pixels.size > 5000) pixels.clear();
  pixels.set(color, result);
  return result;
}
// 0 is black, 1 is white, null is see-through.
function luminance(color) {
  const c = readColor(color);
  return !c || c.alpha < 0.5 ? null : (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
}
// How well two opaque colors can be told apart, from 1 to 21.
function contrast(...colors) {
  const [low, high] = colors.map(({ r, g, b }) => {
    const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  }).sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}
const isDark = ({ r, g, b }) => 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
// Clearly a color, rather than white, gray, black or something close to them.
function isColorful(color) {
  const { r, g, b } = readColor(color);
  return Math.max(r, g, b) > 120 && Math.max(r, g, b) - Math.min(r, g, b) > 90;
}

const mapped = new Map();
// The dark version of a color that doesn't depend on the page.
function mapColor(color, role) {
  const id = `${role} ${color}`;
  if (!mapped.has(id)) {
    const { r, g, b, alpha } = readColor(color);
    const to = readColor(`oklab(from rgba(${r}, ${g}, ${b}, ${alpha}) ${FORMULAS[role]})`);
    mapped.set(id, alpha === 1 ? `rgb(${to.r}, ${to.g}, ${to.b})` : `rgba(${to.r}, ${to.g}, ${to.b}, ${+alpha.toFixed(3)})`);
  }
  return mapped.get(id);
}

// Whether a background is fine in dark mode as it is. Everything on it was made
// to be seen on it, so that is then left as it is too.
function staysAsIs(color) {
  const from = readColor(color);
  const to = readColor(mapColor(color, "surface"));
  return ["r", "g", "b"].every((k) => Math.abs(from[k] - to[k]) <= 4);
}

// --- Rewriting CSS values ---

const COLOR_FUNCTION = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\($/i;
// These either mean nothing on their own, or already follow color-scheme.
const KEYWORD = /^(inherit|initial|unset|revert|revert-layer|transparent|currentcolor|none|auto|-webkit-.*|canvas(text)?|(link|visited|active|gray)text|button(face|text|border)|field(text)?|(highlight|selecteditem|mark|accentcolor)(text)?)$/i;
const STRING = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/;
const TOKEN = new RegExp(`url\\(\\s*(?:${STRING.source}|[^)"']*)\\s*\\)|${STRING.source}|#[\\da-f]{3,8}\\b|-?-?[a-z_][\\w-]*\\(?`, "gis");

const namedColors = new Map();
function isColorName(word) {
  if (!namedColors.has(word)) namedColors.set(word, !KEYWORD.test(word) && CSS.supports("color", word));
  return namedColors.get(word);
}
// A single color or variable, even if it isn't known which.
const isSingle = (text) => (COLOR_FUNCTION.test(text.slice(0, text.indexOf("(") + 1)) || /^var\(/i.test(text)) && closing(text, text.indexOf("(") + 1) === text.length;
const isColorValue = (text) => !!text && !/var\(/.test(text) && CSS.supports("color", text.trim());

// The index just after the parenthesis that closes the one before `start`.
function closing(text, start) {
  let depth = 1;
  let quote = "";
  let i = start;
  for (; i < text.length && depth; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
  }
  return Math.min(i, text.length);
}
// Whether every quote and bracket is closed, so that what follows is unaffected.
function isComplete(css) {
  const open = [];
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    const last = open.at(-1);
    if (c === "\\") i++;
    else if (last === '"' || last === "'") {
      if (c === last) open.pop();
    } else if (c === '"' || c === "'") open.push(c);
    else if ("([{".includes(c)) open.push({ "(": ")", "[": "]", "{": "}" }[c]);
    else if (")]}".includes(c) && open.pop() !== c) return false;
  }
  return !open.length;
}

// Calls `onColor` for each color in a CSS value, and `onOther` for each var()
// that isn't one, and puts what they return in its place. `resolve` replaces
// variables with their values, as far as they are known.
function replaceColors(value, resolve, onColor, onOther = (text) => text, onUrl = onOther) {
  let out = "";
  let from = 0;
  TOKEN.lastIndex = 0;
  for (let m; (m = TOKEN.exec(value)); ) {
    const [word] = m;
    let end = TOKEN.lastIndex;
    let replaced;
    if (/^["']/.test(word)) continue;
    if (/^url\(/i.test(word)) replaced = onUrl(word);
    else if (word[0] === "#") replaced = onColor(word);
    else if (COLOR_FUNCTION.test(word) || /^var\($/i.test(word)) {
      end = closing(value, end);
      const text = value.slice(m.index, end);
      const isColor = !/^var/i.test(word) || isColorValue(resolve(text));
      replaced = isColor ? onColor(text) : onOther(text);
    } else if (!word.endsWith("(") && isColorName(word)) replaced = onColor(word);
    else continue;
    out += value.slice(from, m.index) + replaced;
    from = end;
    TOKEN.lastIndex = end; // after the calls above, which may use TOKEN too
  }
  return out + value.slice(from);
}

// The dark version of one color, which may contain variables.
function recolor(color, role) {
  if (KEYWORD.test(color)) return color;
  if (!/var\(|currentcolor|light-dark\(/i.test(color) && readColor(color)) return mapColor(color, role);
  return `oklab(from ${color} var(--cu-${role}))`;
}

// Icons are often drawn by a small SVG written inside the CSS.
function recolorSvgUrl(url) {
  if (!/^url\(\s*["']?data:image\/svg\+xml/i.test(url) || url.length > 20_000) return url;
  let text = url.replace(/^url\(\s*["']?|["']?\s*\)$/gi, "").replace(/\\(["'()])/g, "$1");
  const base64 = /^([^,]*);base64,(.*)$/is.exec(text);
  try {
    text = base64 ? atob(base64[2]) : decodeURIComponent(text.slice(text.indexOf(",") + 1));
  } catch {
    return url;
  }
  let changed = false;
  text = text.replace(/((?:fill|stroke|stop-color)\s*[=:]\s*["']?\s*)(#[\da-f]{3,8}|[a-z]+(?:\([^)]*\))?)/gi, (all, before, color) => {
    if (KEYWORD.test(color) || !readColor(color)) return all;
    changed = true;
    return before + mapColor(color, "ink");
  });
  // Shapes are black unless they say otherwise.
  if (!/fill\s*[=:]/i.test(text)) {
    text = text.replace(/<svg\b/i, `<svg fill="${mapColor("#000", "ink")}"`);
    changed = true;
  }
  return changed ? `url("data:image/svg+xml,${encodeURIComponent(text)}")` : url;
}
