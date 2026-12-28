# Sébastien's chrome utils

A small Chrome extension with no runtime dependencies. It only goes online to check GitHub for a new version, and to read a page's own style sheets and images again when they come from another site.

- **Auto Dark Mode:** while your system is in dark mode, darkens every site that isn't already dark. Each color changes by what it is for: backgrounds go dark in the same order, text and borders go light enough to read, and colors that already suit a dark page stay exactly as they are. Photos keep their colors, black logos turn light, and maps go dark. A page too heavy for this is simply inverted, so it is never held up. One switch in the popup turns it off for the whole domain, and "Darken anyway" turns it on for a site, or part of one, wrongly seen as already dark. Both choices are remembered.
- **Auto-close:** closes leftover "opening in app" tabs (Slack, Notion and Linear to start with) after 10 seconds. "Add to auto-close" in the popup adds the whole site, this subdomain, or this section. "Keep open" or typing on the page cancels it.

## Install

Clone this repo somewhere permanent, run `make setup`, and follow the one manual step it shows for Chrome.

This puts the latest release in `installed/`, which git ignores, and Chrome loads that. Switching branches and working in `extension/` don't affect it.

## Update

The extension checks for a new release every hour. When there is one, its icon gets a dot and the popup says which version.

To update, run `make update` from any branch or worktree. Chrome reloads the extension within 30 seconds. You also get a desktop notification once per version, in case the icon is hidden.

Chrome can't update the extension from GitHub releases by itself: on macOS and Windows it only [updates extensions from the Chrome Web Store](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux).

## Develop

To try changes, load `extension/` in Chrome too, and turn off the installed copy meanwhile. It shows as version 9999 and has its own settings. Chrome reloads the extension within 30 seconds of a save. If you add a file, list it in `FILES` in `background.js`.

Auto Dark Mode is `dark.js` (which pages), `theme.js` (applying it to a page), `sheets.js` (rewriting style sheets), `photos.js` (which backgrounds are photos) and `colors.js` (the palette, where to tune how things look).

`make test` lints the code, runs the unit tests and drives the real extension in Chromium. GitHub does the same on every pull request.

## Release

There is nothing to run. Merges into `main` that change `extension/` publish a [release](https://github.com/SebastienStDenis/chrome-utils/releases) with a zip, once the tests pass. The version is the number of commits on `main`, such as 1.12, and is only set in the zip.
