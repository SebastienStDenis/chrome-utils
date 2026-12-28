importScripts("update.js");

chrome.notifications.onClicked.addListener((id) => {
  chrome.tabs.create({ url: `https://github.com/${RELEASES}` });
  chrome.notifications.clear(id);
});

// Lets dark.js remember, until Chrome quits, which sites it darkened.
chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS" });

chrome.runtime.onMessage.addListener((message, { tab }, reply) => {
  // Pages can't close their own tab, so closer.js asks us to. Pinned tabs stay.
  if (message === "close-me" && tab && !tab.pinned) chrome.tabs.remove(tab.id);
  // Pages can't read style sheets and images from other sites, so theme.js asks
  // us to. They are normally still in the cache.
  const url = message.read ?? message.readImage;
  if (!url || !/^https?:/.test(url)) return;
  readFile(url, !!message.readImage).catch(() => null).then(reply);
  return true; // replies later
});

async function readFile(url, isImage) {
  const response = await fetch(url, { cache: "force-cache", credentials: "omit", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) return null;
  if (!isImage) return response.text();
  const blob = await response.blob();
  if (!blob.type.startsWith("image/") || blob.size > 500_000) return null;
  let binary = "";
  for (const byte of new Uint8Array(await blob.arrayBuffer())) binary += String.fromCharCode(byte);
  return `data:${blob.type};base64,${btoa(binary)}`;
}

// Chrome only adds page scripts to new pages. After an install or update, start
// them in the tabs that are already open, so nothing needs a refresh.
chrome.runtime.onInstalled.addListener(async () => {
  const [{ js: files }] = chrome.runtime.getManifest().content_scripts;
  for (const { id } of await chrome.tabs.query({ url: ["http://*/*", "https://*/*"], discarded: false })) {
    const target = { tabId: id };
    chrome.scripting
      .executeScript({ target, func: () => {
        if (globalThis.started) return false;
        return (globalThis.alreadyOpen = true);
      } })
      .then(([{ result }]) => result && chrome.scripting.executeScript({ target, files }))
      .catch(() => {}); // e.g. the Chrome Web Store, or an error page
  }
});

// Self-reload: when loaded unpacked, reload once the files on disk change, so
// saving an edit or running `git pull` is all it takes to update.
const FILES = [
  "manifest.json", "background.js", "rules.js", "closer.js", "colors.js", "sheets.js",
  "photos.js", "theme.js", "dark.js", "update.js", "popup.html", "popup.css", "popup.js",
];

async function reloadIfChanged() {
  const texts = await Promise.all(
    FILES.map((f) => fetch(chrome.runtime.getURL(f), { cache: "no-store" }).then((r) => r.text())),
  );
  const now = texts.join("\0");
  // Session storage is cleared by a reload, so the new files become the baseline.
  const { loaded } = await chrome.storage.session.get("loaded");
  if (loaded === undefined) await chrome.storage.session.set({ loaded: now });
  else if (loaded !== now) chrome.runtime.reload();
}

// A new version adds a dot to the toolbar icon.
async function showUpdate() {
  const version = await newVersion();
  const icon = version ? "icons/new-" : "icons/";
  chrome.action.setIcon({ path: { 16: `${icon}16.png`, 32: `${icon}32.png` } });
  const { default_title } = chrome.runtime.getManifest().action;
  chrome.action.setTitle({ title: version ? `Version ${version} is out` : default_title });
}

if (!chrome.runtime.getManifest().update_url) {
  chrome.alarms.create("reload", { periodInMinutes: 0.5 });
  // This script restarts often, so keep the hourly alarm if it is already set.
  chrome.alarms.get("update").then((alarm) => {
    if (!alarm) chrome.alarms.create("update", { when: Date.now(), periodInMinutes: 60 });
  });
  chrome.alarms.onAlarm.addListener(({ name }) => {
    const run = name === "update" ? () => checkForUpdate().then(notifyOnce) : reloadIfChanged;
    run().catch(() => {}); // retry next time
  });
  reloadIfChanged().catch(() => {});

  chrome.storage.local.onChanged.addListener((c) => "latest" in c && showUpdate());
  showUpdate();
}
