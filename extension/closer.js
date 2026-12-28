// If this page matches a rule, count down and close the tab.
(() => {
  globalThis.started = true;
  const TAG = "chrome-utils-toast";
  document.querySelector(TAG)?.remove(); // left by an older version of this script

  let timer, toast;
  let generation = 0;
  // The page you chose to keep. Tabs that were open before the extension
  // started are kept too, so an update never closes them.
  let keptUrl = globalThis.alreadyOpen ? location.href : null;

  function stop() {
    clearInterval(timer);
    toast?.remove();
    toast = null;
  }

  function keep() {
    keptUrl = location.href;
    stop();
  }

  const CSS = `
    :host {
      all: initial; position: fixed; inset: 16px 16px auto auto; padding: 0; border: 0;
      background: none; overflow: visible; color-scheme: dark;
    }
    div {
      display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 16px; border-radius: 12px;
      background: #1f1f1f; color: #e3e3e3; font: 13px/20px system-ui, sans-serif;
      box-shadow: 0 0 0 1px #ffffff1f, 0 4px 16px #0006; animation: in .2s cubic-bezier(.2, 0, 0, 1);
    }
    svg { width: 20px; height: 20px; transform: rotate(-90deg); fill: none; stroke-width: 2.5; }
    circle { stroke: #ffffff29; }
    circle + circle { stroke: #a8c7fa; stroke-linecap: round; stroke-dasharray: 100; animation: drain linear forwards; }
    span { min-width: 88px; font-variant-numeric: tabular-nums; }
    button {
      border: 0; border-radius: 16px; padding: 6px 14px; background: #a8c7fa; color: #062e6f;
      font: 500 13px/20px system-ui, sans-serif; cursor: pointer;
    }
    button:hover { background: #bcd4fb; }
    button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    @keyframes in { from { opacity: 0; transform: translateY(-8px); } }
    @keyframes drain { to { stroke-dashoffset: 100; } }
    @media (prefers-reduced-motion: reduce) { div { animation: none; } }
  `;

  function showToast(delay) {
    toast = document.createElement(TAG);
    // Shadow DOM keeps the site's CSS out.
    const root = toast.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>${CSS}</style>
      <div>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="8"/>
          <circle cx="10" cy="10" r="8" pathLength="100" style="animation-duration: ${delay}s"/>
        </svg>
        <span></span><button>Keep open</button>
      </div>`;
    root.querySelector("button").onclick = keep;
    // A popover sits above everything, even the site's own dialogs.
    toast.popover = "manual";
    document.documentElement.append(toast);
    toast.showPopover();
    return root.querySelector("span");
  }

  async function check() {
    const mine = ++generation;
    const { delay, rules } = await chrome.storage.local.get(DEFAULTS);
    if (mine !== generation) return; // a newer check has started
    if (location.href === keptUrl || !rules.some((r) => matches(r, location.href))) return stop();
    if (toast) return; // already counting down

    const end = Date.now() + delay * 1000;
    const text = showToast(delay);
    const tick = () => {
      const left = Math.ceil((end - Date.now()) / 1000);
      text.textContent = `Closing in ${Math.max(left, 0)}s`;
      if (left > 0) return;
      stop();
      chrome.runtime.sendMessage("close-me");
    };
    timer = setInterval(tick, 250);
    tick();
  }

  check();
  // Apps like Linear change the URL without loading a new page.
  navigation.addEventListener("currententrychange", check);

  // The popup says so just before it saves a new rule for this tab.
  let addingHere = false;
  chrome.runtime.onMessage.addListener((m, _, reply) => {
    if (m === "adding-rule") reply((addingHere = true));
  });
  chrome.storage.onChanged.addListener(({ rules, delay }) => {
    if (rules) {
      const before = rules.oldValue ?? DEFAULTS.rules;
      const added = (rules.newValue ?? DEFAULTS.rules).filter((r) => !before.includes(r));
      // A new rule applies to the tab it was added from. Other open tabs stay
      // until they load something new, so one click can't close a pile of them.
      if (addingHere && added.some((r) => matches(r, location.href))) keptUrl = null;
      else if (!toast) keptUrl = location.href;
      addingHere = false;
    }
    if (delay) stop(); // start again with the new delay
    if (rules || delay) check();
  });

  // Typing means you're using the page.
  addEventListener("keydown", (e) => {
    if (toast && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) keep();
  }, true);
})();
