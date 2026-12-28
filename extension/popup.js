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
  $("dark").ariaChecked = String(usable && !already && !off);
  $("dark-status").textContent = !usable ? "Not available here" : already ? "Already dark" : off ? "Off" : "On";
}
$("dark").onclick = () =>
  $("dark").ariaChecked === "true" ? store.set({ [key]: "off" }) : store.remove(key);

// --- Auto-close for this site ---

// The rules to pick from: suggestions, and rules that cover this page.
const choices = [];
if (url) {
  const { rules } = await store.get(DEFAULTS);
  const known = [...rules, ...DEFAULTS.rules].filter((r) => matches(r, url.href));
  // Prefer a known rule over a suggestion that reads the same.
  const same = (s) => known.find((r) => label(r) === label(s)) ?? s;
  choices.push(...new Set([...suggest(url.href).map(same), ...known]));

  choices.forEach((rule, i) => {
    const text = i === 0 ? `All of ${label(rule)}` : `Only ${label(rule)}`;
    const button = element("button", { type: "button", value: rule }, element("span", { textContent: text }));
    button.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>');
    button.onclick = () => useRule(rule);
    $("choices").append(button);
  });
}

// One choice applies at a time, so it replaces the others.
async function useRule(rule) {
  showChoices(false);
  if (rule) await applyHere();
  await setRules((rules) => [...rules.filter((r) => !choices.includes(r)), ...(rule ? [rule] : [])]);
}
function showChoices(open) {
  $("choices").hidden = !open;
  $("close-add").ariaExpanded = $("close-change").ariaExpanded = String(open);
}
$("close-add").onclick = $("close-change").onclick = () => showChoices($("choices").hidden);
$("close-remove").onclick = () => useRule(null);

function renderClose(rules, delay) {
  const usable = url && darkState !== "blocked";
  const active = usable && choices.find((r) => rules.includes(r)); // the broadest one
  $("close-add").hidden = !!active;
  $("close-add").disabled = !usable;
  $("close-saved").hidden = !active;
  if (active) {
    $("close-title").textContent = `Closes after ${short(delay)}`;
    $("close-status").textContent = label(active);
  }
  $("close-change").hidden = choices.length < 2;
  for (const button of $("choices").children) button.ariaCurrent = String(button.value === active);
}

// --- Settings for every site ---

const DELAYS = [3, 5, 10, 30, 60];
const short = (s) => (s % 60 ? `${s}s` : `${s / 60}m`);
const duration = (s) => (s === 60 ? "1 minute" : s % 60 ? `${s} seconds` : `${s / 60} minutes`);

function renderDelay(delay) {
  const options = [...new Set([...DELAYS, delay])].sort((a, b) => a - b);
  const shown = [...$("delay").querySelectorAll("input")];
  if (shown.map((i) => i.value).join() !== options.join()) {
    $("delay").replaceChildren(...options.map((s) => {
      const input = element("input", { type: "radio", name: "delay", value: s, ariaLabel: duration(s) });
      input.onchange = () => store.set({ delay: s });
      return element("label", {}, input, short(s));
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
