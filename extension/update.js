// Finds out whether GitHub has a newer release. Shared by background.js and the popup.
const RELEASES = "SebastienStDenis/chrome-utils/releases/latest";

const isNewer = (a, b) => a.localeCompare(b, "en", { numeric: true }) > 0; // 1.10 is after 1.9

// The version you can update to, or null. Compares each time, so it is right after an update.
async function newVersion() {
  const { latest } = await chrome.storage.local.get("latest");
  return latest && isNewer(latest, chrome.runtime.getManifest().version) ? latest : null;
}

async function checkForUpdate() {
  const response = await fetch(`https://api.github.com/repos/${RELEASES}`);
  if (!response.ok) return; // e.g. the repository is private
  const { tag_name } = await response.json();
  await chrome.storage.local.set({ latest: tag_name.replace(/^v/, "") });
}
