// Shared by the page scripts and the popup.
//
// A rule is a URL without "https://" or "www.", where * matches anything:
//   *.slack.com/archives/*
// Query strings are ignored unless the rule itself contains a "?".
const DEFAULTS = {
  delay: 10, // seconds, shared by every rule
  rules: [
    "*.slack.com/archives/*",
    "notion.so/native/*",
    "linear.app/*?noRedirect=1",
  ],
};

const clean = (s) => s.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/#.*$/, "");

function matches(rule, href) {
  const url = clean(href);
  const target = rule.includes("?") ? url : url.split("?")[0];
  const slash = rule.indexOf("/");
  const host = slash < 0 ? rule : rule.slice(0, slash);
  const path = slash < 0 ? "/*" : rule.slice(slash);
  const toRegex = (s, star) =>
    s.split("*").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(star);
  // In the host, * stops at "/", so *.slack.com can't match evil.com/x.slack.com
  return new RegExp(`^${toRegex(host, "[^/]*")}${toRegex(path, ".*")}$`, "i").test(target);
}

// acme.slack.com -> slack.com, news.bbc.co.uk -> bbc.co.uk
function domain(host) {
  if (/^[\d.]+$|:/.test(host)) return host; // IP address
  const labels = host.split(".");
  const twoPartSuffix = /^(co|com|org|net|gov|gouv|ac|edu|ne|or|go)\.[a-z]{2}$/i;
  return labels.slice(twoPartSuffix.test(labels.slice(-2).join(".")) ? -3 : -2).join(".");
}

const darkKey = (hostname) => `dark:${domain(hostname)}`;

// Simplified versions of a URL, from most to least specific.
function suggest(href) {
  const u = new URL(href);
  const host = clean(u.host);
  const parts = u.pathname.split("/").filter(Boolean);
  const out = [clean(u.origin + u.pathname)];
  for (let i = parts.length - 1; i > 0; i--) out.push(`${host}/${parts.slice(0, i).join("/")}/*`);
  const parent = domain(u.hostname);
  if (parts.length > 1 && clean(u.hostname) !== parent) out.push(`*.${parent}/${parts[0]}/*`);
  out.push(`${host}/*`);
  if (u.search) out.push(clean(u.origin + u.pathname + u.search));
  return [...new Set(out)];
}
