// If this page matches a rule, count down and close the tab.
(() => {
  let timer, banner;
  let keptUrl = null; // set when you choose to keep this page
  let generation = 0;

  function stop() {
    clearInterval(timer);
    banner?.remove();
    banner = null;
  }

  function keep() {
    keptUrl = location.href;
    stop();
  }

  function showBanner() {
    banner = document.createElement("div");
    // Shadow DOM keeps the site's CSS out.
    const root = banner.attachShadow({ mode: "closed" });
    const box = document.createElement("div");
    box.style.cssText =
      "position:fixed;top:16px;right:16px;z-index:2147483647;display:flex;gap:12px;align-items:center;" +
      "padding:10px 14px;border-radius:8px;background:#222;color:#fff;font:14px system-ui;box-shadow:0 2px 12px #0006";
    const text = document.createElement("span");
    const button = document.createElement("button");
    button.textContent = "Keep open";
    button.style.cssText = "font:inherit;padding:4px 10px;cursor:pointer";
    button.onclick = keep;
    box.append(text, button);
    root.append(box);
    document.documentElement.append(banner);
    return text;
  }

  async function check() {
    const mine = ++generation;
    const { delay, rules } = await chrome.storage.local.get(DEFAULTS);
    if (mine !== generation) return; // a newer check has started
    stop();
    if (location.href === keptUrl || !rules.some((r) => matches(r, location.href))) return;

    const end = Date.now() + delay * 1000;
    const text = showBanner();
    const tick = () => {
      const left = Math.ceil((end - Date.now()) / 1000);
      text.textContent = `Closing in ${Math.max(left, 0)}s`;
      if (left > 0) return;
      stop();
      chrome.runtime.sendMessage("close-me");
    };
    tick();
    timer = setInterval(tick, 250);
  }

  check();
  // Apps like Linear change the URL without loading a new page.
  navigation.addEventListener("currententrychange", check);
  chrome.storage.onChanged.addListener((c) => (c.rules || c.delay) && check());
  // Typing means you're using the page.
  addEventListener("keydown", (e) => {
    if (banner && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) keep();
  }, true);
})();
