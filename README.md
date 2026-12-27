# Sébastien's chrome utils

A small Chrome extension with no runtime dependencies and no network requests.

- **Auto-close:** closes leftover "opening in app" tabs (Slack, Notion, Linear) after a shared delay, 10 seconds by default. Add rules from the popup, which suggests simplified versions of the current URL.
- **Dark mode:** darkens light sites while the OS is in dark mode, and leaves sites with their own dark theme alone. The popup shows whether it is active and can switch it off for a whole domain.

## Install

Clone this repo somewhere permanent, run `make setup`, and follow the one manual step it shows for Chrome.

## Update

Run `make update`. It pulls the latest `main`, and Chrome reloads the extension within 30 seconds.

Chrome can't update the extension from GitHub releases: on macOS and Windows it only [updates extensions from the Chrome Web Store](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux).

## Develop

Edit files in `extension/`. Chrome reloads the extension within 30 seconds of a save; refresh open tabs to pick up changes there. If you add a file, list it in `FILES` in `background.js`.

`make test` lints the code, runs the unit tests and drives the real extension in Chromium. GitHub does the same on every pull request.

## Release

There is nothing to run. Merges into `main` that change `extension/` publish a [release](https://github.com/SebastienStDenis/chrome-utils/releases) with a zip, once the tests pass. The version comes from the number of commits on `main`, and the release commits it to `manifest.json`.
