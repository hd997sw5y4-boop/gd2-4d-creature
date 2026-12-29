// Public government camera feeds. No accounts or API keys are required.
const feeds = [
  {
    id:"wa", state:"Washington", source:"WSDOT",
    url:"https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoCamerasWeather/FeatureServer/0",
    where:"ImageURL LIKE '%wsdot.wa.gov%'",
    fields:"OBJECTID,CameraTitle,ImageURL,CompassDirection",
    home:"https://wsdot.wa.gov/travel/real-time/cameras",
    parse:a=>({title:a.CameraTitle,image:a.ImageURL,detail:a.CompassDirection && a.CompassDirection!=="B"?"Facing "+a.CompassDirection:""})
  },
  {
    id:"ia",state:"Iowa",source:"Iowa DOT",
    url:"https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/Traffic_Cameras_View/FeatureServer/0",
    fields:"device_id,Desc_,ImageURL,VideoURL,FID",
    home:"https://iowadot.gov/travel-tools/iowa-511/511-data-feeds",
    parse:a=>({title:a.Desc_,image:a.ImageURL,stream:a.VideoURL})
  },
  {
    id:"tx",state:"Texas",source:"City of Austin",
    url:"https://services.arcgis.com/0L95CJ0VTaxqcmED/arcgis/rest/services/TRANSPORTATION_traffic_cameras/FeatureServer/0",
    where:"CAMERA_STATUS = 'TURNED_ON'",
    fields:"OBJECTID,LOCATION_NAME,SCREENSHOT_ADDRESS,CAMERA_STATUS",
    home:"https://data.austintexas.gov/Transportation-and-Mobility/Traffic-Cameras/b4k4-adkb",
    parse:a=>({title:a.LOCATION_NAME,image:a.SCREENSHOT_ADDRESS})
  },
  {
    id:"ky",state:"Kentucky",source:"Kentucky Transportation Cabinet",
    url:"https://services2.arcgis.com/CcI36Pduqd0OR4W9/arcgis/rest/services/trafficCamerasCur_Prd/FeatureServer/0",
    fields:"OBJECTID,description,snapshot,updateTS",
    home:"https://www.arcgis.com/home/item.html?id=00715d24d2bf42e5abc1fab8a08d45eb",
    parse:a=>({title:a.description,image:a.snapshot})
  }
];

const allowedHosts = new Set([
  "cwwp2.dot.ca.gov","images.wsdot.wa.gov","atmsqf.iowadot.gov",
  "cctv.austinmobility.io","pws.trafficwise.org","www.trimarc.org",
  "weathercam.digitraffic.fi"
]);
function allowedImage(raw) {
  try {
    const u=new URL(raw);
    if(u.username||u.password||u.port)return null;
    if(u.protocol!=="https:" && !(u.protocol==="http:" && ["pws.trafficwise.org","www.trimarc.org"].includes(u.hostname)))return null;
    if(allowedHosts.has(u.hostname))return u;
    // Iowa publishes snapshots from several official atms hosts.
    if(u.protocol==="https:" && /^atms[a-z0-9-]*\.iowadot\.gov$/.test(u.hostname))return u;
    return null;
  } catch {return null;}
}
function proxyImage(raw) {
  const u=allowedImage(raw);
  return u?"/api/layers?camera="+encodeURIComponent(u.href):null;
}
// These public video hosts allow cross-origin playback directly in the browser.
const streamHosts=new Set(["wzmedia.dot.ca.gov","video.iowadot.gov"]);
function streamUrl(raw) {
  if(typeof raw!=="string"||!raw.trim())return null;
  try {
    let value=raw.trim();
    if(value.startsWith("ttps://"))value="h"+value;
    const u=new URL(value);
    if(u.username||u.password||u.port||!streamHosts.has(u.hostname))return null;
    if(u.protocol!=="https:"&&u.protocol!=="http:")return null;
    u.protocol="https:";
    if(!u.pathname.toLowerCase().endsWith(".m3u8"))return null;
    return u.href;
  } catch{return null;}
}
async function checkStreamCORS(items) {
  const hosts=new Map();
  for(const c of items)if(c.stream){
    const host=new URL(c.stream).hostname;
    if(!hosts.has(host))hosts.set(host,[]);
    hosts.get(host).push(c);
  }
  await Promise.all([...hosts.values()].map(async cams=>{
    // Probe only small playlists. An offline camera must not disable its whole source.
    const probes=[...new Set([0,Math.floor(cams.length/3),Math.floor(cams.length*2/3)])].map(i=>cams[i]);
    const results=await Promise.all(probes.map(async c=>{
      try {
        const r=await fetch(c.stream,{headers:{Origin:"https://gd2-4d-creature.vercel.app"},signal:AbortSignal.timeout(2500)});
        let result=null;
        if(r.ok){
          const origin=r.headers.get("access-control-allow-origin");
          result=origin==="*"||origin==="https://gd2-4d-creature.vercel.app";
        }
        await r.body?.cancel();
        return result;
      }catch{return null;}
    }));
    if(results.includes(false)&&!results.includes(true))for(const c of cams)c.stream=null;
  }));
}
function spread(list,n) {
  if(list.length<=n)return list;
  // Spread sampling across geographic cells so dense cities do not hide rural cameras.
  const cells=new Map();
  for(const c of list) {
    const k=Math.floor(c.lat)+","+Math.floor(c.lon);
    if(!cells.has(k))cells.set(k,[]);
    cells.get(k).push(c);
  }
  const groups=[...cells.values()],out=[];
  // Prefer cameras with public live video within each geographic cell.
  for(const g of groups)g.sort((a,b)=>Number(!!b.stream)-Number(!!a.stream));
  for(let i=0;out.length<n;i++) {
    let added=false;
    for(const g of groups)if(i<g.length){out.push(g[i]);added=true;if(out.length>=n)break;}
    if(!added)break;
  }
  return out;
}
async function getJSON(url) {
  const r=await fetch(url,{headers:{"User-Agent":"LiveEarthGlobe/1.0","Accept":"application/json"},signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw new Error("Camera feed "+r.status);
  const d=await r.json();
  if(d.error)throw new Error("Camera feed error");
  return d;
}
function camera(feed,title,lat,lon,image,detail="",stream=null) {
  if(lat==null||lon==null||lat===""||lon==="")return null;
  lat=Number(lat);lon=Number(lon);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))return null;
  const proxied=proxyImage(image);
  if(!proxied)return null;
  return {lat:+lat.toFixed(4),lon:+lon.toFixed(4),title:String(title||"Road camera").trim(),
    sub:feed.state+" · United States",detail:String(detail||""),image:proxied,
    source:feed.source,url:feed.home,country:"US",region:feed.state,stream:streamUrl(stream)};
}
async function california() {
  const districts=await Promise.allSettled(Array.from({length:12},async(_,i)=>{
    const d=i+1,nn=String(d).padStart(2,"0");
    const data=await getJSON("https://cwwp2.dot.ca.gov/data/d"+d+"/cctv/cctvStatusD"+nn+".json");
    const feed={state:"California",source:"Caltrans",home:"https://cwwp2.dot.ca.gov/closed-circuit-television-cameras.html"};
    const out=[];
    for(const row of data.data||[]) {
      const c=row.cctv||{},l=c.location||{};
      if(String(c.inService).toLowerCase()!=="true")continue;
      const item=camera(feed,l.locationName,l.latitude,l.longitude,c.imageData?.static?.currentImageURL,
        [l.nearbyPlace,l.county?l.county+" County":""].filter(Boolean).join(" · "),c.imageData?.streamingVideoURL);
      if(item)out.push(item);
    }
    return out;
  }));
  const out=districts.flatMap(r=>r.status==="fulfilled"?r.value:[]);
  if(!out.length)throw new Error("Caltrans unavailable");
  return spread(out,600);
}
async function arcgis(feed) {
  const out=[];
  for(let offset=0,page=0;offset<6000&&page<8;page++) {
    const params=new URLSearchParams({where:feed.where||"1=1",outFields:feed.fields,returnGeometry:"true",outSR:"4326",
      resultOffset:String(offset),resultRecordCount:"1000",f:"json"});
    let d;
    try {d=await getJSON(feed.url+"/query?"+params);}
    catch(e){if(out.length)break;throw e;}
    const rows=d.features||[];
    for(const f of rows) {
      const a=feed.parse(f.attributes||{});
      const c=camera(feed,a.title,f.geometry?.y,f.geometry?.x,a.image,a.detail,a.stream);
      if(c)out.push(c);
    }
    if(!d.exceededTransferLimit || !rows.length)break;
    offset+=rows.length;
  }
  if(!out.length)throw new Error(feed.source+" unavailable");
  return spread(out,250);
}
let catalog=null,pending=null;
export async function usWebcams() {
  if(catalog && Date.now()-catalog.at<catalog.ttl)return catalog.data;
  if(pending)return pending;
  pending=(async()=>{
    const results=await Promise.allSettled([california(),...feeds.map(arcgis)]);
    const seen=new Set(),items=[],coverage=[];
    results.forEach((r,i)=>{
      const id=i===0?"ca":feeds[i-1].id;
      if(r.status!=="fulfilled") {
        const old=catalog?.data.items.filter(c=>c.feed===id)||[];
        if(old.length){items.push(...old);coverage.push(old[0].region);}
        return;
      }
      let count=0;
      for(const c of r.value) {
        if(seen.has(c.image))continue;
        seen.add(c.image);items.push({...c,feed:id});count++;
      }
      if(count)coverage.push(i===0?"California":feeds[i-1].state);
    });
    await checkStreamCORS(items);
    const data={items,coverage};
    catalog={at:Date.now(),ttl:results.every(r=>r.status==="fulfilled")?6*3600000:120000,data};
    return data;
  })().finally(()=>{pending=null;});
  return pending;
}

export async function serveCamera(req,res) {
  const u=new URL(req.url||"/","http://localhost");
  let target=allowedImage(String(req.query?.camera||u.searchParams.get("camera")||""));
  if(!target){res.setHeader("Cache-Control","no-store");res.status(400).json({error:"Invalid camera image"});return;}
  try {
    let response;
    for(let i=0;i<4;i++) {
      response=await fetch(target,{redirect:"manual",headers:{"User-Agent":"LiveEarthGlobe/1.0"},signal:AbortSignal.timeout(10000)});
      if(response.status>=300&&response.status<400&&response.headers.get("location")) {
        target=allowedImage(new URL(response.headers.get("location"),target).href);
        if(!target)throw new Error("Invalid redirect");
        await response.body?.cancel();
        continue;
      }
      break;
    }
    if(!response?.ok)throw new Error("Image unavailable");
    const type=(response.headers.get("content-type")||"").split(";")[0].toLowerCase();
    if(!["image/jpeg","image/png","image/webp","image/gif"].includes(type))throw new Error("Invalid image");
    if(Number(response.headers.get("content-length")||0)>4*1024*1024)throw new Error("Image too large");
    const chunks=[];let size=0;
    for await(const chunk of response.body) {
      size+=chunk.length;
      if(size>4*1024*1024)throw new Error("Image too large");
      chunks.push(chunk);
    }
    res.setHeader("Content-Type",type);
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Cache-Control","public, max-age=0, s-maxage=15, must-revalidate");
    const modified=response.headers.get("last-modified");
    if(modified)res.setHeader("Last-Modified",modified);
    res.status(200).end(Buffer.concat(chunks));
  } catch {
    res.setHeader("Cache-Control","no-store");
    res.status(502).json({error:"Camera image temporarily unavailable"});
  }
}
