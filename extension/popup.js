const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = /^https?:/.test(tab?.url ?? "") ? new URL(tab.url) : null;
const site = url && domain(url.hostname);

function element(tag, props, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

const duration = (s) => (s === 60 ? "1 minute" : s % 60 ? `${s} seconds` : `${s / 60} minutes`);

async function setRules(change) {
  const { rules } = await store.get(DEFAULTS);
  await store.set({ rules: [...new Set(change(rules))] });
}
async function add(rule) {
  // Lets the rule apply to this tab right away, while other open tabs stay.
  if (url) await chrome.tabs.sendMessage(tab.id, "adding-rule").catch(() => {});
  await setRules((rules) => [...rules, rule]);
}
const remove = (rule) => setRules((rules) => rules.filter((r) => r !== rule));

// --- This tab: one switch per rule that covers it, or could ---

// The list is fixed while the popup is open, so nothing jumps when you click.
const choices = [];
let wholeSite;
if (url) {
  const { rules } = await store.get(DEFAULTS);
  const saved = rules.filter((r) => matches(r, url.href));
  // Prefer your saved rule over a suggestion that reads the same.
  const same = (s) => saved.find((r) => label(r) === label(s)) ?? s;
  choices.push(...new Set([...suggest(url.href).map(same), ...saved]));
  wholeSite = choices[0];

  for (const rule of choices) {
    const input = element("input", { type: "checkbox", value: rule });
    input.setAttribute("role", "switch");
    input.onchange = () => (input.checked ? add(rule) : remove(rule));
    const text = `${rule === wholeSite ? "All of" : "Only"} ${label(rule)}`;
    $("suggestions").append(
      element("label", { className: "row" }, element("span", { className: "text", textContent: text }), input),
    );
  }
}

// --- Rendering what is saved ---

const DELAYS = [3, 5, 10, 30, 60];

async function render() {
  const version = await newVersion();
  $("update").hidden = !version;
  $("update").href = `https://github.com/${RELEASES}`;
  $("update").textContent = `Version ${version} is out. Run “make update”.`;

  const { rules, delay } = await store.get(DEFAULTS);

  const all = rules.includes(wholeSite);
  for (const input of $("suggestions").querySelectorAll("input")) {
    // The whole site includes the narrower choices.
    input.disabled = all && input.value !== wholeSite;
    input.checked = all || rules.includes(input.value);
  }
  const on = choices.some((r) => rules.includes(r));
  $("close-status").textContent = on
    ? `Closes these tabs after ${duration(delay)}`
    : "Choose which tabs should close themselves";

  const delays = [...new Set([...DELAYS, delay])].sort((a, b) => a - b);
  $("delay").replaceChildren(...delays.map((s) => new Option(duration(s), s, false, s === delay)));

  $("rules").replaceChildren(...rules.map((rule) => {
    const button = element("button", { type: "button", title: "Remove", ariaLabel: `Remove ${label(rule)}` });
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    button.onclick = () => remove(rule);
    return element("li", {}, element("span", { className: "text", textContent: label(rule), title: rule }), button);
  }));
}

$("delay").onchange = (e) => store.set({ delay: Number(e.target.value) });

function showError(message) {
  $("error").textContent = message;
  $("custom").ariaInvalid = String(!!message);
}
$("custom").oninput = () => showError("");
$("add").onsubmit = async (e) => {
  e.preventDefault();
  const rule = toRule($("custom").value);
  if (!rule) return showError("Enter a site, like example.com");
  await add(rule);
  $("custom").value = "";
};

// --- Dark mode ---

const STATUS = {
  active: `On for all of ${site}`,
  off: `Off for all of ${site}`,
  "site-dark": "This site is already dark",
};
const showDark = (state) => ($("dark-status").textContent = STATUS[state] ?? "Starting…");

if (url) {
  const key = darkKey(url.hostname);
  $("site").textContent = clean(url.host);
  $("favicon").src = chrome.runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(url.href)}&size=32`);
  $("dark").checked = (await store.get(key))[key] !== "off";
  $("dark").onchange = (e) => (e.target.checked ? store.remove(key) : store.set({ [key]: "off" }));
  // The page reports back whenever its state changes.
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (m.dark && sender.tab?.id === tab.id) showDark(m.dark);
  });
  chrome.tabs.sendMessage(tab.id, "dark-state").then(showDark, () => {
    $("dark-status").textContent = "Chrome doesn't allow changes on this page";
  });
} else {
  $("site").textContent = "Chrome utils";
  $("favicon").src = "icons/32.png";
}

chrome.storage.local.onChanged.addListener(render);
await render();
$("controls").hidden = !url;
$("empty").hidden = !!url;
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("ready")));
