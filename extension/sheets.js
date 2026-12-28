// Turns a page's style rules into rules that recolor it: same selectors, same
// order, only the colors. Placed after the page's own, they win or lose against
// each other just as the originals did, so hover effects, media queries and so
// on keep working without knowing anything about the page.
//
// Text and borders depend on what they are on. A surface that is fine as it is,
// such as a dark footer, keeps everything on it as designed. That is passed down
// by --cu-keep: empty where colors are kept, and invalid where they are changed.
// "--x: var(--cu-keep) red; color: var(--x, pink)" is then red or pink.
//
// --cu-on says the same in a way scripts can read, and --cu-said is what the
// rules made of the element itself, which theme.js checks.
const KEPT = "--cu-keep: !; --cu-on: kept!;";
const CHANGED = "--cu-keep: initial!; --cu-on: changed!;";
const INHERITED = "--cu-keep: inherit!; --cu-on: inherit!;";
const SAID = new Map([[KEPT, "kept"], [CHANGED, "changed"], [INHERITED, "nothing"]]);

const SIDES = ["top", "right", "bottom", "left", "block-start", "block-end", "inline-start", "inline-end"];
const ROLES = new Map([
  ["background-color", "surface"], ["background-image", "surface"],
  ["color", "text"], ["-webkit-text-fill-color", "text"], ["-webkit-text-stroke-color", "text"],
  ["text-decoration-color", "text"], ["text-emphasis-color", "text"],
  ...SIDES.map((side) => [`border-${side}-color`, "line"]),
  ["outline-color", "line"], ["column-rule-color", "line"], ["scrollbar-color", "line"],
  ["fill", "ink"], ["stroke", "ink"], ["stop-color", "ink"], ["caret-color", "ink"], ["accent-color", "ink"],
  ["box-shadow", "shadow"], ["text-shadow", "shadow"],
]);
const BACKGROUND_PARTS = ["position-x", "position-y", "size", "repeat", "attachment", "origin", "clip"].map((part) => `background-${part}`);
// Shorthands to look in when one with a var() hides the color itself.
const SHORTHANDS = (name) =>
  name.startsWith("border-") ? [name.slice(0, -6), "border-block", "border-inline", "border-color", "border"] : [name.replace(/-color$/, "")];

// What a background does to the things on it, given its color. If it is more
// than half see-through, what is behind it still decides.
function judge(color) {
  const c = readColor(color);
  if (!c || c.alpha < 0.5) return INHERITED;
  return staysAsIs(color) ? KEPT : CHANGED;
}
// The same for a background that may be a variable. Its value can differ from
// place to place, so with several to go by, only count on what they agree on.
// If unsure, say CHANGED: dark text left on a dark surface is the worst mistake.
function judgeAll(value, resolve, valuesOf) {
  const name = /^var\(\s*(--[^\s,)]+)/.exec(value)?.[1];
  const verdicts = new Set([value, ...(name ? valuesOf?.(name) ?? [] : [])].map((v) => judge(resolve(v))));
  return verdicts.size === 1 ? [...verdicts][0] : verdicts.has(CHANGED) ? CHANGED : INHERITED;
}
const isPale = ({ r, g, b }) => Math.min(r, g, b) > 200;

// Splits at commas, except those inside parentheses.
function splitList(value) {
  const parts = [""];
  let depth = 0;
  for (const c of value) {
    if (c === "(") depth++;
    else if (c === ")") depth--;
    if (c === "," && depth <= 0) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts;
}
function withoutParentheses(text) {
  let out = "";
  let depth = 0;
  for (const c of text) {
    if (c === "(") depth++;
    if (!depth) out += c;
    if (c === ")" && depth) depth--;
  }
  return out;
}

function recolorShadow(value, resolve) {
  let lifted = false;
  const layers = splitList(value).map((layer) => {
    const [, , blur = 0] = (withoutParentheses(layer).replace(/#[\da-f]+/gi, "").match(/-?[\d.]+(px|r?em)?/g) ?? []).map(parseFloat);
    return replaceColors(layer, resolve, (color) => {
      const c = readColor(resolve(color));
      if (!c || !c.alpha) return color;
      if (!blur) return recolor(color, "line"); // drawn as a border
      if (!isDark(c)) return isPale(c) ? recolor(color, "surface") : color;
      lifted ||= blur >= 3 && !/inset/.test(layer);
      return color;
    });
  });
  // Shadows hardly show on dark, so also draw a faint edge.
  if (lifted) layers.push(" 0 0 0 1px rgba(255, 255, 255, 0.09)");
  return layers.join(",");
}

// Rewrites a value with colors among other things. `base` is where relative
// links in it start from.
function recolorValue(value, role, resolve, base) {
  if (role === "shadow") return recolorShadow(value, resolve);
  return replaceColors(
    value,
    resolve,
    // As a formula, which theme.js can swap when a gradient is used as text.
    (color) => (role === "surface" && !KEYWORD.test(color) ? `oklab(from ${color} var(--cu-surface))` : recolor(color, role)),
    undefined,
    (url) => absolute(recolorSvgUrl(url), base),
  );
}
function absolute(url, base) {
  const [, link] = /^url\(\s*["']?(.*?)["']?\s*\)$/is.exec(url) ?? [];
  if (!link || /^(data:|#)/i.test(link)) return url;
  try {
    return `url("${new URL(link, base).href}")`;
  } catch {
    return url;
  }
}

// A shorthand with a variable in it, followed by one of its parts, as in
// "border: 1px solid var(--line); border-left: 0", can't be read back from a
// rule. So keep a copy of it in the text, in a variable of our own.
const SOURCE = "--cu-source-";
const keepShorthands = (css) => css.replace(
  /([;{\s/])(background|outline|text-decoration|column-rule|border(?:-color|(?:-(?:top|right|bottom|left|block|inline))(?:-start|-end)?)?)(\s*:)([^;{}"']*var\([^;{}"']*)/gi,
  (_, before, name, colon, value) => `${before}${SOURCE}${name.toLowerCase()}:${value.replace(/!\s*important/i, "")};${name}${colon}${value}`,
);

// Fills in variables as far as `lookup` knows them. Pages do define variables in
// terms of each other, so one that is already being filled in counts as unknown,
// and the number of steps is limited.
function resolveVars(text, lookup, open = [], steps = { left: 100 }) {
  let out = "";
  let from = 0;
  VAR.lastIndex = 0;
  for (let m; (m = VAR.exec(text)); ) {
    const end = closing(text, VAR.lastIndex);
    const inside = text.slice(VAR.lastIndex, end - 1);
    const comma = inside.indexOf(",");
    const name = (comma < 0 ? inside : inside.slice(0, comma)).trim();
    const fallback = comma < 0 ? "" : inside.slice(comma + 1);
    let value = "";
    if (steps.left-- > 0 && open.length < 10) {
      const known = open.includes(name) ? "" : lookup(name);
      value = known ? resolveVars(known, lookup, [...open, name], steps) : resolveVars(fallback, lookup, open, steps);
    }
    out += text.slice(from, m.index) + value;
    from = end;
    VAR.lastIndex = end; // after the calls above, which use VAR too
  }
  return (out + text.slice(from)).trim();
}
const VAR = /var\(/gi;

// The recoloring for one block of declarations, or "" if it has no colors.
//   plain      without --cu-keep, where variables can't be set
//   important  for style attributes, which are stronger than any rule
function darkStyle(style, { lookup, define, valuesOf, onHidden, base, plain = false, important = false }) {
  const resolve = (text) => resolveVars(text, (name) => style.getPropertyValue(name).trim() || lookup(name));
  let out = "";
  let context = "";
  let strong = "";
  const put = (name, value) => (out += `${name}: ${value}${strong};`);
  function choose(name, value, dark) {
    if (plain || dark === value) return put(name, dark);
    put(`--cu-${name}`, `var(--cu-keep) ${value}`);
    put(name, `var(--cu-${name}, ${dark})`);
  }
  const read = (name) => style.getPropertyValue(name);
  const readShorthand = (name) => read(name) || read(SOURCE + name);
  const isMask = () => !!(read("mask-image") || read("-webkit-mask-image")).replace(/^(none|initial)$/, "");
  const isKnob = () => /^["'\s]+$/.test(read("content")) && (/^([4-9]\d|100)%/.test(read("border-top-left-radius")) || parseFloat(read("border-top-left-radius")) >= 7);
  const isTriangle = () => /^0(px)?$/.test(read("width")) && /^0(px)?$/.test(read("height"));

  function backgroundColor(value) {
    if (/^(none|initial|unset)$/.test(value)) value = "transparent";
    const isShape = isMask() || isKnob(); // rather than something with things on it
    const on = isShape ? INHERITED : judgeAll(value, resolve, valuesOf);
    const dark = recolor(value, isShape ? "ink" : "surface");
    if (on === INHERITED) choose("background-color", value, dark);
    else put("background-color", dark);
    if (plain) return;
    put("--cu-was", value);
    context = [on, strong];
  }
  function backgroundImage(value) {
    const dark = recolorValue(value, "surface", resolve, base);
    const original = replaceColors(value, resolve, (c) => c, undefined, (url) => absolute(url, base));
    const colors = [];
    if (/gradient\(/.test(value)) {
      replaceColors(value, resolve, (color) => {
        colors.push(resolve(color));
        return color;
      });
    }
    const isOpaque = colors.length && colors.every((c) => readColor(c)?.alpha >= 0.5);
    choose("background-image", original, dark);
    if (/gradient\(/.test(value) && !plain) put("--cu-was-image", value);
    if (isOpaque && !plain && !/url\(/.test(value) && !/text/.test(read("background-clip") + read("-webkit-background-clip"))) {
      context = [colors.every(staysAsIs) ? KEPT : CHANGED, strong];
    }
  }
  function one(name, value) {
    const role = ROLES.get(name);
    if (name === "background-color") backgroundColor(value);
    else if (name === "background-image") backgroundImage(value);
    else if (role === "shadow" || name === "scrollbar-color") choose(name, value, recolorValue(value, role, resolve, base));
    else if (/^(fill|stroke)$/.test(name) && /url\(/.test(value)) put(name, value);
    // A border in the color of the surface is part of it, and so are arrows.
    else if (role === "line" && (isTriangle() || value === read("background-color"))) choose(name, value, recolor(value, "surface"));
    else choose(name, value, recolor(value, role));
  }

  const done = new Set();
  for (let i = 0; i < style.length; i++) {
    const name = style[i];
    if (name.startsWith(SOURCE)) continue;
    const isVariable = name.startsWith("--");
    if (!isVariable && !ROLES.has(name) && name !== "all" && name !== "color-scheme") continue;
    strong = important || style.getPropertyPriority(name) ? " !important" : "";
    const value = read(name).trim();
    if (isVariable) {
      define?.(name, value);
      // A plain color is recolored where it is used, which says what it is for.
      // Lists with colors in them can't be, so guess from how they look.
      if (plain || !/#|\(|[a-z]{3}/i.test(value) || KEYWORD.test(value) || isSingle(value) || isColorValue(resolve(value))) continue;
      const role = /gradient\(|%/.test(value) ? "surface" : /\b(solid|dashed|dotted|double)\b/.test(value) ? "line"
        : /^(inset\s+)?(-?[\d.]+(px|r?em)?\s+){2}/.test(value) ? "shadow" : /^[^,]*var\(|^\S+,/.test(value) ? "surface" : null;
      if (!role) continue;
      const dark = recolorValue(value, role, resolve, base);
      if (dark !== value) put(name, dark);
    } else if (name === "color-scheme") {
      if (!plain) put("--cu-scheme", value);
    } else if (name === "all") {
      for (const reset of ROLES.keys()) put(reset, value);
      if (!plain) context = [INHERITED, strong];
    } else if (value) one(name, value);
    else {
      const from = SHORTHANDS(name).find(readShorthand);
      if (!from) onHidden?.();
      if (!from || (done.has(from) && !name.startsWith("border-"))) continue;
      done.add(from);
      const whole = readShorthand(from).trim();
      if (name.startsWith("background")) {
        if (isColorValue(resolve(whole)) || !resolve(whole)) {
          backgroundColor(whole);
          put("background-image", "none");
          done.add("background");
          continue;
        }
        let color = "";
        const dark = replaceColors(whole, resolve, (c) => recolor((color = c), "surface"), undefined, (url) => absolute(url, base));
        choose("background", whole, dark);
        // That includes the parts the rule set after it.
        for (const part of BACKGROUND_PARTS) if (read(part)) put(part, read(part));
        if (color && !/gradient/.test(whole) && !plain) {
          put("--cu-was", color);
          context = [judgeAll(color, resolve, valuesOf), strong];
        }
        continue;
      }
      let color = "";
      replaceColors(whole, resolve, (c) => (color = c), (other) => (/^var\([^,)]*color/i.test(other) && !resolve(other) ? (color = other) : other));
      if (from === "border-color") color = whole.includes(" ") && !isColorValue(resolve(whole)) ? color : whole;
      if (color) one(name, color);
      else if (/var\(/.test(whole) && !done.has(`${from}!`)) {
        done.add(`${from}!`);
        put(from, whole); // recolored inside the variable
      }
    }
  }
  if (context) out += `${context[0]} --cu-said: ${SAID.get(context[0])}!;`.replaceAll("!", context[1]);
  return out;
}

const HEADERS = {
  CSSMediaRule: (r) => `@media ${r.media.mediaText}`,
  CSSSupportsRule: (r) => `@supports ${r.conditionText}`,
  CSSLayerBlockRule: (r) => `@layer ${r.name}`,
};
// The recoloring for a list of rules, as CSS.
//   importRules  returns [rules, base] for an @import, or null if not known yet
function darkRules(rules, options) {
  let out = "";
  for (const rule of rules) {
    options.onRule?.();
    const type = rule.constructor.name;
    if (type === "CSSStyleRule") {
      // These can't have variables of their own.
      const plain = /::(selection|marker|highlight|target-text|spelling|grammar)/.test(rule.selectorText);
      const inside = darkStyle(rule.style, plain ? { ...options, plain } : options) + (rule.cssRules?.length ? darkRules(rule.cssRules, options) : "");
      if (inside && (!options.strict || isComplete(inside))) out += `${rule.selectorText}{${inside}}\n`;
    } else if (type === "CSSNestedDeclarations") {
      out += darkStyle(rule.style, options);
    } else if (type === "CSSKeyframesRule") {
      const frames = [...rule.cssRules].map((frame) => [frame.keyText, darkStyle(frame.style, { ...options, plain: true })]);
      if (frames.some(([, css]) => css)) {
        // A frame set also moves things, so take it over whole.
        out += `@keyframes ${CSS.escape(rule.name)}{${[...rule.cssRules].map((frame, i) => `${frame.keyText}{${frame.style.cssText};${frames[i][1]}}`).join("")}}\n`;
      }
    } else if (type === "CSSImportRule") {
      const found = options.importRules?.(rule);
      if (!found) continue;
      let inside = darkRules(found[0], { ...options, base: found[1] });
      if (!inside) continue;
      if (rule.media.mediaText) inside = `@media ${rule.media.mediaText}{${inside}}`;
      if (rule.supportsText) inside = `@supports (${rule.supportsText}){${inside}}`;
      if (rule.layerName !== null && rule.layerName !== undefined) inside = `@layer ${rule.layerName}{${inside}}`;
      out += inside;
    } else if (rule.cssRules && !(type === "CSSMediaRule" && rule.media.mediaText === "print")) {
      const inside = darkRules(rule.cssRules, options);
      if (inside) out += `${HEADERS[type]?.(rule) ?? rule.cssText.slice(0, rule.cssText.indexOf("{"))}{${inside}}\n`;
    }
  }
  return out;
}
