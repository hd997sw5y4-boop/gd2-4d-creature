// Vercel Serverless Function: live global news with real locations.
// Headlines come from public, keyless RSS feeds (BBC, NPR, The New York Times, Al Jazeera,
// France 24, DW, CBS News, NBC News, ESPN, TechCrunch, The Verge, Ars Technica, ScienceDaily).
// Each story is pinned where a place named in its headline (GeoNames gazetteer, CC BY 4.0) is.
// Stories whose headline names no place are returned separately (unlocated) for the ticker only.

import GAZ from "./_gazetteer.json" with { type: "json" };
import COUNTRY_CODES from "./_countries.json" with { type: "json" };
import { makeSummary, trimSummary } from "./_summary.js";
const TTL_MS = 5 * 60_000;

const FEEDS = [
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/world/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/world/africa/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/world/asia/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/world/europe/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/world/latin_america/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/world/middle_east/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/politics/rss.xml"],
  ["BBC News", "world", "https://feeds.bbci.co.uk/news/uk/rss.xml"],
  ["BBC News", "business", "https://feeds.bbci.co.uk/news/business/rss.xml"],
  ["BBC News", "tech", "https://feeds.bbci.co.uk/news/technology/rss.xml"],
  ["BBC News", "science", "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml"],
  ["BBC Sport", "sports", "https://feeds.bbci.co.uk/sport/rss.xml"],
  ["BBC Sport", "sports", "https://feeds.bbci.co.uk/sport/football/rss.xml"],
  ["BBC News", "entertainment", "https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml"],
  ["BBC News", "health", "https://feeds.bbci.co.uk/news/health/rss.xml"],
  ["NPR", "world", "https://feeds.npr.org/1004/rss.xml"],
  ["NPR", "business", "https://feeds.npr.org/1006/rss.xml"],
  ["NPR", "science", "https://feeds.npr.org/1007/rss.xml"],
  ["NPR", "health", "https://feeds.npr.org/1128/rss.xml"],
  ["NPR", "world", "https://feeds.npr.org/1001/rss.xml"],
  ["The New York Times", "world", "https://rss.nytimes.com/services/xml/rss/nyt/World.xml"],
  ["The New York Times", "world", "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml"],
  ["The New York Times", "business", "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml"],
  ["The New York Times", "tech", "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml"],
  ["The New York Times", "science", "https://rss.nytimes.com/services/xml/rss/nyt/Science.xml"],
  ["The New York Times", "sports", "https://rss.nytimes.com/services/xml/rss/nyt/Sports.xml"],
  ["The New York Times", "entertainment", "https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml"],
  ["The New York Times", "health", "https://rss.nytimes.com/services/xml/rss/nyt/Health.xml"],
  ["Al Jazeera", "world", "https://www.aljazeera.com/xml/rss/all.xml"],
  ["France 24", "world", "https://www.france24.com/en/rss"],
  ["DW", "world", "https://rss.dw.com/rdf/rss-en-all"],
  ["CBS News", "world", "https://www.cbsnews.com/latest/rss/world"],
  ["CBS News", "world", "https://www.cbsnews.com/latest/rss/main"],
  ["NBC News", "world", "https://feeds.nbcnews.com/nbcnews/public/world"],
  ["ESPN", "sports", "https://www.espn.com/espn/rss/news"],
  ["TechCrunch", "tech", "https://techcrunch.com/feed/"],
  ["The Verge", "tech", "https://www.theverge.com/rss/index.xml"],
  ["Ars Technica", "tech", "https://feeds.arstechnica.com/arstechnica/index"],
  ["ScienceDaily", "science", "https://www.sciencedaily.com/rss/all.xml"],
];

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ldquo: "\u201c", rdquo: "\u201d", lsquo: "\u2018", rsquo: "\u2019", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026" };
function decode(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}
function tag(block, name) {
  const m = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return m ? m[1] : "";
}
function parseFeed(xml) {
  const out = [];
  const re = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const b = m[2];
    const title = decode(tag(b, "title"));
    let link = decode(tag(b, "link"));
    if (!link) {
      const lm = b.match(/<link[^>]*href=["']([^"']+)["']/i);
      if (lm) link = decode(lm[1]);
    }
    const desc = decode(tag(b, "description")) || decode(tag(b, "summary"));
    const dateStr = decode(tag(b, "pubDate")) || decode(tag(b, "published")) || decode(tag(b, "updated")) || decode(tag(b, "dc:date"));
    const t = Date.parse(dateStr);
    const summary = title ? makeSummary(["description", "summary", "content:encoded", "content", "media:description", "media:group"].map((name) => {
      const raw = tag(b, name);
      return name === "media:group" ? (raw && tag(raw, "media:description")) : raw;
    }), title) : "";
    if (title && /^https?:\/\//.test(link)) out.push({ title, summary, desc: desc.slice(0, 400), link, time: Number.isFinite(t) ? t : null });
  }
  return out;
}

// Category refinement by headline keywords (feed category is the default).
const CAT_RULES = [
  ["health", /\b(health|hospital|hospitals|cancer|virus|vaccine|disease|flu|covid|doctors?|patients?|nhs|medicare|mental health|dementia|obesity|measles|outbreak|medical|medicine|drug trial)\b/i],
  ["sports", /\b(football|soccer|cricket|tennis|golf|rugby|nba|nfl|mlb|nhl|premier league|champions league|olympic|olympics|world cup|grand prix|formula 1|f1|boxing|ufc|match|coach|striker|midfielder|wicket|innings|playoffs?|quarter-?final|semi-?final|transfer|ballon)\b/i],
  ["tech", /\b(ai|a\.i\.|artificial intelligence|tech|technology|cyber|cyber-?attack|hackers?|hacked|smartphone|iphone|software|app|apps|chip|chips|semiconductor|robot|robots|data cent(?:er|re)s?|openai|internet|social media|crypto)\b/i],
  ["science", /\b(scientists?|science|study|researchers?|nasa|space|asteroid|climate|species|fossil|planet|telescope|quantum|physics|archaeolog\w*|dinosaur|ocean|glacier|sea ice|eclipse)\b/i],
  ["business", /\b(economy|economic|markets?|stocks?|shares|inflation|interest rates?|bank|banks|trade|tariffs?|company|companies|profits?|jobs|unemployment|prices|oil prices|investors?|billion|merger|takeover|ceo)\b/i],
  ["entertainment", /\b(film|movie|movies|actor|actress|singer|album|music|band|tv|television|series|oscar|oscars|grammy|celebrity|hollywood|netflix|box office|theatre|theater|comedian|festival)\b/i],
];
function refineCategory(title, base) {
  if (base !== "world") return base;
  for (const [cat, rx] of CAT_RULES) if (rx.test(title)) return cat;
  return "world";
}

const PREP_STRONG = new Set(["in", "at", "near", "across", "inside", "outside", "around", "throughout", "into"]);
const PREP_WEAK = new Set(["on", "off", "over", "towards", "toward"]);
const US_WORDS = new Set(["US", "U.S.", "USA", "U.S.A.", "American", "Americans"]);

function lookup(sub) {
  const { places, alias, dem } = GAZ;
  let key = sub;
  let demonym = false;
  if (alias[key]) key = alias[key];
  if (dem[key]) { key = dem[key]; demonym = true; }
  if (dem[sub]) { key = dem[sub]; demonym = true; }
  const p = places[key];
  if (!p) return null;
  return { lat: p[0], lon: p[1], label: p[2], kind: p[3], demonym };
}

function locate(title) {
  const hits = [];
  const re = /\b([A-Z][\w'.\u2019-]*(?:\s+(?:[A-Z][\w'.\u2019-]*|of|the|and|de)){0,3})/g;
  let m;
  while ((m = re.exec(title))) {
    const words = m[1].split(/\s+/);
    let found = false;
    for (let n = words.length; n >= 1 && !found; n--) {
      for (let s = 0; s + n <= words.length && !found; s++) {
        const sub = words.slice(s, s + n).join(" ").replace(/^[.'\u2019-]+|[.'\u2019,-]+$/g, "").replace(/[\u2019']s$/, "");
        if (!sub) continue;
        const hit = lookup(sub);
        if (!hit) continue;
        const idx = title.indexOf(sub, m.index);
        const before = title.slice(0, idx < 0 ? m.index : idx).trim().split(/\s+/);
        const prev = (before[before.length - 1] || "").toLowerCase().replace(/[^a-z]/g, "");
        let score = 0;
        if (PREP_STRONG.has(prev)) score += 3;
        else if (PREP_WEAK.has(prev)) score += 1.5;
        if (hit.kind === "c" && !hit.demonym && hit.label.includes(",")) score += 1;
        if (hit.demonym) score -= 1.5;
        if (US_WORDS.has(sub)) score -= 0.5;
        hits.push({ pos: idx < 0 ? m.index : idx, score, sub, hit });
        found = true;
      }
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) => b.score - a.score || a.pos - b.pos);
  return hits[0];
}

function countryOf(label) {
  const name = String(label || "").trim();
  if (COUNTRY_CODES[name]) return COUNTRY_CODES[name];
  const parts = name.split(", ");
  return COUNTRY_CODES[parts[parts.length - 1].trim()] || null;
}

let cache = null;
let cacheAt = 0;
let pending = null;

async function build() {
  const results = await Promise.allSettled(FEEDS.map(async ([source, cat, url]) => {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; gd2-earth-news/1.0)", Accept: "application/rss+xml, application/xml, text/xml, */*" },
    });
    if (!r.ok) throw new Error(source + " " + r.status);
    return { source, cat, items: parseFeed(await r.text()) };
  }));
  const sources = [];
  const seen = new Map();
  results.forEach((res, i) => {
    const [source, cat] = FEEDS[i];
    if (res.status !== "fulfilled") { sources.push({ source, feed: FEEDS[i][2], ok: false }); return; }
    sources.push({ source, feed: FEEDS[i][2], ok: true, items: res.value.items.length });
    for (const it of res.value.items) {
      const key = it.title.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 90);
      if (!key) continue;
      if (seen.has(key)) {
        const prev = seen.get(key);
        if (!prev.summary && it.summary) prev.summary = it.summary;
        continue;
      }
      seen.set(key, { ...it, source, cat: refineCategory(it.title, cat) });
    }
  });
  const located = [];
  const unlocated = [];
  const now = Date.now();
  for (const it of seen.values()) {
    if (it.time && (it.time > now + 3600e3 || now - it.time > 4 * 86400e3)) continue;
    const link = it.link.replace(/[?&]at_medium=RSS&at_campaign=rss/, "");
    const base = { title: it.title, ...(it.summary ? { summary: it.summary } : {}), link, source: it.source, time: it.time ? new Date(it.time).toISOString() : null, category: it.cat };
    let loc = locate(it.title);
    if (!loc && it.desc) {
      // Fallback: a description phrase like "in <Place>" or "near <Place>".
      const dm = it.desc.match(/\b(?:in|at|near)\s+([A-Z][\w'.\u2019-]*(?:\s+[A-Z][\w'.\u2019-]*){0,2})/);
      if (dm) loc = locate(dm[1]);
    }
    if (loc) located.push({ ...base, lat: loc.hit.lat, lon: loc.hit.lon, place: loc.hit.label, matched: loc.sub, country: countryOf(loc.hit.label) });
    else unlocated.push(base);
  }
  const byTime = (a, b) => (Date.parse(b.time || 0) || 0) - (Date.parse(a.time || 0) || 0);
  located.sort(byTime);
  unlocated.sort(byTime);
  const okCount = sources.filter((s) => s.ok).length;
  return {
    updated: new Date().toISOString(),
    feedsOk: okCount,
    feedsTotal: FEEDS.length,
    locatedCount: located.length,
    stories: located.slice(0, 600),
    unlocated: unlocated.slice(0, 80),
    sources,
    attribution: "Headlines link to their publishers. Locations are places named in each headline, geocoded with GeoNames.",
  };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  try {
    const now = Date.now();
    if (!cache || now - cacheAt > TTL_MS) {
      if (!pending) pending = build().finally(() => { pending = null; });
      const fresh = await pending;
      if (fresh.feedsOk > 0) { cache = fresh; cacheAt = Date.now(); }
      else if (!cache) throw new Error("All news feeds failed");
    }
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=300");
    res.status(200).json({ ...cache, cachedSeconds: Math.round((Date.now() - cacheAt) / 1000) });
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ error: "Live news feeds unavailable", detail: String(err && err.message || err), stories: [] });
  }
}
