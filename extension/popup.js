const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = /^https?:/.test(tab?.url ?? "") ? new URL(tab.url) : null;

function element(tag, props, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
const favicon = (href) => chrome.runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(href)}&size=32`);

async function setRules(change) {
  const { rules } = await store.get(DEFAULTS);
  await store.set({ rules: [...new Set(change(rules))] });
}
// Lets a new rule apply to this tab right away, while other open tabs stay.
const applyHere = () => url && chrome.tabs.sendMessage(tab.id, "adding-rule").catch(() => {});

// --- Dark mode for this site ---

const key = url && darkKey(url.hostname);
let darkState; // what the page says: "active", "off", "site-dark", or "blocked"

function renderDark(off) {
  const already = darkState === "site-dark";
  const usable = url && darkState !== "blocked";
  $("dark").disabled = already || !usable;
  $("dark").ariaPressed = String(usable && !already && !off);
  $("dark-status").textContent = !usable ? "Not available here" : already ? "Already dark" : off ? "Off" : "On";
}
$("dark").onclick = () =>
  $("dark").ariaPressed === "true" ? store.set({ [key]: "off" }) : store.remove(key);

// --- Auto-close for this site ---

// The rules to pick from: suggestions, and saved rules that cover this page.
const choices = [];
let choice; // the one that turning auto-close on will use
if (url) {
  const { rules } = await store.get(DEFAULTS);
  const saved = rules.filter((r) => matches(r, url.href));
  const builtIn = DEFAULTS.rules.find((r) => matches(r, url.href));
  const known = [...saved, builtIn].filter(Boolean);
  // Prefer a known rule over a suggestion that reads the same.
  const same = (s) => known.find((r) => label(r) === label(s)) ?? s;
  choices.push(...new Set([...suggest(url.href).map(same), ...known]));
  choice = builtIn ?? choices[0];

  choices.forEach((rule, i) => {
    const input = element("input", { type: "radio", name: "scope", value: rule });
    input.onchange = () => useRule(rule);
    const text = i === 0 ? `All of ${label(rule)}` : `Only ${label(rule)}`;
    $("suggestions").append(element("label", {}, element("span", { textContent: text }), input));
  });
}

// One choice applies at a time, so it replaces the others.
async function useRule(rule) {
  if (rule) await applyHere();
  await setRules((rules) => [...rules.filter((r) => !choices.includes(r)), ...(rule ? [rule] : [])]);
}
$("close").onclick = () => useRule($("close").ariaPressed === "true" ? null : choice);

function renderClose(rules, delay) {
  const active = choices.find((r) => rules.includes(r)); // the broadest one
  if (active) choice = active;
  const usable = url && darkState !== "blocked";
  $("close").disabled = !usable;
  $("close").ariaPressed = String(!!active && usable);
  $("close-status").textContent = !usable ? "Not available here" : active ? `After ${duration(delay)}` : "Off";
  $("scope").hidden = !active || !usable || choices.length < 2;
  for (const input of $("suggestions").querySelectorAll("input")) input.checked = input.value === active;
}

// --- Settings for every site ---

const DELAYS = [3, 5, 10, 30, 60];
const duration = (s) => (s === 60 ? "1 minute" : s % 60 ? `${s} seconds` : `${s / 60} minutes`);

function renderDelay(delay) {
  const options = [...new Set([...DELAYS, delay])].sort((a, b) => a - b);
  const shown = [...$("delay").querySelectorAll("input")];
  if (shown.map((i) => i.value).join() !== options.join()) {
    $("delay").replaceChildren(...options.map((s) => {
      const input = element("input", { type: "radio", name: "delay", value: s, ariaLabel: duration(s) });
      input.onchange = () => store.set({ delay: s });
      return element("label", {}, input, s % 60 ? `${s}s` : `${s / 60}m`);
    }));
  }
  for (const input of $("delay").querySelectorAll("input")) input.checked = Number(input.value) === delay;
}

function siteRow(text, host, onRemove) {
  const button = element("button", { type: "button", className: "icon", title: "Remove", ariaLabel: `Remove ${text}` });
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  button.onclick = onRemove;
  const icon = element("img", { src: favicon(`https://${host}/`), alt: "", width: 16, height: 16 });
  return element("li", {}, icon, element("span", { textContent: text }), button);
}

function showError(message) {
  $("error").textContent = message;
  $("custom").ariaInvalid = String(!!message);
}
$("custom").oninput = () => showError("");
$("add").onsubmit = async (e) => {
  e.preventDefault();
  const rule = toRule($("custom").value);
  if (!rule) return showError("Enter a site, like example.com");
  $("custom").value = "";
  await applyHere();
  await setRules((rules) => [...rules, rule]);
};

function showSettings(open) {
  $("settings-view").hidden = !open;
  $("site-view").hidden = open;
  $(open ? "close-settings" : "open-settings").focus({ focusVisible: false });
}
$("open-settings").onclick = () => showSettings(true);
$("close-settings").onclick = () => showSettings(false);

// --- Showing what is saved ---

async function render() {
  const version = await newVersion();
  $("update").hidden = !version;
  $("update").href = `https://github.com/${RELEASES}`;
  $("update").textContent = `Version ${version} is out. Run “make update”.`;

  const saved = { ...DEFAULTS, ...(await store.get(null)) };
  renderDark(saved[key] === "off");
  renderClose(saved.rules, saved.delay);
  renderDelay(saved.delay);
  $("rules").replaceChildren(...saved.rules.map((rule) =>
    siteRow(label(rule), parseRule(rule).host.replace(/^\*\./, ""), () => setRules((rules) => rules.filter((r) => r !== rule))),
  ));
  const off = Object.keys(saved).filter((k) => k.startsWith("dark:") && saved[k] === "off").sort();
  $("off").hidden = !off.length;
  $("off-sites").replaceChildren(...off.map((k) => {
    const site = k.slice("dark:".length);
    return siteRow(site, site, () => store.remove(k));
  }));
}

if (url) {
  $("site").textContent = domain(url.hostname);
  $("favicon").src = favicon(url.href);
  // The page reports back whenever its state changes.
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (!m.dark || sender.tab?.id !== tab.id) return;
    darkState = m.dark;
    render();
  });
  // No answer means Chrome keeps extensions out, as on its own web store.
  darkState = await chrome.tabs.sendMessage(tab.id, "dark-state").catch(() => "blocked");
} else {
  $("site").textContent = "Chrome utils";
  $("favicon").src = "icons/32.png";
}

store.onChanged.addListener(render);
await render();
$("site-view").hidden = false;
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("ready")));
