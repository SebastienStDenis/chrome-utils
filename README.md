# Sébastien's chrome utils

A small Chrome extension with no runtime dependencies and no network requests.

- **Dark mode:** on by default. Darkens every site that isn't already dark, whatever the OS theme. One switch in the popup turns it off for the whole domain, and that choice is remembered.
- **Auto-close:** closes leftover "opening in app" tabs (Slack, Notion and Linear to start with) after 10 seconds. The popup suggests switches for the current tab: the whole site, this subdomain, or this section. "Keep open" or typing on the page cancels it.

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
