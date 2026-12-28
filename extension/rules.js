// Shared by the page scripts and the popup.
//
// A rule is a URL without "https://" or "www.", where * matches anything:
//   *.slack.com/archives/*     slack.com and its subdomains, /archives and below
//   linear.app/*?noRedirect=1  any page whose query string includes noRedirect=1
const DEFAULTS = {
  delay: 10, // seconds, shared by every rule
  rules: [
    "*.slack.com/archives/*",
    "notion.so/native/*",
    "linear.app/*?noRedirect=1",
  ],
};

const clean = (s) => s.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/#.*$/, "");

function parseRule(rule) {
  const [, host, path, query] = /^([^/?]*)([^?]*)\??(.*)$/.exec(rule);
  return { host, path: path || "/*", query };
}

function matches(rule, href) {
  const { host, path, query } = parseRule(rule);
  const url = new URL(href);
  const regex = (s, star) =>
    s.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(star);
  const test = (pattern, s) => new RegExp(`^${pattern}$`, "i").test(s);

  // "*.x.com" also covers x.com itself. A rule without a port covers every port.
  const hostPattern = host.startsWith("*.") ? `(.*\\.)?${regex(host.slice(2), ".*")}` : regex(host, ".*");
  const urlHost = clean(/:\d+$/.test(host) ? url.host : url.hostname);
  // "/a/*" also covers "/a" itself.
  const pathPattern = path.endsWith("/*") ? `${regex(path.slice(0, -2), ".*")}(/.*)?` : regex(path, ".*");
  const params = url.search.slice(1).split("&");
  return (
    test(hostPattern, urlHost) &&
    test(pathPattern, url.pathname) &&
    (!query || query.split("&").every((q) => params.some((p) => p && test(regex(q, ".*"), p))))
  );
}

// Endings under which anyone can register a name, so each name is its own site.
const isSuffix = (s) =>
  /^(co|com|org|net|gov|gouv|ac|edu|ne|or|go)\.[a-z]{2}$/i.test(s) ||
  /^((github|gitlab)\.io|(vercel|netlify|web|fly)\.app|(pages|workers)\.dev|(herokuapp|blogspot|myshopify)\.com|onrender\.com)$/i.test(s);
// "localhost" and IP addresses have no subdomains.
const isLocal = (host) => !host.includes(".") || /^[\d.]+$|:/.test(host);

// acme.slack.com -> slack.com, news.bbc.co.uk -> bbc.co.uk
function domain(host) {
  if (isLocal(host)) return host;
  const labels = host.split(".");
  return labels.slice(isSuffix(labels.slice(-2).join(".")) ? -3 : -2).join(".");
}

const darkKey = (hostname) => `dark:${domain(hostname)}`;

// Up to three rules covering this URL, broadest first: the whole site, this
// subdomain, and this section of the site.
function suggest(href) {
  const u = new URL(href);
  const local = isLocal(u.hostname);
  const site = local ? u.host : `*.${domain(u.hostname)}`;
  const out = [`${site}/*`];
  if (!local && clean(u.hostname) !== domain(u.hostname)) out.push(`${clean(u.hostname)}/*`);

  const parts = u.pathname.split("/").filter(Boolean);
  const locale = parts.length > 1 && /^[a-z]{2}([-_][a-z]{2})?$/i.test(parts[0]);
  const section = parts[locale ? 1 : 0];
  // An ID would only ever match this one page.
  if (section && !/\d{4}|[\da-f-]{16}|.{25}|\*/i.test(section)) {
    out.push(`${site}/${locale ? "*/" : ""}${section}/*`);
  }
  return out;
}

// "*.slack.com/archives/*" -> "slack.com/archives"
const label = (rule) =>
  rule.replace(/^\*\./, "").replace(/\/\*(?=\?|$)/, "").replace("/*/", "/…/");

// Turns typed text or a pasted URL into a rule. A bare site covers all of it.
// Returns null if it isn't a site, or would close far too much (like "*.com").
function toRule(text) {
  const rule = clean(text);
  const { host } = parseRule(rule);
  const name = host.replace(/^\*\./, "");
  let hostname;
  try {
    ({ hostname } = new URL(`http://${name.replaceAll("*", "x")}`));
  } catch {
    return null;
  }
  const local = isLocal(hostname);
  if (local ? !/^localhost$|[.:]/.test(hostname) : isSuffix(hostname)) return null;
  if (domain(name).includes("*")) return null;
  if (rule !== host && rule !== `${host}/`) return rule;
  return local || host.includes("*") ? `${host}/*` : `*.${host}/*`;
}
