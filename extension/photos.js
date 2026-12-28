// Finds photos used as backgrounds, which should keep their colors.

// How dark a picture is, and how much of it isn't see-through.
const thumbnail = new OffscreenCanvas(16, 16).getContext("2d", { willReadFrequently: true });
function inspectPicture(picture) {
  thumbnail.clearRect(0, 0, 16, 16);
  thumbnail.drawImage(picture, 0, 0, 16, 16);
  const { data } = thumbnail.getImageData(0, 0, 16, 16);
  let covered = 0;
  let light = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    covered += alpha;
    light += (alpha * (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])) / 255;
  }
  return { coverage: covered / 256, luminance: covered ? light / covered : 1 };
}
// 0 is black, 1 is white, null is mostly see-through.
function averageLuminance(picture) {
  const { coverage, luminance: l } = inspectPicture(picture);
  return coverage < 0.5 ? null : l;
}

const DIM = "linear-gradient(rgba(0, 0, 0, 0.6), rgba(0, 0, 0, 0.6))";

// `onLoad` is called with an element once the size of its photo is known.
function findPhotos(onLoad) {
  const sizes = new Map(); // image URL -> [width, height], or null while loading

  function naturalSize(url, el) {
    if (!sizes.has(url)) {
      sizes.set(url, null);
      const image = new Image(); // already in the cache, as the page shows it
      image.onload = () => {
        sizes.set(url, [image.naturalWidth, image.naturalHeight]);
        onLoad(el);
      };
      image.src = url;
    }
    return sizes.get(url);
  }

  // Whether a photo fills this box.
  function fills(css, width, height, el) {
    // With several backgrounds, the photo is normally the last one.
    const url = [...css.backgroundImage.matchAll(/url\("(.*?)"\)/g)].at(-1)?.[1];
    if (!url || /\.svg\b|^data:image\/svg/i.test(url)) return false;
    // Small images are icons, unless the file type says photo.
    if (Math.min(width, height) < 64 && !/\.(jpe?g|webp|avif)\b/i.test(url)) return false;
    const size = css.backgroundSize.split(",").at(-1).trim();
    if (/cover|contain/.test(size)) return true;

    const natural = naturalSize(url, el);
    if (!natural) return false; // checked again once it has loaded
    const [w, h = "auto"] = size.split(" ");
    const px = (s, box) => (s === "auto" ? null : s.endsWith("%") ? (parseFloat(s) / 100) * box : parseFloat(s));
    let shownWidth = px(w, width);
    let shownHeight = px(h, height);
    shownWidth ??= shownHeight === null ? natural[0] : (shownHeight * natural[0]) / natural[1];
    shownHeight ??= (shownWidth * natural[1]) / natural[0];
    return shownWidth >= width * 0.6 && shownHeight >= height * 0.6;
  }

  // Returns "keep" if everything in this element is on top of a photo, or CSS
  // that dims a photo behind the whole page, whose text does go light.
  function find(el, css, width, height, isPage) {
    const isTall = isPage || height > innerHeight * 1.25;
    if (css.backgroundImage.includes("url(") && fills(css, width, height, el)) {
      if (!isTall) return "keep";
      const image = css.backgroundImage;
      return `background-image: ${image.startsWith(DIM) ? image : `${DIM}, ${image}`} !important;`;
    }
    if (isTall) return "";
    for (const pseudo of ["::before", "::after"]) {
      const its = getComputedStyle(el, pseudo);
      if (its.content === "none" || !its.backgroundImage.includes("url(")) continue;
      const [w, h] = [parseFloat(its.width) || 0, parseFloat(its.height) || 0];
      if (w >= width * 0.6 && h >= height * 0.6 && fills(its, w, h, el)) return "keep";
    }
    return "";
  }

  return { find };
}
