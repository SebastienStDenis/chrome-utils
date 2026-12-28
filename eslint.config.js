import js from "@eslint/js";
import globals from "globals";

const inBrowser = { ...globals.browser, ...globals.webextensions, navigation: "readonly", importScripts: "readonly" };
// Defined in rules.js, update.js and the files behind dark.js, and used by the scripts loaded after it.
const shared = [
  "DEFAULTS", "clean", "parseRule", "matches", "isSuffix", "isLocal", "domain", "darkKey", "suggest", "label", "toRule",
  "FORMULAS", "FORMULA_VARS", "KEYWORD", "readColor", "luminance", "isDark", "contrast", "mapColor", "staysAsIs", "isColorValue", "isSingle", "closing", "isColorful", "isComplete",
  "replaceColors", "recolor", "recolorSvgUrl", "KEPT", "CHANGED", "INHERITED", "SAID", "ROLES", "isPale", "darkStyle", "keepShorthands", "darkRules",
  "averageLuminance", "isDarkDrawing", "describeTexture", "pixelsOf", "findPhotos", "createTheme",
  "RELEASES", "newVersion", "checkForUpdate", "notifyOnce",
];

export default [
  { ignores: ["dist/", "installed*/"] },
  js.configs.recommended,
  { files: ["*.js"], languageOptions: { globals: globals.node } },
  // Tests also contain functions that run inside the browser.
  { files: ["test/**"], languageOptions: { globals: { ...globals.node, ...inBrowser } } },
  { files: ["extension/**"], languageOptions: { sourceType: "script", globals: inBrowser } },
  {
    files: ["extension/*.js"],
    languageOptions: { globals: Object.fromEntries(shared.map((name) => [name, "readonly"])) },
    rules: { "no-redeclare": ["error", { builtinGlobals: false }] },
  },
  { files: ["extension/{rules,colors,sheets,photos,theme,update}.js"], rules: { "no-unused-vars": ["error", { vars: "local" }] } },
  { files: ["extension/popup.js"], languageOptions: { sourceType: "module" } },
];
