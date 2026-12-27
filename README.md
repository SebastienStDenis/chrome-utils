# Sébastien's chrome utils

A small Chrome extension with no runtime dependencies and no network requests.

- **Auto-close:** closes leftover "opening in app" tabs (Slack, Notion, Linear) after a shared delay, 10 seconds by default. Add rules from the popup, which suggests simplified versions of the current URL.
- **Dark mode:** darkens light sites while the OS is in dark mode, and leaves sites with their own dark theme alone. The popup shows whether it is active and can switch it off for a whole domain.

## Install

Clone this repo somewhere permanent (on macOS, outside Desktop, Documents and Downloads, which background jobs can't read), then:

```sh
make setup        # shows the one manual step in Chrome
make auto-update  # optional: git pull every hour (macOS)
```

## Develop

Edit files in `extension/`. Chrome reloads the extension within 30 seconds of a save; refresh open tabs to pick up changes there. If you add a file, list it in `FILES` in `background.js`.

`make test` runs the unit tests and drives the real extension in Chromium.

## Release

`make release VERSION=0.5.0` bumps the version and pushes. CI runs the tests, then publishes a GitHub release with a zip. Auto-update follows `main`, not releases, so use a branch for unfinished work.
