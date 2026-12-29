export function injectMapStyles() {
  if (document.getElementById("earth-map-styles")) return;
  const style = document.createElement("style");
  style.id = "earth-map-styles";
  style.textContent = `
#earth-place-labels{position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:5;contain:strict;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}
#earth-place-labels[hidden],.earth-legend[hidden],.earth-legend [hidden]{display:none!important;}
.earth-place{position:absolute;left:0;top:0;white-space:nowrap;line-height:18px;height:18px;font-size:12px;font-weight:500;color:#fff;text-shadow:0 1px 2px #000,0 0 3px rgba(0,0,0,.95),0 0 6px rgba(0,0,0,.75);user-select:none;will-change:transform;}
.earth-place.country{font-size:12px;font-weight:650;letter-spacing:.65px;text-transform:uppercase;color:rgba(255,255,255,.96);}
.earth-place.state{font-size:11.5px;font-weight:600;letter-spacing:.25px;color:#eef5ff;}
.earth-place.city{font-size:12px;font-weight:550;padding-left:10px;}
.earth-place.city::before{content:"";position:absolute;left:1px;top:7px;width:4px;height:4px;border-radius:50%;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.65);}
.earth-place.city.left{padding-left:0;padding-right:10px;}
.earth-place.city.left::before{left:auto;right:2px;}
.earth-place.minor{font-size:11.5px;font-weight:450;color:#f0f3fa;}
@media(min-width:720px){.earth-place.country{font-size:12.5px;letter-spacing:.9px;}.earth-place.state{font-size:12px;}}
.earth-legend{position:fixed;right:12px;bottom:calc(60px + env(safe-area-inset-bottom,0px));z-index:12;width:max-content;max-width:calc(100vw - 24px);color:var(--text,#e8eefc);font-family:inherit;border:1px solid var(--line,rgba(170,210,255,.22));border-radius:16px;background:rgba(10,16,30,.72);backdrop-filter:blur(20px) saturate(1.4);-webkit-backdrop-filter:blur(20px) saturate(1.4);box-shadow:0 8px 30px rgba(0,0,0,.3),inset 0 1px 0 rgba(255,255,255,.08);overflow:hidden;}
.earth-legend button{font-family:inherit;}
.earth-legend-head{width:100%;min-height:38px;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 13px;border:0;background:transparent;color:inherit;font-size:12.5px;font-weight:600;cursor:pointer;}
.earth-legend-head>span{display:flex;align-items:center;gap:8px;}
.earth-legend-head svg{width:16px;height:16px;}
.earth-legend-chevron{font-size:12px;color:var(--muted,#9fb0d0);transition:transform .18s;}
.earth-legend:not(.closed) .earth-legend-chevron{transform:rotate(180deg);}
.earth-legend-body{width:326px;max-width:calc(100vw - 26px);max-height:min(58dvh,520px);overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;padding:0 12px 12px;scrollbar-width:thin;}
.earth-legend h3{font-size:10px;line-height:1;letter-spacing:.09em;text-transform:uppercase;color:var(--muted,#9fb0d0);font-weight:650;margin:12px 0 8px;}
.earth-legend-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px 10px;}
.earth-legend-item{display:flex;align-items:center;gap:7px;font-size:11.5px;line-height:16px;color:#e8eefc;min-width:0;}
.earth-legend-icon{width:18px;height:18px;flex:0 0 18px;display:inline-flex;align-items:center;justify-content:center;color:var(--c,#fff);}
.earth-legend-icon svg{width:16px;height:16px;overflow:visible;}
.earth-legend-dot{width:8px;height:8px;border-radius:50%;background:var(--c);box-shadow:0 0 6px var(--c);}
.earth-legend-cluster{width:20px;height:20px;border-radius:50%;border:2px solid #ffb547;background:#493b2d;display:flex;align-items:center;justify-content:center;font:700 9px Arial,sans-serif;color:white;}
.earth-legend-line{display:block;width:16px;height:0;border-top:1px solid rgba(255,255,255,.65);}
.earth-legend-line.faint{border-top-color:rgba(255,255,255,.32);}
.earth-map-toggle{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:8px 0 0;border:0;border-top:1px solid rgba(170,210,255,.14);background:transparent;color:inherit;cursor:pointer;text-align:left;font-size:12.5px;font-weight:600;}
.earth-map-switch{position:relative;display:inline-block;flex:0 0 36px;width:36px;height:22px;border-radius:99px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.1);transition:background .18s;}
.earth-map-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .18s;}
[aria-checked="true"]>.earth-map-switch{background:linear-gradient(135deg,#38b8d8,#627ce8);border-color:rgba(170,230,255,.6);}
[aria-checked="true"]>.earth-map-switch::after{transform:translateX(14px);}
.earth-map-menu{width:100%;margin:0;padding:10px 7px;min-height:44px;border:0;border-radius:12px;}
.earth-map-menu:hover{background:rgba(255,255,255,.06);}
.earth-legend :focus-visible,.earth-map-menu:focus-visible{outline:2px solid #8edcff;outline-offset:2px;}
.earth-legend-credit{display:block;margin-top:9px;font-size:10px;line-height:14px;color:var(--muted,#9fb0d0);}
.earth-legend-credit a{color:inherit;text-decoration:underline;}
@media(max-width:719px){.earth-legend{right:10px;bottom:calc(58px + env(safe-area-inset-bottom,0px));}.earth-legend-head{min-height:40px;}.earth-legend-body{width:302px;max-height:54dvh;}.earth-legend-item{font-size:11.5px;}}
`;
  document.head.appendChild(style);
}

const ICONS = {
  ring:'<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  plane:'<path d="M12 3v18M4 11l8-4 8 4M8 19h8"/>',
  fire:'<path d="M12 3c1 5 6 6 6 11a6 6 0 0 1-12 0c0-3 2-5 3-7 0 3 2 3 3-4Z" fill="currentColor" stroke="none"/>',
  iss:'<path d="M3 12h18M9 12h6v-3H9z"/><rect x="3" y="7" width="5" height="10" rx="1"/><rect x="16" y="7" width="5" height="10" rx="1"/>',
  storm:'<path d="M12 3c-6 2-8 5-7 9s7 5 10 2 1-7-2-7-5 3-3 5c4 4 9 1 9-3M12 21c6-2 8-5 7-9"/>',
  ship:'<path d="M3 13h18l-4 6H7z" fill="currentColor"/><path d="M9 13V8h6v5"/>',
  diamond:'<path d="m12 4 8 8-8 8-8-8z" fill="currentColor"/>',
  wave:'<path d="M3 10c3-4 6 4 9 0s6 4 9 0M3 16c3-4 6 4 9 0s6 4 9 0"/>',
  arch:'<path d="M3 18c1-11 5-12 8-5s6 6 10-5M4 21c3-7 5-7 8-2s5 3 8-3"/>',
  star:'<circle cx="12" cy="12" r="3.5" fill="currentColor"/><circle cx="12" cy="12" r="8" opacity=".35"/>',
  liveCamera:'<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="m10 8 6 4-6 4z" fill="#101827" stroke="none"/>',
  camera:'<rect x="3" y="6" width="18" height="13" rx="3"/><circle cx="12" cy="12.5" r="3.5"/>',
  cloud:'<path d="M7 18h11a4 4 0 0 0 0-8 6 6 0 0 0-11-1 4.5 4.5 0 0 0 0 9Z"/>'
};

const LAYERS = [
 ["Earthquakes","#ffe18a","ring"],["Flights","#5eb6d1","plane"],
 ["Wildfires","#ff8a32","fire"],["Storms & disasters","#d6a5ff","storm"],
 ["Space station","#e8f7ff","iss"],["Ships","#42e0c5","ship"],
 ["Air quality","#55e6a0","diamond"],["Wind","#b9dcff","wave"],
 ["Aurora","#4dffac","arch"],["Satellites","#a9c8ff","star"],
 ["Starlink","#ffcf75","star"],["Webcams (photos)","#ff9ed8","camera"],["Webcams (live video)","#ff4d5a","liveCamera"],
 ["Clouds & rain","#b7c9e8","cloud"]
];

function svg(name) {
 return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICONS[name]+'</svg>';
}
function item(name,color,content) {
 const el=document.createElement("div");el.className="earth-legend-item";
 const icon=document.createElement("span");icon.className="earth-legend-icon";
 icon.style.setProperty("--c",color);icon.innerHTML=content;icon.setAttribute("aria-hidden","true");
 const text=document.createElement("span");text.textContent=name;
 el.append(icon,text);return el;
}
function readStore(k){try{return localStorage.getItem(k);}catch{return null;}}
function writeStore(k,v){try{localStorage.setItem(k,v);}catch{}}

export function createLegend(E,{enabled,onToggle}) {
 injectMapStyles();
 const root=document.createElement("aside");
 root.id="earth-legend";root.className="earth-legend";root.setAttribute("aria-label","Map legend");
 root.innerHTML='<button type="button" class="earth-legend-head" aria-controls="earth-legend-body"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="5" cy="6" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="5" cy="18" r="2"/><path d="M10 6h11M10 12h11M10 18h11"/></svg>Legend</span><span class="earth-legend-chevron" aria-hidden="true">⌄</span></button><div class="earth-legend-body" id="earth-legend-body"></div>';
 const head=root.querySelector(".earth-legend-head"),body=root.querySelector(".earth-legend-body");
 const toggles=[];
 function makeToggle(extra="") {
  const b=document.createElement("button");b.type="button";
  b.className="earth-map-toggle "+extra;
  b.setAttribute("role","switch");b.setAttribute("aria-label","Borders & labels");
  b.innerHTML='<span>Borders &amp; labels</span><span class="earth-map-switch" aria-hidden="true"></span>';
  b.addEventListener("click",()=>onToggle(!enabled));
  toggles.push(b);return b;
 }
 body.appendChild(makeToggle());
 let menu=E.menu||document.querySelector("#layers-panel .layers-list");
 let menuHeading=null;
 if(menu){
  menuHeading=document.createElement("h3");menuHeading.className="menu-section";menuHeading.textContent="Map";
  const b=makeToggle("earth-map-menu");b.id="earth-borders-toggle";
  // Keep the map controls near the top of the unified menu.
  const first=[...menu.querySelectorAll(".menu-section")].find(h=>h.textContent.trim()==="People");
  menu.insertBefore(menuHeading,first||null);menu.insertBefore(b,first||null);
 }
 function section(title,entries) {
  const h=document.createElement("h3");h.textContent=title;
  const grid=document.createElement("div");grid.className="earth-legend-grid";
  grid.append(...entries);body.append(h,grid);
 }
 const fallback=[["World","#ffb547"],["Business","#3ddc97"],["Tech","#4cc9ff"],["Science","#b388ff"],["Sports","#ff6b6b"],["Entertainment","#ff7ad9"],["Health","#e8ff6b"]];
 const filters=[...document.querySelectorAll("#filters [data-cat]")].filter(b=>b.querySelector("i"));
 const topics=filters.length?filters.map(b=>[b.textContent.trim(),b.querySelector("i").style.getPropertyValue("--c").trim()||"#ffb547"]):fallback;
 section("News topics",topics.map(([n,c])=>item(n,c,'<span class="earth-legend-dot"></span>')));
 section("News groups & borders",[
  item("Grouped stories","#ffb547",'<span class="earth-legend-cluster">12</span>'),
  item("Country borders","#fff",'<span class="earth-legend-line"></span>'),
  item("State & province lines","#fff",'<span class="earth-legend-line faint"></span>')
 ]);
 section("Optional layers",LAYERS.map(([n,c,i])=>item(n,c,svg(i))));
 const note=document.createElement("div");note.className="earth-legend-credit";
 note.innerHTML='Air quality: green good, yellow moderate, orange to purple unhealthy.<br>Map data: <a href="https://www.naturalearthdata.com" target="_blank" rel="noopener noreferrer">Natural Earth</a> (public domain).';
 body.appendChild(note);

 // Keep the first view clear of clutter while leaving the legend available.
 const saved=readStore("earth.legend.open");
 let open=saved===null?false:saved==="1";
 function renderOpen(){
  body.hidden=!open;head.setAttribute("aria-expanded",String(open));
  root.classList.toggle("closed",!open);
 }
 head.addEventListener("click",()=>{
  open=!open;renderOpen();writeStore("earth.legend.open",open?"1":"0");
  if(open){
   const panel=document.getElementById("layers-panel");
   if(panel&&!panel.hidden)document.getElementById("layers-close")?.click();
  }
 });
 function sync(value){enabled=value;for(const b of toggles)b.setAttribute("aria-checked",String(value));}
 sync(enabled);renderOpen();
 for(const type of ["pointerdown","pointerup","pointermove","click","dblclick","wheel","touchstart","touchmove","touchend","keydown"]) {
  root.addEventListener(type,e=>{
   if(type==="keydown"&&e.key==="Escape"&&open){
    open=false;renderOpen();writeStore("earth.legend.open","0");head.focus();
   }
   e.stopPropagation();
  });
 }
 document.getElementById("btn-layers")?.addEventListener("click",()=>{
  if(open){open=false;renderOpen();}
 });
 document.body.appendChild(root);

 // Hide the legend while a story or layer card is open.
 const cards=()=>[...document.querySelectorAll(".card,#country-picker")];
 function syncCards(){
  const blocked=cards().some(c=>!c.hidden&&getComputedStyle(c).display!=="none");
  root.hidden=blocked;
 }
 const observer=new MutationObserver(syncCards);
 for(const c of cards())observer.observe(c,{attributes:true,attributeFilter:["hidden","style","class"]});
 syncCards();
 return {root,sync,refresh:syncCards,dispose(){
  observer.disconnect();root.remove();menuHeading?.remove();
  for(const b of toggles)b.remove();
 }};
}
