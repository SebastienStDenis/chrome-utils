chrome.action.setBadgeBackgroundColor({ color: "#444" });
chrome.action.setBadgeTextColor({ color: "#fff" });

chrome.runtime.onMessage.addListener((message, { tab }) => {
  if (!tab) return;
  // Pages can't close their own tab, so closer.js asks us to. Pinned tabs stay.
  if (message === "close-me" && !tab.pinned) chrome.tabs.remove(tab.id);
  // Show "dark" on the toolbar icon while we are darkening the page.
  if (message.dark)
    chrome.action
      .setBadgeText({ tabId: tab.id, text: message.dark === "active" ? "dark" : "" })
      .catch(() => {}); // the tab may already be gone
});

// Self-reload: when loaded unpacked, reload once the files on disk change, so
// saving an edit or running `git pull` is all it takes to update.
const FILES = [
  "manifest.json", "background.js", "rules.js", "closer.js", "dark.js", "popup.html", "popup.js",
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

if (!chrome.runtime.getManifest().update_url) {
  chrome.alarms.create("reload", { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener(() => reloadIfChanged().catch(() => {})); // retry next time
  reloadIfChanged().catch(() => {});
}
