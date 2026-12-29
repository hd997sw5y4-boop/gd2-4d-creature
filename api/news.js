// Vercel Serverless Function: live global news with real locations.
// Headlines come from public, keyless RSS feeds (BBC, NPR, The New York Times, Al Jazeera,
// France 24, DW, CBS News, NBC News, ESPN, TechCrunch, The Verge, Ars Technica, ScienceDaily).
// Each story is pinned where a place named in its headline (GeoNames gazetteer, CC BY 4.0) is.
// Stories whose headline names no place are returned separately (unlocated) for the ticker only.

import GAZ from "./_gazetteer.json" with { type: "json" };
import COUNTRY_CODES from "./_countries.json" with { type: "json" };
import { makeSummary, trimSummary } from "./_summary.js";
import { loadGdelt, loadGdeltHistory, locationNamedInTitle } from "./_gdelt.js";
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
  ["Sky News", "world", "https://feeds.skynews.com/feeds/rss/world.xml"],
  ["Sky News", "business", "https://feeds.skynews.com/feeds/rss/business.xml"],
  ["Euronews", "world", "https://www.euronews.com/rss"],
  ["ABC News", "world", "https://abcnews.go.com/abcnews/topstories"],
  ["ABC News", "world", "https://abcnews.go.com/abcnews/usheadlines"],
  ["CBC News", "world", "https://www.cbc.ca/webfeed/rss/rss-topstories"],
  ["ABC Australia", "world", "https://www.abc.net.au/news/feed/51120/rss.xml"],
  ["South China Morning Post", "world", "https://www.scmp.com/rss/91/feed"],
  ["Times of India", "world", "https://timesofindia.indiatimes.com/rssfeedstopstories.cms"],
  ["Times of India", "world", "https://timesofindia.indiatimes.com/rssfeeds/296589292.cms"],
  ["The Japan Times", "world", "https://www.japantimes.co.jp/feed/"],
  ["Africanews", "world", "https://www.africanews.com/feed/rss"],
  ["MercoPress", "world", "https://en.mercopress.com/rss/"],
  ["Buenos Aires Times", "world", "https://www.batimes.com.ar/feed"],
  ["Los Angeles Times", "world", "https://www.latimes.com/california/rss2.0.xml"],
  ["The Texas Tribune", "world", "https://www.texastribune.org/feeds/main/"],
  ["SFGATE", "world", "https://www.sfgate.com/bayarea/feed/Bay-Area-News-429.php"],
  ["Seattle Times", "world", "https://www.seattletimes.com/feed/"],
  ["Honolulu Civil Beat", "world", "https://www.civilbeat.org/feed/"],
  ["Colorado Public Radio", "world", "https://www.cpr.org/feed/"],
  ["NASA", "science", "https://www.nasa.gov/news-release/feed/"],
  ["Chicago Sun-Times", "world", "https://chicago.suntimes.com/rss/index.xml"],
  ["The New York Times", "world", "https://rss.nytimes.com/services/xml/rss/nyt/US.xml"],
  ["Space.com", "science", "https://www.space.com/feeds/all"],
  ["New Scientist", "science", "https://www.newscientist.com/feed/home/"],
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
    const zones={UT:"+0000",UTC:"+0000",GMT:"+0000",EST:"-0500",EDT:"-0400",CST:"-0600",CDT:"-0500",MST:"-0700",MDT:"-0600",PST:"-0800",PDT:"-0700",IST:"+0530"};
    let t=NaN;
    for(const name of ["pubDate","published","dc:date","atom:published","updated","atom:updated"]) {
      const value=decode(tag(b,name));
      if(!value)continue;
      const candidate=Date.parse(value.replace(/\b(UT|UTC|GMT|EST|EDT|CST|CDT|MST|MDT|PST|PDT|IST)$/,z=>zones[z]));
      if(Number.isFinite(candidate)){t=candidate;break;}
    }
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
        const prevRaw = title.slice(0, idx < 0 ? m.index : idx).trim().split(/\s+/).pop() || "";
        // "Lok Sabha" is not the Libyan city of Sabha. A one-word city match inside a
        // longer capitalized name is left unpinned unless that full name is itself a place.
        if (n === 1 && hit.kind === "c" && hit.label.includes(",") && /^[A-Z]/.test(prevRaw) && !lookup(prevRaw + " " + sub)) continue;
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

function titleKey(title) {
 return String(title||"").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
}
function linkKey(link) {
 try {
  const u=new URL(link);
  for(const k of [...u.searchParams.keys()])if(/^utm_|^at_|^fbclid$|^gclid$/i.test(k))u.searchParams.delete(k);
  return u.hostname.replace(/^www\./,"")+u.pathname.replace(/\/$/,"")+u.search;
 } catch{return link;}
}
function gdeltCategory(it) {
 const c=refineCategory(it.title,"world");
 if(c!=="world")return c;
 const t=it.themes||"";
 if(/NATURAL_DISASTER|HEALTH_|MEDICAL/.test(t))return refineCategory(it.title,"health");
 if(/SCIENCE_|ENV_|SPACE/.test(t))return "science";
 if(/ECON_/.test(t))return "business";
 if(/CYBER|TECHNOLOGY/.test(t))return "tech";
 if(/SPORTS/.test(t))return "sports";
 return "world";
}
function balanced(list,limit) {
 if(list.length<=limit)return list;
 const groups=new Map();
 for(const it of list) {
  const key=it.gdelt?"GDELT:"+it.source:it.source;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(it);
 }
 const arrays=[...groups.values()],out=[];
 // Take recent batches while retaining coverage from every publisher.
 for(let round=0;out.length<limit;round++) {
  let any=false;
  for(const arr of arrays) {
   for(let j=0;j<3;j++) {
    const it=arr[round*3+j];
    if(it){out.push(it);any=true;}
    if(out.length>=limit)break;
   }
   if(out.length>=limit)break;
  }
  if(!any)break;
 }
 return out;
}

async function build() {
  const gdeltPromise=loadGdelt();
  const results = await Promise.allSettled(FEEDS.map(async ([source, cat, url]) => {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(6000),
      headers: source === "New Scientist" ? { Accept: "application/rss+xml,application/xml;q=0.9,*/*;q=0.8" } : { "User-Agent": "Mozilla/5.0 (compatible; gd2-earth-news/1.0)", Accept: "*/*" },
    });
    if (!r.ok) throw new Error(source + " " + r.status);
    const items=parseFeed(await r.text());
    if(!items.length)throw new Error(source+" empty feed");
    items.sort((a,b)=>(b.time||0)-(a.time||0));
    return { source, cat, items:items.slice(0,30) };
  }));

  const gdelt=await gdeltPromise;
  const now=Date.now();
  const sources=[];
  const seen=new Map(),links=new Map();
  const located=[],unlocated=[];

  function add(it,source,cat,isGdelt=false) {
   const normal=titleKey(it.title);
   if(!normal)return;
   if(it.time&&(it.time>now+3600e3||now-it.time>4*86400e3))return;
   const link=it.link.replace(/[?&]at_medium=RSS&at_campaign=rss/,"");
   const lk=linkKey(link);
   const prev=seen.get(normal)||links.get(lk);
   // Exact repeats stay collapsed here. Near-duplicate events are grouped later
   // so the card can say how many outlets covered the same story.
   if(prev){if(!prev.summary&&it.summary)prev.summary=it.summary;return;}

   const category=isGdelt?gdeltCategory(it):refineCategory(it.title,cat);
   const base={title:it.title,...(it.summary?{summary:it.summary}:{}),link,source,
      time:it.time?new Date(it.time).toISOString():null,category,
      ...(isGdelt?{gdelt:true,language:it.language||""}:{})};
   let loc=null;
   // Pin only when the headline, or a dateline at the start of the summary, names the place.
   if(it.geo&&locationNamedInTitle(it.title,it.geo.place))loc={hit:{...it.geo,label:it.geo.place}};
   if(!loc)loc=locate(it.title);
   if(!loc&&it.desc) {
     const dateline=it.desc.match(/^([A-Z][\w'.\u2019-]+(?:\s+[A-Z][\w'.\u2019-]+){0,3})\s*(?:,\s*[A-Z][\w'.\u2019-]+(?:\s+[A-Z][\w'.\u2019-]+){0,2})?\s*[—–-]/);
     if(dateline)loc=locate(dateline[1]);
   }
   let story=base;
   if(loc) {
     let country=countryOf(loc.hit.label);
     if(!country&&it.geo) {
       const parts=loc.hit.label.split(",").map(x=>x.trim());
       country=countryOf(parts[parts.length-1]);
     }
     story={...base,lat:loc.hit.lat,lon:loc.hit.lon,place:loc.hit.label,...(loc.sub?{matched:loc.sub}:{}),country};
     located.push(story);
   } else unlocated.push(story);
   seen.set(normal,story);links.set(lk,story);
  }

  results.forEach((res,i)=>{
   const [source,cat,feed]=FEEDS[i];
   if(res.status!=="fulfilled"){sources.push({source,feed,ok:false});return;}
   sources.push({source,feed,ok:true,items:res.value.items.length});
   for(const it of res.value.items)add(it,source,cat);
  });
  // Interleave English and translated GDELT articles.
  for(const g of gdelt)sources.push({source:g.source,feed:g.feed,ok:g.ok,items:g.items.length});
  for(let i=0;i<150;i++)for(const g of gdelt)if(g.items[i])add(g.items[i],g.items[i].source,"world",true);

   return {
    updated:new Date().toISOString(),
    feedsOk:sources.filter(x=>x.ok).length,
    feedsTotal:sources.length,
    rssFeedsOk:sources.slice(0,FEEDS.length).filter(x=>x.ok).length,
    rssFeedsTotal:FEEDS.length,
    locatedCount:located.length,
    stories:located,unlocated,sources,
    attribution:"Headlines link to their publishers. Locations: GeoNames and GDELT Project."
   };
}

// Warm function instances retain stories across refreshes. Cold instances rebuild
// from the current RSS feeds, RSS archives still present in those feeds, and GDELT.
const HISTORY_MS=72*3600000;
let history=new Map();
let historyStarted=new Date().toISOString();
function storyTime(s) {
 if(!s.time)return NaN;
 return Date.parse(s.time);
}
function mergeHistory(items) {
 const now=Date.now();
 for(const [key,s] of history) {
  const reference=Number.isFinite(storyTime(s))?storyTime(s):s.seenAt;
  if(now-reference>HISTORY_MS)history.delete(key);
 }
 const titles=new Map();
 for(const [key,s] of history)titles.set(titleKey(s.title),key);
 for(const entry of items) {
  const s=entry.story||entry;
  const link=linkKey(s.link),title=titleKey(s.title);
  const previousKey=history.has(link)?link:titles.get(title);
  const previous=previousKey?history.get(previousKey):null;
  const t=storyTime(s);
  if(Number.isFinite(t)&&now-t>HISTORY_MS)continue;
  if(previous) {
   // Do not make an existing story appear new merely because a feed updated it.
   const old=storyTime(previous);
   const time=Number.isFinite(old)&&Number.isFinite(t)?new Date(Math.min(old,t)).toISOString():(Number.isFinite(old)?previous.time:s.time);
   const preferred=s.lat!=null?s:previous.lat!=null?previous:s;
   history.set(previousKey,{...preferred,summary:s.summary||previous.summary||undefined,time:time||null,seenAt:previous.seenAt});
  } else {
   history.set(link,{...s,seenAt:now});
   titles.set(title,link);
  }
 }
 if(history.size>6000) {
  const kept=[...history.entries()].sort((a,b)=>(storyTime(b[1])||b[1].seenAt)-(storyTime(a[1])||a[1].seenAt)).slice(0,6000);
  history=new Map(kept);
 }
}
function inWindow(s,hours,now=Date.now()) {
 const t=storyTime(s);
 if(!Number.isFinite(t))return hours===72;
 return now-t<=hours*3600000;
}
const byTime=(a,b)=>(Date.parse(b.time)||0)-(Date.parse(a.time)||0);
const EVENT_STOP=new Set(["the","and","for","with","from","after","says","said","over","into","about","that","this","have","has","was","were","will","news","says"]);
function eventTokens(title) {
 return [...new Set(titleKey(title).split(" ").filter(w=>w.length>2&&!EVENT_STOP.has(w)))];
}
function sameEvent(a,b) {
 const ta=Date.parse(a.time),tb=Date.parse(b.time);
 if(Number.isFinite(ta)&&Number.isFinite(tb)&&Math.abs(ta-tb)>36*3600000)return false;
 const A=eventTokens(a.title),B=eventTokens(b.title);
 if(A.length<3||B.length<3)return false;
 const setB=new Set(B);
 let common=0;
 for(const w of A)if(setB.has(w))common++;
 const jac=common/(A.length+B.length-common);
 if(common<3||jac<0.5)return false;
 if(a.lat==null||b.lat==null)return true;
 const dlat=(a.lat-b.lat)*111;
 const dlon=(a.lon-b.lon)*111*Math.cos(((a.lat+b.lat)/2)*Math.PI/180);
 const km=Math.hypot(dlat,dlon);
 if(km<=180)return true;
 return !!(a.country&&a.country===b.country&&km<=500&&jac>=0.62);
}
function betterStory(a,b) {
 const score=s=>(s.summary?4:0)+(s.lat!=null?2:0)+(s.gdelt?0:1);
 const d=score(b)-score(a);
 if(d)return d>0?b:a;
 return (Date.parse(a.time)||0)<=(Date.parse(b.time)||0)?a:b;
}
function groupStories(list) {
 const parent=list.map((_,i)=>i);
 const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
 const index=new Map();
 list.forEach((story,i)=>{
  for(const w of eventTokens(story.title)) {
   if(!index.has(w))index.set(w,[]);
   index.get(w).push(i);
  }
 });
 for(let i=0;i<list.length;i++) {
  const seen=new Set();
  for(const w of eventTokens(list[i].title)) {
   for(const j of index.get(w)||[]) {
    if(j<=i||seen.has(j))continue;
    seen.add(j);
    if(sameEvent(list[i],list[j]))parent[find(j)]=find(i);
   }
  }
 }
 const groups=new Map();
 list.forEach((story,i)=>{
  const root=find(i);
  if(!groups.has(root))groups.set(root,[]);
  groups.get(root).push(story);
 });
 const out=[];
 for(const members of groups.values()) {
  let best=members[0];
  for(const s of members)best=betterStory(best,s);
  const also=[];
  const seenSrc=new Set([best.source+"|"+best.link]);
  for(const s of members) {
   if(s===best)continue;
   const key=s.source+"|"+s.link;
   if(seenSrc.has(key))continue;
   seenSrc.add(key);
   also.push({title:s.title,source:s.source,link:s.link,time:s.time||null});
   if(also.length>=6)break;
  }
  const sources=new Set(members.map(s=>s.source));
  out.push(also.length?{...best,coveredBy:sources.size,also}:best);
 }
 return out;
}
function selectWindow(hours,legacy=false) {
 const now=Date.now();
 const all=groupStories([...history.values()].filter(s=>legacy||inWindow(s,hours,now)));
 let chosen;
 if(hours===72) {
  // Give each day room so older stories are not crowded out by the latest news.
  chosen=[];
  const buckets=[[],[],[],[],[]];
  for(const s of [...all].sort(byTime)) {
   const age=(now-storyTime(s))/3600000;
   const i=!Number.isFinite(age)?4:age<=24?0:age<=48?1:2;
   buckets[i].push(s);
  }
  const caps=[420,180,140,0,20];
  buckets.forEach((bucket,i)=>chosen.push(...balanced(bucket,caps[i])));
  const used=new Set(chosen);
  if(chosen.length<800)chosen.push(...[...all].sort((x,y)=>Number(x.lat==null)-Number(y.lat==null)||byTime(x,y)).filter(s=>!used.has(s)));
  chosen=chosen.slice(0,800);
 } else {
  const sorted=[...all].sort(byTime);
  const located=sorted.filter(s=>s.lat!=null),unlocated=sorted.filter(s=>s.lat==null);
  const rss=located.filter(s=>!s.gdelt),geo=located.filter(s=>s.gdelt);
  chosen=[...balanced(geo,180),...balanced(rss,560),...balanced(unlocated,60)];
  if(chosen.length<800) {
   const used=new Set(chosen);
   const rest=[...located,...unlocated].filter(s=>!used.has(s));
   // Keep the ticker supplied, without letting unpinned stories crowd out the map.
   chosen.push(...rest.filter(s=>s.lat!=null).slice(0,800-chosen.length));
   const unlocatedRoom=Math.max(0,80-chosen.filter(s=>s.lat==null).length);
   chosen.push(...rest.filter(s=>s.lat==null).slice(0,Math.min(unlocatedRoom,800-chosen.length)));
  }
 }
 chosen.sort(byTime);
 const clean=s=>{const {seenAt,...rest}=s;if(!rest.summary)delete rest.summary;return rest;};
 const stories=chosen.filter(s=>s.lat!=null).map(clean);
 const unlocated=chosen.filter(s=>s.lat==null).map(clean);
 const times=[...history.values()].map(storyTime).filter(Number.isFinite);
 return {
  ...cache,windowHours:hours,
  stories,unlocated,
  gdeltCount:stories.filter(s=>s.gdelt).length,
  coverage:{
   stored:history.size,
   oldest:times.length?new Date(Math.min(...times)).toISOString():null,
   olderThan24h:[...history.values()].filter(s=>now-storyTime(s)>24*3600000&&now-storyTime(s)<=HISTORY_MS).length,
   olderThan48h:[...history.values()].filter(s=>now-storyTime(s)>48*3600000&&now-storyTime(s)<=HISTORY_MS).length,
   historyStarted
  }
 };
}

function locateHistory(items) {
 const stories=[],unlocated=[];
 for(const it of items) {
  if(!Number.isFinite(it.time))continue;
  const story={title:it.title,link:it.link,source:it.source,time:new Date(it.time).toISOString(),
   category:gdeltCategory(it),gdelt:true,language:it.language||""};
  if(it.geo&&locationNamedInTitle(it.title,it.geo.place)) {
   const parts=it.geo.place.split(",");
   stories.push({...story,lat:it.geo.lat,lon:it.geo.lon,place:it.geo.place,
    country:countryOf(it.geo.place)||countryOf(parts[parts.length-1].trim())});
  } else unlocated.push(story);
 }
 return {stories,unlocated};
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  try {
    const now = Date.now();
    const u=new URL(req.url||"/api/news","http://localhost");
    const raw=String(req.query?.hours??u.searchParams.get("hours")??"");
    const hours=[1,6,24,72].includes(Number(raw))?Number(raw):24;
    if (!cache || now - cacheAt > TTL_MS) {
      if (!pending) pending = build().then(fresh=>{
        if(fresh.feedsOk>0) {
          mergeHistory([...fresh.stories,...fresh.unlocated]);
          const {stories,unlocated,...meta}=fresh;
          cache=meta;cacheAt=Date.now();
        }
        return fresh;
      }).finally(() => { pending = null; });
      const fresh = await pending;
      if(!cache&&!fresh.feedsOk)throw new Error("All news feeds failed");
    }
    if(hours===72) {
      const older=await loadGdeltHistory();
      const {stories,unlocated}=locateHistory(older);
      mergeHistory([...stories,...unlocated]);
    }
    let payload=selectWindow(hours,!raw);
    // Legacy clients without a time parameter still receive undated stories.
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=300");
    res.status(200).json({ ...payload, cachedSeconds: Math.round((Date.now() - cacheAt) / 1000) });
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ error: "Live news feeds unavailable", detail: String(err && err.message || err), stories: [] });
  }
}
