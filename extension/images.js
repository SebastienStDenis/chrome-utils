// Finds what CSS alone can't: photos used as backgrounds, which should keep
// their colors when dark.js inverts the page. It only labels elements with a
// data attribute; the styles are in dark.js.
//
//   whole          show the element, and anything on top of it, as designed
//   layer          redraw only the background, behind inverted content
//   before, after  the photo is on this pseudo-element
const MARK = "data-chrome-utils-image";

// Let the browser convert colors, since sites also use oklch(), lab() and so on.
const pixel = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
function readPixel(draw) {
  pixel.clearRect(0, 0, 1, 1);
  draw();
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  return a < 128 ? null : (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
// 0 is black, 1 is white, null is transparent.
const luminance = (color) => readPixel(() => {
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);
});

// Maps, charts and documents are drawn on a light canvas and look best inverted
// with the page. A canvas that is already dark, like a game, is left as it is.
// Unreadable ones (most WebGL maps) count as light.
function canvasIsDark(canvas) {
  try {
    const l = readPixel(() => pixel.drawImage(canvas, 0, 0, 1, 1));
    return l !== null && l < 0.4;
  } catch {
    return false; // empty, or holds another site's images
  }
}

function watchImages() {
  const sizes = new Map(); // image URL -> [width, height], or null while loading
  const queue = new Set();
  let scheduled = false;

  function naturalSize(url, el) {
    if (!sizes.has(url)) {
      sizes.set(url, null);
      const image = new Image(); // already in the cache, as the page shows it
      image.onload = () => {
        sizes.set(url, [image.naturalWidth, image.naturalHeight]);
        add(el);
      };
      image.src = url;
    }
    return sizes.get(url);
  }

  // Returns "cover", "part", or undefined if this isn't a photo.
  function photo(css, width, height, el) {
    const url = /url\("(.*?)"\)/.exec(css.backgroundImage)?.[1];
    if (!url || /\.svg\b|^data:image\/svg/i.test(url)) return;
    // Small images are icons, unless the file type says photo.
    if (Math.min(width, height) < 64 && !/\.(jpe?g|webp|avif)\b/i.test(url)) return;
    // With several backgrounds, the photo is normally the last one.
    const last = (list) => list.split(",").at(-1).trim();
    const size = last(css.backgroundSize);
    if (/cover|contain/.test(size)) return "cover";

    const natural = naturalSize(url, el);
    if (!natural) return; // checked again once it has loaded
    const [w, h = "auto"] = size.split(" ");
    const px = (s, box) => (s === "auto" ? null : s.endsWith("%") ? (parseFloat(s) / 100) * box : parseFloat(s));
    let shownWidth = px(w, width);
    let shownHeight = px(h, height);
    shownWidth ??= shownHeight === null ? natural[0] : (shownHeight * natural[0]) / natural[1];
    shownHeight ??= (shownWidth * natural[1]) / natural[0];
    if (shownWidth >= width * 0.6 && shownHeight >= height * 0.6) return "cover";
    // A small image that repeats is a texture, not a photo.
    if (last(css.backgroundRepeat) !== "no-repeat" || Math.min(shownWidth, shownHeight) < 64) return;
    return "part";
  }

  function markFor(el) {
    if (el instanceof HTMLCanvasElement) return canvasIsDark(el) ? "whole" : "";
    const css = getComputedStyle(el);
    const isPage = el === document.documentElement || el === document.body;
    const { offsetWidth: width, offsetHeight: height } = el;
    // Restoring something this big would light up the whole page again.
    const isTall = isPage || height > innerHeight * 1.25;

    const own = photo(css, width, height, el);
    if (own === "cover" && !isTall) return "whole";
    if (own) {
      const had = el.getAttribute(MARK) ?? "";
      const slot = ["before", "after"].find(
        (p) => had.includes(`layer-${p}`) || /^(none|normal)$/.test(getComputedStyle(el, `::${p}`).content),
      );
      if (!slot) return "";
      const isStatic = css.position === "static" || had.includes("static"); // which we override
      const fixed = isPage && css.backgroundAttachment.includes("fixed");
      return `layer layer-${slot}${isStatic ? " static" : ""}${fixed ? " fixed" : ""}`;
    }
    for (const p of ["before", "after"]) {
      const pseudo = getComputedStyle(el, `::${p}`);
      if (pseudo.backgroundImage === "none" || pseudo.content === "none") continue;
      const [w, h] = [parseFloat(pseudo.width) || 0, parseFloat(pseudo.height) || 0];
      if (!photo(pseudo, w, h, el)) continue;
      return !isTall && w >= width * 0.6 && h >= height * 0.6 ? "whole" : p;
    }
    return "";
  }

  function flush() {
    scheduled = false;
    // Read everything first and write after, so the page is laid out only once.
    const marks = [];
    for (const el of queue) if (el.isConnected) marks.push([el, markFor(el)]);
    queue.clear();
    for (const [el, mark] of marks) {
      if (mark === (el.getAttribute(MARK) ?? "")) continue;
      if (mark) el.setAttribute(MARK, mark);
      else el.removeAttribute(MARK);
    }
  }

  function add(el, { deep = false, now = false } = {}) {
    queue.add(el);
    if (deep) for (const child of el.getElementsByTagName("*")) queue.add(child);
    if (now) flush();
    else if (!scheduled) scheduled = !!requestAnimationFrame(flush); // before the next paint
  }

  const observer = new MutationObserver((changes) => {
    for (const { type, target, attributeName, addedNodes } of changes) {
      // A class can restyle everything inside, a style attribute rarely does.
      if (type === "attributes") add(target, { deep: attributeName === "class" });
      else for (const node of addedNodes) if (node instanceof Element) add(node, { deep: true });
    }
  });

  return {
    start() {
      add(document.documentElement, { deep: true, now: true });
      observer.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"],
      });
    },
    stop: () => observer.disconnect(),
  };
}
