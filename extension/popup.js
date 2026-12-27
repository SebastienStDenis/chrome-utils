const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const isWeb = /^https?:/.test(tab?.url ?? "");

function row(rule, label, onclick) {
  const li = document.createElement("li");
  const code = document.createElement("code");
  const button = document.createElement("button");
  code.textContent = rule;
  button.textContent = label;
  button.ariaLabel = `${label} ${rule}`;
  button.onclick = onclick;
  li.append(code, button);
  return li;
}

async function setRules(change) {
  const { rules } = await store.get(DEFAULTS);
  await store.set({ rules: [...new Set(change(rules))] });
  render();
}
const add = (rule) => setRules((rules) => [...rules, rule]);
const remove = (rule) => setRules((rules) => rules.filter((r) => r !== rule));

async function render() {
  const { rules, delay } = await store.get(DEFAULTS);
  $("delay").value = delay;
  $("rules").replaceChildren(...rules.map((r) => row(r, "Remove", () => remove(r))));
  const options = isWeb ? suggest(tab.url).filter((s) => !rules.includes(s)) : [];
  $("suggestions").replaceChildren(...options.map((s) => row(s, "Add", () => add(s))));
  $("suggest").hidden = !options.length;
}

$("delay").onchange = (e) => {
  if (e.target.value && e.target.checkValidity()) store.set({ delay: Number(e.target.value) });
  else render();
};
$("add").onsubmit = (e) => {
  e.preventDefault();
  const rule = clean($("custom").value);
  // Ignore rules with no real host, such as "*", which would close everything.
  if (/[a-z0-9]/i.test(rule.split("/")[0])) add(rule);
  $("custom").value = "";
};

const STATUS = {
  active: "Active: darkening this page",
  off: "Off for this domain",
  "os-light": "Inactive: your system is in light mode",
  "site-dark": "Inactive: this site is already dark",
};
const showDark = (state) => ($("dark-status").textContent = STATUS[state] ?? "Not available on this page");

$("dark").disabled = !isWeb;
if (isWeb) {
  const { hostname } = new URL(tab.url);
  const key = darkKey(hostname);
  $("dark-domain").textContent = domain(hostname);
  $("dark").checked = (await store.get(key))[key] !== "off";
  $("dark").onchange = (e) => (e.target.checked ? store.remove(key) : store.set({ [key]: "off" }));
  // The page reports back whenever its state changes.
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (m.dark && sender.tab?.id === tab.id) showDark(m.dark);
  });
  chrome.tabs.sendMessage(tab.id, "dark-state").then(showDark, () => {
    $("dark-status").textContent = "Refresh this page to start";
  });
} else showDark();
render();
