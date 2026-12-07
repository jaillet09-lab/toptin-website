#!/usr/bin/env node
// Checks the live website from the outside, the way a visitor, Google and Facebook see it.
// It only reads pages. It never sends the quote form, so it makes no lead and no alert.
//
//   npm run check:site                         checks https://toptinroofing.com
//   npm run check:site -- https://example.com  checks another address, such as a preview
//
// Errors are things that are broken (a dead page, a broken link, a missing redirect).
// Notes are things to look at (a long title, wording the brand guide rules out).
// Exits with code 1 when there is at least one error.

import { readFile } from "node:fs/promises";

const BASE = (process.argv[2] || "https://toptinroofing.com").replace(/\/$/, "");
const HOST = new URL(BASE).host;
const errors = [];
const notes = [];
const err = (where, what) => errors.push(`${where}: ${what}`);
const note = (where, what) => notes.push(`${where}: ${what}`);

async function get(url, opts = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000), headers: { "User-Agent": "toptin-check-site" }, ...opts });
      return res;
    } catch (e) {
      if (attempt >= 2) return { status: 0, headers: new Headers(), text: async () => "", error: String(e) };
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
}

/** Runs jobs a few at a time so the site is not hit with hundreds of requests at once. */
async function pool(items, size, job) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await job(items[i], i); }
  }));
  return out;
}

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
const attr = (tag, name) => { const m = new RegExp(`${name}="([^"]*)"`, "i").exec(tag); return m ? decode(m[1]) : null; };
const path = (url) => url.replace(BASE, "") || "/";

/** The words a visitor reads: no scripts, styles or tags. */
function visibleText(html) {
  return decode(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
}

// Wording the brand guide rules out (docs/BRAND.md, Voice). Every hit is a note for a person to judge,
// never an error. Two things are left out, the same as in scripts/seo-audit.ts: reviews, which are the
// client's own words, and the About page line the owner asked for by name (27 Oct 2026).
const EXEMPT = ["We use the best materials and the best labour available."];
try {
  const data = JSON.parse(await readFile(new URL("../content/reviews.json", import.meta.url), "utf8"));
  for (const r of data.reviews) if (r.text) EXEMPT.push(String(r.text).replace(/\s+/g, " ").trim());
} catch { /* no reviews file: nothing to leave out */ }
const WORDING = [
  [/\bJackson\b/, "names someone other than Ethan"],
  [/toptinroofing\.com\.au/i, "the .com.au address"],
  [/@gmail\.com/i, "a Gmail address"],
  [/\b(best|leading|premium|unbeatable|cheap|bargain|solutions|state-of-the-art)\b/i, "a word the brand guide rules out"],
  [/[a-z]!(\s|$)/i, "an exclamation mark"],
  [/\s&\s/, '"&" instead of "and"'],
  [/\s[\u2013\u2014]\s/, "a dash inside a sentence"],
];

console.log(`Checking ${BASE}\n`);

// ── 1. The basics ────────────────────────────────────────────────────────────
const home = await get(BASE + "/");
if (home.status !== 200) err("/", `the home page answered ${home.status || home.error}`);
for (const h of ["strict-transport-security", "x-content-type-options", "x-frame-options", "referrer-policy"]) {
  if (!home.headers.get(h)) err("/", `the ${h} safety header is missing`);
}
if (HOST === "toptinroofing.com") {
  for (const [from, label] of [["http://toptinroofing.com/", "http"], ["https://www.toptinroofing.com/", "www"]]) {
    const r = await get(from);
    if (![301, 308].includes(r.status) || !(r.headers.get("location") ?? "").startsWith(BASE)) err(label, `${from} does not send people to ${BASE} (answered ${r.status})`);
  }
}

const robots = await (await get(BASE + "/robots.txt")).text();
if (!/^Sitemap:\s*\S+\/sitemap\.xml/im.test(robots)) err("robots.txt", "does not list the sitemap");
if (/^Disallow:\s*\/\s*$/im.test(robots)) err("robots.txt", "blocks the whole site from search engines");
if (/^Disallow:\s*\/og\b/im.test(robots)) err("robots.txt", "blocks /og, the share image, so links on Facebook, LinkedIn and X show no picture");

const lead = await get(BASE + "/api/lead");
if (lead.status !== 405) err("/api/lead", `the quote form's address answered ${lead.status || lead.error} to a plain look (405 expected)`);

// ── 2. Every page in the sitemap ─────────────────────────────────────────────
const sitemap = await (await get(BASE + "/sitemap.xml")).text();
const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decode(m[1].trim()));
if (!pages.length) err("sitemap.xml", "lists no pages");

const links = new Map();   // internal address -> the first page that links to it
const images = new Map();  // image address -> the first page that shows it
const titles = new Map();
const descriptions = new Map();

await pool(pages, 6, async (url) => {
  const p = path(url);
  const res = await get(url);
  if (res.status !== 200) return err(p, `in the sitemap but answered ${res.status || res.error}`);
  const html = await res.text();
  const head = html.slice(0, html.indexOf("</head>") + 7);

  const title = decode((/<title>([^<]*)<\/title>/i.exec(head) ?? [])[1] ?? "");
  if (!title) err(p, "has no title");
  else {
    if (title.length > 65) note(p, `title is ${title.length} characters, Google cuts it at about 60: "${title}"`);
    if (titles.has(title)) err(p, `has the same title as ${titles.get(title)}`); else titles.set(title, p);
  }
  const metas = [...head.matchAll(/<meta[^>]+>/gi)].map((m) => m[0]);
  const desc = attr(metas.find((m) => /name="description"/i.test(m)) ?? "", "content");
  if (!desc) err(p, "has no description");
  else {
    if (desc.length > 165 || desc.length < 70) note(p, `description is ${desc.length} characters (70 to 160 reads best)`);
    if (descriptions.has(desc)) err(p, `has the same description as ${descriptions.get(desc)}`); else descriptions.set(desc, p);
  }
  if (metas.some((m) => /name="robots"/i.test(m) && /noindex/i.test(m))) err(p, "is in the sitemap but tells search engines not to list it");
  const canonical = attr((/<link[^>]+rel="canonical"[^>]*>/i.exec(head) ?? [""])[0], "href");
  if (!canonical) err(p, "has no canonical address");
  else if (canonical.replace(/\/$/, "") !== url.replace(/\/$/, "")) err(p, `canonical address is ${canonical}, not the page itself`);
  if (!metas.some((m) => /property="og:image"/i.test(m))) err(p, "has no share image");
  const h1 = (html.match(/<h1[\s>]/gi) ?? []).length;
  if (h1 !== 1) err(p, `has ${h1} main headings (h1), one expected`);
  if (!/<html[^>]+lang="en/i.test(html)) err(p, "does not say it is in English (html lang)");

  for (const m of html.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { JSON.parse(m[1]); } catch { err(p, "has structured data that does not read as JSON"); }
  }

  for (const m of html.matchAll(/<a\s[^>]*href="([^"]+)"/gi)) {
    let href = decode(m[1]).split("#")[0];
    if (!href || /^(mailto:|tel:|sms:|javascript:)/i.test(href)) continue;
    if (href.startsWith("/")) href = BASE + href;
    if (!href.startsWith(BASE)) continue;
    if (!links.has(href)) links.set(href, p);
  }
  for (const m of html.matchAll(/<img\s[^>]*src="([^"]+)"/gi)) {
    let src = decode(m[1]);
    if (src.startsWith("data:")) continue;
    if (src.startsWith("/")) src = BASE + src;
    if (src.startsWith(BASE) && !images.has(src)) images.set(src, p);
  }

  const text = visibleText(html);
  let ours = text;
  for (const e of EXEMPT) ours = ours.split(e).join(" ");
  for (const [re, what] of WORDING) {
    const hit = re.exec(ours);
    if (hit) note(p, `${what}: "…${ours.slice(Math.max(0, hit.index - 40), hit.index + 50).trim()}…"`);
  }
  if (!text.includes("0480 095 902")) note(p, "does not show the phone number 0480 095 902");
});

// ── 3. Every link and picture on those pages ─────────────────────────────────
const known = new Set(pages.map((u) => u.replace(/\/$/, "")));
await pool([...links.entries()].filter(([u]) => !known.has(u.replace(/\/$/, ""))), 8, async ([url, from]) => {
  const res = await get(url);
  if ([301, 302, 307, 308].includes(res.status)) return note(from, `links to ${path(url)}, which sends people on to ${res.headers.get("location")}. Link straight to the new page`);
  if (res.status !== 200) err(from, `links to ${path(url)}, which answered ${res.status || res.error}`);
});
await pool([...images.entries()], 8, async ([url, from]) => {
  const res = await get(url);
  if (res.status !== 200) err(from, `shows a picture that answered ${res.status || res.error}: ${path(url).slice(0, 120)}`);
});

// The home page's share image, as Facebook would fetch it
const og = attr((/<meta[^>]+property="og:image"[^>]*>/i.exec(await (await get(BASE + "/")).text()) ?? [""])[0], "content");
if (og) {
  const r = await get(og);
  if (r.status !== 200 || !(r.headers.get("content-type") ?? "").startsWith("image/")) err("/", `the share image answered ${r.status} ${r.headers.get("content-type") ?? ""}`);
}

// ── 4. Addresses from the old website still lead somewhere ───────────────────
let old = [];
try {
  old = (await readFile(new URL("../research/old-urls.txt", import.meta.url), "utf8")).split(/\r?\n/).map((l) => l.trim()).filter((l) => /^https?:\/\//.test(l));
} catch { /* no list kept: skip */ }
await pool(old, 8, async (oldUrl) => {
  const p = new URL(oldUrl).pathname.replace(/\/$/, "") || "/";
  let url = BASE + p, hops = 0, res;
  for (; hops < 5; hops++) {
    res = await get(url);
    if (![301, 302, 307, 308].includes(res.status)) break;
    url = new URL(res.headers.get("location"), url).href;
  }
  if (res.status !== 200) err(`old address ${p}`, `ends at ${path(url)} with ${res.status || res.error}`);
  else if (hops > 1) note(`old address ${p}`, `takes ${hops} hops to reach ${path(url)}`);
});

// ── Report ───────────────────────────────────────────────────────────────────
console.log(`Pages in the sitemap: ${pages.length}. Links checked: ${links.size}. Pictures checked: ${images.size}. Old addresses checked: ${old.length}.\n`);
if (notes.length) { console.log(`Notes (${notes.length}):`); for (const n of notes.sort()) console.log(`  - ${n}`); console.log(""); }
if (errors.length) { console.log(`Errors (${errors.length}):`); for (const e of errors.sort()) console.log(`  x ${e}`); console.log(""); }
console.log(errors.length ? `${errors.length} error${errors.length === 1 ? "" : "s"} to fix.` : "No errors.");
process.exit(errors.length ? 1 : 0);
