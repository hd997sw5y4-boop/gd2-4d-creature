import { inflateRaw } from "node:zlib";
import { promisify } from "node:util";
const unzip=promisify(inflateRaw);
import { cleanText } from "./_summary.js";

const UA={"User-Agent":"Mozilla/5.0 (compatible; gd2-earth-news/1.0)"};
function date(s) {
 const m=String(s||"").match(/^(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})/);
 return m?Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]):null;
}
async function fetchOK(url,signal) {
 const r=await fetch(url,{signal,headers:UA});
 if(!r.ok)throw new Error("GDELT "+r.status);
 return r;
}

async function readZipLines(response,onLine,maxLines=5000) {
 const chunks=[];let size=0;
 for await(const chunk of response.body) {
  size+=chunk.length;
  if(size>24*1024*1024)throw new Error("GDELT file too large");
  chunks.push(chunk);
 }
 const buf=Buffer.concat(chunks);
 let eocd=-1;
 for(let i=buf.length-22;i>=Math.max(0,buf.length-65557);i--) {
  if(buf.readUInt32LE(i)===0x06054b50){eocd=i;break;}
 }
 if(eocd<0)throw new Error("Invalid GDELT ZIP");
 const central=buf.readUInt32LE(eocd+16);
 if(buf.readUInt32LE(central)!==0x02014b50)throw new Error("Invalid GDELT directory");
 const method=buf.readUInt16LE(central+10),compressed=buf.readUInt32LE(central+20);
 const local=buf.readUInt32LE(central+42);
 const start=local+30+buf.readUInt16LE(local+26)+buf.readUInt16LE(local+28);
 const data=buf.subarray(start,start+compressed);
 const raw=method===8?await unzip(data,{maxOutputLength:100*1024*1024}):data;
 let offset=0,count=0;
 while(offset<raw.length&&count<maxLines) {
  let end=raw.indexOf(10,offset);
  if(end<0)end=raw.length;
  onLine(raw.toString("utf8",offset,end));
  offset=end+1;count++;
 }
}

const PLACE_ALIASES = {
  "united states": ["united states", "u.s.", "u.s.a.", "usa"],
  "united kingdom": ["united kingdom", "u.k.", "great britain"],
  "south korea": ["south korea"],
  "north korea": ["north korea"],
};

function fold(s) {
  return String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// A GDELT coordinate is usable only when that place is named in the headline.
export function locationNamedInTitle(title, place) {
  const head = String(place || "").split(",")[0].trim();
  if (!head || !title) return false;
  const hay = fold(title);
  const names = PLACE_ALIASES[fold(head)] || [head];
  for (const name of names) {
    const needle = fold(name).replace(/\./g, "");
    if (needle.length < 3 && !/^(us|uk)$/.test(needle)) continue;
    const body = escapeRe(fold(name)).replace(/\\\./g, "\\.?");
    const re = new RegExp("(?:^|[^\\p{L}\\p{N}])" + body + "(?:$|[^\\p{L}\\p{N}])", "iu");
    if (re.test(hay) || re.test(title)) return true;
  }
  // "US" / "UK" are short, so match the original headline's capitals.
  if (fold(head) === "united states" && /(?:^|[^A-Za-z])U\.?S\.?A?\.?(?:$|[^A-Za-z])/.test(title)) return true;
  if (fold(head) === "united kingdom" && /(?:^|[^A-Za-z])U\.?K\.?(?:$|[^A-Za-z])/.test(title)) return true;
  return false;
}

export function evidencedLocation(title, locations) {
  const named = locations.filter((loc) => locationNamedInTitle(title, loc.place));
  if (!named.length) return null;
  // Prefer the most specific named place: city or landmark before a country.
  named.sort((a, b) => (b.type || 0) - (a.type || 0) || b.place.length - a.place.length);
  return named[0];
}

export async function loadGdelt(hoursAgo=0) {
 const jobs=[];
 for(const translated of (hoursAgo?[false]:[false,true])) {
  const name=translated?"GDELT (multilingual)":"GDELT";
  const index="https://data.gdeltproject.org/gdeltv2/"+(translated?"lastupdate-translation.txt":"lastupdate.txt");
  jobs.push((async()=>{
   try {
    const signal=AbortSignal.timeout(7500);
    let url;
    if(hoursAgo) {
      const t=Math.floor((Date.now()-hoursAgo*3600000)/(15*60000))*15*60000;
      const stamp=new Date(t).toISOString().replace(/[-:T]/g,"").slice(0,14);
      url="https://data.gdeltproject.org/gdeltv2/"+stamp+(translated?".translation.gkg.csv.zip":".gkg.csv.zip");
    } else {
    const listing=await (await fetchOK(index,signal)).text();
    const suffix=translated?".translation.gkg.csv.zip":".gkg.csv.zip";
    const line=listing.split(/\r?\n/).find(l=>l.trim().endsWith(suffix)&& (translated||!l.includes(".translation.")));
    if(!line)throw new Error("GDELT listing unavailable");
    url=line.trim().split(/\s+/).pop().replace(/^http:/,"https:");
    }
    if(!url.startsWith("https://data.gdeltproject.org/"))throw new Error("Invalid GDELT URL");
    let response;
    try{response=await fetchOK(url,signal);}
    catch(e) {
      // A newly listed file may not yet be available; use the previous interval.
      const m=url.match(/\/(\d{14})\./);
      if(!m||!String(e.message).includes("404"))throw e;
      const previous=new Date(date(m[1])-15*60000).toISOString().replace(/[-:T]/g,"").slice(0,14);
      response=await fetchOK(url.replace(m[1],previous),signal);
    }
    const items=[];
    const perDomain=new Map();
    await readZipLines(response,line=>{
     const f=line.split("\t");
     if(f.length<27||items.length>=(hoursAgo?80:150))return;
     const titleMatch=f[26].match(/<PAGE_TITLE>([\s\S]*?)<\/PAGE_TITLE>/i);
     if(!titleMatch)return;
     const title=cleanText(titleMatch[1]);
     const link=f[4];
     if(!title||!/^https?:\/\//.test(link))return;
     const domain=f[3]||"GDELT";
     if((perDomain.get(domain)||0)>=5)return;
     const locations=[];
     for(const raw of (f[9]||"").split(";")) {
      const a=raw.split("#");
      if(a.length<5||a[3]===undefined)continue;
      const lat=Number(a[4]),lon=Number(a[5]);
      if(a[4]!==""&&a[5]!==""&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180)
       locations.push({type:Number(a[0]),place:a[1],lat,lon});
     }
     // Keep the headline even when GDELT's coordinates are not named in the title.
     // Those stories stay in the ticker and are not pinned.
     const loc=locations.length?evidencedLocation(title,locations):null;
     perDomain.set(domain,(perDomain.get(domain)||0)+1);
     const pub=f[26].match(/<PAGE_PRECISEPUBTIMESTAMP>(\d+)<\/PAGE_PRECISEPUBTIMESTAMP>/);
     const exact=date(pub?.[1]);
     const time=Number.isFinite(exact)?exact:date(f[1]);
     const lang=(f[25]||"").match(/srclc:([^;]+)/)?.[1]||"eng";
     items.push({title,summary:"",desc:"",link,time,source:domain+" · GDELT",geo:loc||undefined,language:lang,themes:f[7]||""});
    });
    if(!items.length)throw new Error("No GDELT articles");
    return {source:name,feed:index,ok:true,items};
   } catch(e){return {source:name,feed:index,ok:false,items:[]};}
  })());
 }

 return Promise.all(jobs);
}

let history=null;
export async function loadGdeltHistory() {
 if(history&&Date.now()-history.at<history.ttl)return history.data;
 const jobs=await Promise.all([30,48,66].map(h=>loadGdelt(h).then(r=>r[0])));
 const data=jobs.flatMap(r=>r.items);
 history={at:Date.now(),ttl:jobs.every(r=>r.ok)?6*3600000:15*60000,data};
 return data;
}
