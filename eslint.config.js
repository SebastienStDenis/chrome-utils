import js from "@eslint/js";
import globals from "globals";

const inBrowser = { ...globals.browser, ...globals.webextensions, navigation: "readonly" };
// Defined in rules.js, and used by the scripts loaded after it.
const shared = ["DEFAULTS", "clean", "matches", "domain", "darkKey", "suggest"];

export default [
  { ignores: ["dist/"] },
  js.configs.recommended,
  { files: ["*.js"], languageOptions: { globals: globals.node } },
  // Tests also contain functions that run inside the browser.
  { files: ["test/**"], languageOptions: { globals: { ...globals.node, ...inBrowser } } },
  { files: ["extension/**"], languageOptions: { sourceType: "script", globals: inBrowser } },
  { files: ["extension/rules.js"], rules: { "no-unused-vars": ["error", { vars: "local" }] } },
  {
    files: ["extension/*.js"],
    ignores: ["extension/rules.js", "extension/background.js"],
    languageOptions: { globals: Object.fromEntries(shared.map((name) => [name, "readonly"])) },
  },
  { files: ["extension/popup.js"], languageOptions: { sourceType: "module" } },
];
