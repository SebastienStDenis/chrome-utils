import js from "@eslint/js";
import globals from "globals";

const inBrowser = { ...globals.browser, ...globals.webextensions, navigation: "readonly", importScripts: "readonly" };
// Defined in rules.js, images.js and update.js, and used by the scripts loaded after it.
const shared = [
  "DEFAULTS", "clean", "parseRule", "matches", "isSuffix", "isLocal", "domain", "darkKey", "suggest", "label", "toRule",
  "MARK", "luminance", "watchImages",
  "RELEASES", "newVersion", "checkForUpdate", "notifyOnce",
];

export default [
  { ignores: ["dist/", "installed*/"] },
  js.configs.recommended,
  { files: ["*.js"], languageOptions: { globals: globals.node } },
  // Tests also contain functions that run inside the browser.
  { files: ["test/**"], languageOptions: { globals: { ...globals.node, ...inBrowser } } },
  { files: ["extension/**"], languageOptions: { sourceType: "script", globals: inBrowser } },
  { files: ["extension/{rules,images,update}.js"], rules: { "no-unused-vars": ["error", { vars: "local" }] } },
  {
    files: ["extension/*.js"],
    ignores: ["extension/{rules,images,update}.js"],
    languageOptions: { globals: Object.fromEntries(shared.map((name) => [name, "readonly"])) },
  },
  { files: ["extension/popup.js"], languageOptions: { sourceType: "module" } },
];
