import { usWebcams, serveCamera } from "./_webcams.js";

// Keyless live globe layers. Each layer is loaded only when enabled.
const cache = new Map();
const pending = new Map();
const D = Math.PI / 180;
const num = (v, n = 3) => Number.isFinite(Number(v)) ? Number(Number(v).toFixed(n)) : 0;
const valid = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

async function request(url, type = "json", timeout = 9000) {
  const r = await fetch(url, {
    headers: { "User-Agent": "LiveEarthGlobe/1.0", "Accept-Encoding": "gzip", "Accept": "*/*" },
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) throw new Error("Upstream " + r.status);
  return type === "text" ? r.text() : r.json();
}
function parseTLE(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].startsWith("1 ") || !lines[i + 1].startsWith("2 ")) continue;
    const a = lines[i], b = lines[i + 1];
    const name = (i > 0 && !lines[i - 1].startsWith("1 ") && !lines[i - 1].startsWith("2 ")) ? lines[i - 1].trim() : a.slice(2, 7).trim();
    const yy = Number(a.slice(18, 20));
    const year = yy < 57 ? 2000 + yy : 1900 + yy;
    const epoch = Date.UTC(year, 0, 1) + (Number(a.slice(20, 32)) - 1) * 86400000;
    const rec = [name, epoch, Number(b.slice(8,16)), Number(b.slice(17,25)), Number("0." + b.slice(26,33).trim()),
      Number(b.slice(34,42)), Number(b.slice(43,51)), Number(b.slice(52,63))];
    if (rec.slice(1).every(Number.isFinite) && rec[7] > 0) out.push(rec);
    i++;
  }
  return out;
}
function sample(list, n) {
  if (list.length <= n) return list;
  return Array.from({ length: n }, (_, i) => list[Math.floor(i * list.length / n)]);
}
async function eonet() {
  const old = cache.get("_eonet");
  if (old && Date.now() - old.at < 600000) return old.data;
  const data = await request("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=1000");
  cache.set("_eonet", { at: Date.now(), data });
  return data;
}
function eventPoint(e) {
  const gs = e.geometry || [];
  for (let i = gs.length - 1; i >= 0; i--) {
    const g = gs[i];
    let c = g.coordinates;
    if (g.type === "Polygon" && Array.isArray(c) && c[0]?.length) c = c[0][0];
    if (Array.isArray(c) && valid(c[1], c[0])) return { lat: c[1], lon: c[0], date: g.date, mag: g.magnitudeValue, unit: g.magnitudeUnit };
  }
  return null;
}
const CITIES = [
 ["New York",40.71,-74],["Los Angeles",34.05,-118.24],["Chicago",41.88,-87.63],["Toronto",43.65,-79.38],["Vancouver",49.28,-123.12],
 ["Mexico City",19.43,-99.13],["Bogotá",4.71,-74.07],["Lima",-12.05,-77.04],["São Paulo",-23.55,-46.63],["Buenos Aires",-34.60,-58.38],
 ["Santiago",-33.45,-70.67],["London",51.51,-0.13],["Paris",48.86,2.35],["Madrid",40.42,-3.70],["Berlin",52.52,13.40],
 ["Rome",41.90,12.50],["Oslo",59.91,10.75],["Reykjavík",64.15,-21.94],["Kyiv",50.45,30.52],["Moscow",55.76,37.62],
 ["Istanbul",41.01,28.98],["Cairo",30.04,31.24],["Lagos",6.52,3.38],["Nairobi",-1.29,36.82],["Kinshasa",-4.44,15.27],
 ["Johannesburg",-26.20,28.05],["Casablanca",33.57,-7.59],["Addis Ababa",9.03,38.74],["Dubai",25.20,55.27],["Tehran",35.69,51.39],
 ["Riyadh",24.71,46.68],["Delhi",28.61,77.21],["Mumbai",19.08,72.88],["Dhaka",23.81,90.41],["Bangkok",13.76,100.50],
 ["Singapore",1.35,103.82],["Jakarta",-6.21,106.85],["Manila",14.60,120.98],["Beijing",39.90,116.40],["Shanghai",31.23,121.47],
 ["Seoul",37.57,126.98],["Tokyo",35.68,139.69],["Ulaanbaatar",47.89,106.91],["Almaty",43.24,76.89],["Novosibirsk",55.01,82.93],
 ["Sydney",-33.87,151.21],["Perth",-31.95,115.86],["Auckland",-36.85,174.76],["Honolulu",21.31,-157.86],["Anchorage",61.22,-149.90],
 ["Denver",39.74,-104.99],["Miami",25.76,-80.19]
];

const LAYERS = {
 earthquakes: { ttl: 120, source: "USGS", async get() {
   const d = await request("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson");
   return { items: d.features.filter(f => f.geometry && valid(f.geometry.coordinates[1], f.geometry.coordinates[0])).map(f => {
     const [lon,lat,depth] = f.geometry.coordinates, p=f.properties;
     return { lat,lon,title:"Magnitude " + (p.mag ?? "?") + " earthquake", sub:p.place || "", detail:"Depth " + num(depth,1) + " km", mag:p.mag ?? 0, time:p.time, url:p.url };
   }) };
 }},
 flights: { ttl: 300, source: "OpenSky Network", async get() {
   let d;
   try { d=await request("https://opensky-network.org/api/states/all", "json", 8000); }
   catch {
     // OpenSky can reject requests from hosting providers; use public ADS-B data around major hubs.
     const hubs=[[40.7,-74],[34,-118.2],[41.9,-87.6],[51.5,-.1],[48.1,11.5],[25.2,55.3],[28.6,77.2],[35.7,139.7],[1.3,103.8],[-23.5,-46.6],[-33.9,151.2],[30,31.2]];
     const results=await Promise.allSettled(hubs.map(([lat,lon])=>request("https://api.adsb.lol/v2/point/"+lat+"/"+lon+"/250","json",8000)));
     const seen=new Map();
     for(const result of results) {
       if(result.status!=="fulfilled")continue;
       for(const ac of result.value.ac||result.value.aircraft||[]) {
         if(!valid(ac.lat,ac.lon)||ac.alt_baro==="ground"||seen.has(ac.hex))continue;
         const alt=typeof ac.alt_baro==="number"?Math.round(ac.alt_baro*0.3048):null;
         seen.set(ac.hex,{lat:num(ac.lat,2),lon:num(ac.lon,2),title:(ac.flight||ac.r||ac.hex||"Aircraft").trim(),
           sub:ac.t||"",detail:(alt!=null?alt.toLocaleString("en-US")+" m altitude":"Altitude unknown")+(typeof ac.gs==="number"?" · "+Math.round(ac.gs*1.852)+" km/h":""),
           heading:num(ac.track,0)});
       }
     }
     const items=[...seen.values()];
     if(!items.length)throw new Error("Flight feeds unavailable");
     return {items:sample(items,5000),total:items.length,source:"adsb.lol · major aviation hubs"};
   }
   const items=(d.states || []).filter(s => valid(s[6],s[5]) && !s[8]).map(s => ({
     lat:num(s[6],2),lon:num(s[5],2),title:(s[1]||"").trim() || s[0].toUpperCase(),
     sub:s[2] || "", detail:(s[7] != null ? Math.round(s[7]).toLocaleString("en-US")+" m altitude" : "Altitude unknown") + (s[9] != null ? " · "+Math.round(s[9]*3.6)+" km/h" : ""),
     heading:num(s[10],0)
   }));
   return {items:sample(items,5000),total:items.length,observed:d.time ? new Date(d.time*1000).toISOString():null};
 }},
 wildfires: { ttl:600, source:"NASA EONET", async get() {
   const d=await eonet();
   const items=[];
   for(const e of d.events||[]) {
     if(!e.categories?.some(c=>c.id==="wildfires")) continue;
     const p=eventPoint(e); if(!p) continue;
     items.push({lat:p.lat,lon:p.lon,title:e.title,sub:"Active wildfire",time:p.date,url:e.link});
   }
   return {items};
 }},
 disasters: { ttl:600, source:"NASA EONET · GDACS", async get() {
   const results=await Promise.allSettled([
     eonet(),
     request("https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC,FL,VO,DR,WF,EQ")
   ]);
   if(results.every(r=>r.status==="rejected")) throw new Error("Disaster feeds unavailable");
   const items=[];
   if(results[0].status==="fulfilled") {
     for(const e of results[0].value.events||[]) {
       const cat=e.categories?.[0];
       if(!cat || cat.id==="wildfires") continue;
       const p=eventPoint(e); if(!p) continue;
       const kind=cat.id==="severeStorms"?"storm":cat.id==="volcanoes"?"volcano":cat.id==="floods"?"flood":"other";
       items.push({lat:p.lat,lon:p.lon,title:e.title,sub:cat.title,kind,time:p.date,url:e.link,
         detail:p.mag!=null ? p.mag+" "+(p.unit||"") : ""});
     }
   }
   if(results[1].status==="fulfilled") {
     for(const f of results[1].value.features||[]) {
       const p=f.properties||{}, c=f.geometry?.coordinates;
       if(!c || !valid(c[1],c[0]) || p.iscurrent!=="true" || p.eventtype==="WF") continue;
       const end=Date.parse(p.todate || p.fromdate || "");
       if(Number.isFinite(end) && Date.now()-end>7*86400000) continue;
       const kind=({TC:"storm",FL:"flood",VO:"volcano",EQ:"quake"})[p.eventtype]||"other";
       items.push({lat:c[1],lon:c[0],title:p.name||p.eventname||"Natural disaster",sub:"GDACS · "+(p.alertlevel||"")+" alert",kind,time:p.todate||p.fromdate,url:p.url?.report});
     }
   }
   return {items};
 }},
 iss: { ttl:15, source:"Where the ISS at", async get() {
   let pos;
   try { pos=await request("https://api.wheretheiss.at/v1/satellites/25544", "json", 7000); }
   catch {
     const d=await request("https://api.open-notify.org/iss-now.json");
     pos={latitude:Number(d.iss_position.latitude),longitude:Number(d.iss_position.longitude),altitude:420,timestamp:d.timestamp};
   }
   let tle=cache.get("_issTLE");
   if(!tle || Date.now()-tle.at>2*3600000) {
     try {
       const text=await request("https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=tle","text",8000);
       const parsed=parseTLE("ISS\n"+text.trim())[0] || parseTLE(text)[0];
       if(parsed) {tle={at:Date.now(),data:parsed};cache.set("_issTLE",tle);}
     } catch {
       try {
         const d=await request("https://tle.ivanstanojevic.me/api/tle/25544","json",5000);
         const parsed=parseTLE("ISS\n"+d.line1+"\n"+d.line2)[0];
         if(parsed){tle={at:Date.now(),data:parsed};cache.set("_issTLE",tle);}
       } catch {}
     }
   }
   return {items:[{lat:pos.latitude,lon:pos.longitude,title:"International Space Station",sub:"Low Earth orbit",
     detail:Math.round(pos.altitude||420)+" km altitude"+(pos.velocity?" · "+Math.round(pos.velocity).toLocaleString("en-US")+" km/h":""),
     time:pos.timestamp*1000}],orbit:tle?.data||null,altitude:pos.altitude||420,timestamp:pos.timestamp*1000};
 }},
 ships: { ttl:120, source:"Fintraffic Digitraffic · Baltic Sea", async get() {
   const [loc,ves]=await Promise.allSettled([
     request("https://meri.digitraffic.fi/api/ais/v1/locations"),
     (async()=>{
       const old=cache.get("_vessels");
       if(old && Date.now()-old.at<3600000)return old.data;
       const data=await request("https://meri.digitraffic.fi/api/ais/v1/vessels");
       cache.set("_vessels",{at:Date.now(),data});return data;
     })()
   ]);
   if(loc.status!=="fulfilled")throw loc.reason;
   const names=new Map((ves.status==="fulfilled"?ves.value:[]).map(v=>[v.mmsi,v]));
   const items=[];
   for(const f of loc.value.features||[]) {
     const c=f.geometry?.coordinates,p=f.properties||{};
     if(!c||!valid(c[1],c[0]))continue;
     if(p.timestampExternal && Date.now()-p.timestampExternal>3*3600000)continue;
     const v=names.get(p.mmsi||f.mmsi);
     items.push({lat:num(c[1],3),lon:num(c[0],3),title:(v?.name||"").trim()||"Vessel "+(p.mmsi||f.mmsi),
       sub:v?.destination?.trim()?"Destination: "+v.destination.trim():"Baltic Sea region",
       detail:num(p.sog,1)+" knots",time:p.timestampExternal||null});
   }
   return {items};
 }},
 air: { ttl:1800, source:"Open-Meteo · CAMS", async get() {
   const lat=CITIES.map(c=>c[1]).join(","),lon=CITIES.map(c=>c[2]).join(",");
   const d=await request("https://air-quality-api.open-meteo.com/v1/air-quality?latitude="+lat+"&longitude="+lon+"&current=us_aqi,pm2_5");
   const items=[];
   (Array.isArray(d)?d:[d]).forEach((x,i)=>{
     const a=x.current?.us_aqi;if(a==null||!CITIES[i])return;
     const label=a<=50?"Good":a<=100?"Moderate":a<=150?"Unhealthy for sensitive groups":a<=200?"Unhealthy":a<=300?"Very unhealthy":"Hazardous";
     items.push({lat:CITIES[i][1],lon:CITIES[i][2],title:CITIES[i][0]+" · AQI "+Math.round(a),sub:label,
       detail:"PM2.5: "+num(x.current.pm2_5,1)+" µg/m³",aqi:a,time:x.current.time?x.current.time+"Z":null});
   });
   return {items};
 }},
 wind: { ttl:1800, source:"Open-Meteo", async get() {
   const nx=18,ny=9,lat0=-72,latStep=18;
   const pts=[];
   for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)pts.push([lat0+j*latStep,-180+i*360/nx]);
   const d=await request("https://api.open-meteo.com/v1/forecast?latitude="+pts.map(p=>p[0]).join(",")+"&longitude="+pts.map(p=>p[1]).join(",")+"&current=wind_speed_10m,wind_direction_10m", "json",12000);
   const arr=Array.isArray(d)?d:[d];
   if(arr.length!==pts.length)throw new Error("Incomplete wind data");
   const vectors=arr.map(x=>{
     const speed=Number(x.current?.wind_speed_10m)||0, dir=(Number(x.current?.wind_direction_10m)||0)*D;
     return [num(-Math.sin(dir)*speed,2),num(-Math.cos(dir)*speed,2)];
   });
   return {items:[],grid:{nx,ny,lat0,latStep,vectors}};
 }},
 aurora: { ttl:600, source:"NOAA SWPC", async get() {
   const d=await request("https://services.swpc.noaa.gov/json/ovation_aurora_latest.json");
   // NOAA supplies integer longitude 0..359 and latitude -90..90.
   const w=360,h=181,b=Buffer.alloc(w*h);
   for(const [lon,lat,v] of d.coordinates||[]) {
     const x=((Math.round(lon)+180)%360+360)%360, y=Math.round(lat)+90;
     if(x>=0&&x<w&&y>=0&&y<h)b[y*w+x]=Math.max(0,Math.min(255,Math.round(v)));
   }
   let active=0;for(const v of b)if(v>=10)active++;
   return {items:[],aurora:{w,h,data:b.toString("base64"),active},observed:d["Forecast Time"]||d["Observation Time"]};
 }},
 satellites: { ttl:7200, source:"CelesTrak", async get() {
   const [a,b]=await Promise.allSettled([
     request("https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle","text",12000),
     request("https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle","text",12000)
   ]);
   let visual=a.status==="fulfilled"?parseTLE(a.value):[];
   let star=b.status==="fulfilled"?parseTLE(b.value):[];
   if(!visual.length&&!star.length) {
     const d=await request("https://db.satnogs.org/api/tle/?format=json","json",12000);
     visual=parseTLE(d.map(x=>(x.tle0||"Satellite").replace(/^0 /,"")+"\n"+x.tle1+"\n"+x.tle2).join("\n"));
   }
   const selected=sample(visual.filter(x=>!x[0].startsWith("STARLINK")),500);
   const stars=sample(star,2500);
   const rows=[...selected,...stars];
   if(!rows.length)throw new Error("No satellite data");
   return {satellites:rows,items:[]};
 }},
 webcams: { ttl:180, source:"Public traffic cameras", async get() {
   const [us,fi,sg]=await Promise.allSettled([
     usWebcams(),
     request("https://tie.digitraffic.fi/api/weathercam/v1/stations"),
     request("https://api.data.gov.sg/v1/transport/traffic-images")
   ]);
   if(fi.status==="rejected"&&sg.status==="rejected"&&(us.status==="rejected"||!us.value.items.length))throw new Error("Webcams unavailable");
   const items=[];
   if(fi.status==="fulfilled") {
     for(const f of fi.value.features||[]) {
       const p=f.properties||{},c=f.geometry?.coordinates;
       const preset=p.presets?.find(x=>x.inCollection);
       if(!c||!preset||p.collectionStatus!=="GATHERING"||!valid(c[1],c[0]))continue;
       items.push({lat:num(c[1]),lon:num(c[0]),title:String(p.name||p.id).replace("_"," · "),sub:"Finland · public road camera",
         image:"/api/layers?camera="+encodeURIComponent("https://weathercam.digitraffic.fi/"+encodeURIComponent(preset.id)+".jpg"),source:"Fintraffic Digitraffic",time:p.dataUpdatedTime});
     }
   }
   // Sample Finnish cameras for a lighter display, retaining cameras throughout the country.
   const finnish=sample(items,180);
   const singapore=[];
   if(sg.status==="fulfilled") {
     for(const c of sg.value.items?.[0]?.cameras||[]) {
       const l=c.location||{};
       if(!valid(l.latitude,l.longitude)||!c.image)continue;
       singapore.push({lat:l.latitude,lon:l.longitude,title:"Singapore camera "+c.camera_id,sub:"Singapore · public traffic camera",image:c.image,source:"Singapore LTA",time:c.timestamp});
     }
   }
   const american=us.status==="fulfilled"?us.value:{items:[],coverage:[]};
   const sources=[...new Set(american.items.map(c=>c.source))];
   if(finnish.length)sources.push("Fintraffic Digitraffic");
   if(singapore.length)sources.push("Singapore LTA");
   const countries=[...(american.items.length?["United States"]:[]),...(finnish.length?["Finland"]:[]),...(singapore.length?["Singapore"]:[])];
   return {items:[...american.items,...sample(finnish,80),...sample(singapore,30)],source:sources.join(" · "),
     coverage:(american.coverage.length?"US: "+american.coverage.join(", "):"US cameras temporarily unavailable")+
       " · Also: "+countries.filter(c=>c!=="United States").join(", ").replace(/^$/,"none")};

 }}
};

export default async function handler(req,res) {
  res.setHeader("Access-Control-Allow-Origin","*");
  res.setHeader("Access-Control-Allow-Methods","GET, OPTIONS");
  if(req.method==="OPTIONS"){res.status(204).end();return;}
  const params=new URL(req.url||"/","http://localhost").searchParams;
  if(req.query?.camera!==undefined || params.has("camera")){await serveCamera(req,res);return;}
  const name=String(req.query?.layer || new URL(req.url,"http://localhost").searchParams.get("layer") || "");
  if(!Object.hasOwn(LAYERS,name)){res.setHeader("Cache-Control","no-store");res.status(400).json({error:"Unknown layer"});return;}
  const layer=LAYERS[name];
  try {
    let entry=cache.get(name);
    if(!entry || Date.now()-entry.at>=layer.ttl*1000) {
      if(!pending.has(name))pending.set(name,layer.get().finally(()=>pending.delete(name)));
      try {
        const data=await pending.get(name);
        entry={at:Date.now(),data:{source:layer.source,...data,updated:new Date().toISOString()}};
        cache.set(name,entry);
      } catch(err) {
        if(!entry || Date.now()-entry.at>Math.max(layer.ttl*6000,3600000))throw err;
        res.setHeader("Cache-Control","public, s-maxage=30");
        res.status(200).json({...entry.data,stale:true});return;
      }
    }
    res.setHeader("Cache-Control","public, s-maxage="+layer.ttl+", stale-while-revalidate="+Math.min(layer.ttl,1800));
    res.status(200).json(entry.data);
  } catch(err) {
    res.setHeader("Cache-Control","no-store");
    res.status(503).json({error:"Layer temporarily unavailable",detail:String(err?.message||err)});
  }
}
