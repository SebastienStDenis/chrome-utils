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
// Asks the page something, without waiting long: it may be too busy to answer.
// "blocked" means Chrome keeps extensions out, as on its own web store.
function askPage(message, onLate) {
  const answer = chrome.tabs.sendMessage(tab.id, message).catch(() => "blocked");
  let late = false;
  answer.then((value) => late && onLate?.(value));
  return Promise.race([answer, new Promise((resolve) => setTimeout(() => {
    late = true;
    resolve("busy");
  }, 300))]);
}
// Lets a new rule apply to this tab right away, while other open tabs stay.
const applyHere = () => url && askPage("adding-rule");

// Rules covering this page, broadest first: suggestions, and those in `known`.
function rulesHere(known) {
  if (!url) return [];
  const here = known.filter((r) => matches(r, url.href));
  // Prefer a known rule over a suggestion that reads the same.
  const same = (s) => here.find((r) => label(r) === label(s)) ?? s;
  return [...new Set([...suggest(url.href).map(same), ...here])];
}

// Lists rules to pick from inside `list`, which `openers` show and hide.
function choiceList(list, openers, rules, onPick) {
  const show = (open) => {
    list.hidden = !open;
    for (const opener of openers) opener.ariaExpanded = String(open);
  };
  list.append(...rules.map((rule, i) => {
    const text = i === 0 ? `All of ${label(rule)}` : `Only ${label(rule)}`;
    const button = element("button", { type: "button", value: rule }, element("span", { textContent: text }));
    button.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>');
    button.onclick = () => {
      show(false);
      onPick(rule);
    };
    return button;
  }));
  for (const opener of openers) opener.onclick = () => show(list.hidden);
  return show;
}

// --- Auto Dark Mode for this site ---

const key = url && darkKey(url.hostname);
// What the page says: "active", "off", "site-dark", "forced" (darkened although
// it looks dark), "os-light", or "blocked". "busy" if it hasn't answered yet.
let darkState;

function renderDark(choice) {
  const reason = {
    blocked: "Not available here",
    "os-light": "Off while your system is in light mode",
    "site-dark": "Already dark",
  }[url ? darkState : "blocked"];
  $("dark").hidden = !!reason;
  $("dark").ariaChecked = String(choice !== "off");
  $("dark-force").hidden = darkState !== "site-dark";
  $("dark-status").textContent = reason || (choice === "off" ? "Off" : darkState === "busy" ? "Waiting for the page" : "On");
}
$("dark").onclick = async () => {
  if ($("dark").ariaChecked === "false") return store.remove(key);
  if (darkState !== "forced") return store.set({ [key]: "off" });
  // Undoing "Darken anyway" goes back to "Already dark".
  setForce((force) => force.filter((r) => !matches(r, url.href)));
};
async function setForce(change) {
  const { force } = await store.get({ force: [] });
  await store.set({ force: [...new Set(change(force))] });
}
// Asks how much to darken, as other parts of the site may really be dark.
choiceList($("dark-choices"), [$("dark-force")], rulesHere([]), async (rule) => {
  await store.remove(key);
  await setForce((force) => [...force, rule]);
});

// --- Auto-close for this site ---

const choices = rulesHere([...(await store.get(DEFAULTS)).rules, ...DEFAULTS.rules]);
const showChoices = choiceList($("choices"), [$("close-add"), $("close-change")], choices, useRule);

// One choice applies at a time, so it replaces the others.
async function useRule(rule) {
  if (rule) await applyHere();
  await setRules((rules) => [...rules.filter((r) => !choices.includes(r)), ...(rule ? [rule] : [])]);
}
$("close-remove").onclick = () => {
  showChoices(false);
  useRule(null);
};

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
  renderDark(saved[key]);
  renderClose(saved.rules, saved.delay);
  renderDelay(saved.delay);
  const ruleRows = (rules, onRemove) => rules.map((rule) =>
    siteRow(label(rule), parseRule(rule).host.replace(/^\*\./, ""), () => onRemove((list) => list.filter((r) => r !== rule))),
  );
  $("rules").replaceChildren(...ruleRows(saved.rules, setRules));

  const off = Object.keys(saved).filter((k) => k.startsWith("dark:") && saved[k] === "off").sort();
  $("off").hidden = !off.length;
  $("off-sites").replaceChildren(...off.map((k) => {
    const site = k.slice("dark:".length);
    return siteRow(site, site, () => store.remove(k));
  }));
  $("force").hidden = !saved.force?.length;
  $("force-sites").replaceChildren(...ruleRows(saved.force ?? [], setForce));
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
  darkState = await askPage("dark-state", (state) => {
    darkState = state;
    render();
  });
} else {
  $("site").textContent = "Chrome utils";
  $("favicon").src = "icons/32.png";
}

store.onChanged.addListener(render);
await render();
$("site-view").hidden = false;
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("ready")));
