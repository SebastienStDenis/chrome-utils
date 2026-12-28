# Sébastien's chrome utils

A small Chrome extension with no runtime dependencies. Its only network request checks GitHub for a new version.

- **Auto Dark Mode:** while your system is in dark mode, darkens every site that isn't already dark. Photos keep their colors and maps go dark. One switch in the popup turns it off for the whole domain, and "Darken anyway" turns it on for a site, or part of one, wrongly seen as already dark. Both choices are remembered.
- **Auto-close:** closes leftover "opening in app" tabs (Slack, Notion and Linear to start with) after 10 seconds. "Add to auto-close" in the popup adds the whole site, this subdomain, or this section. "Keep open" or typing on the page cancels it.

## Install

Clone this repo somewhere permanent, run `make setup`, and follow the one manual step it shows for Chrome.

## Update

The extension checks for a new release every hour. When there is one, its icon shows "New" and the popup says which version. This needs the repository to be public.

To update, run `make update`. It pulls the latest `main`, and Chrome reloads the extension within 30 seconds.

Chrome can't update the extension from GitHub releases: on macOS and Windows it only [updates extensions from the Chrome Web Store](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux).

## Develop

Edit files in `extension/`. Chrome reloads the extension within 30 seconds of a save. If you add a file, list it in `FILES` in `background.js`.

`make test` lints the code, runs the unit tests and drives the real extension in Chromium. GitHub does the same on every pull request.

## Release

There is nothing to run. Merges into `main` that change `extension/` publish a [release](https://github.com/SebastienStDenis/chrome-utils/releases) with a zip, once the tests pass. The version comes from the number of commits on `main`, and the release commits it to `manifest.json`.
