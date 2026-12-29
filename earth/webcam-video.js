// Live webcam playback. Video always loads directly from the camera provider.
let library=null;
function loadHls() {
  if(window.Hls)return Promise.resolve(window.Hls);
  if(library)return library;
  library=new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.src="/earth/vendor/hls-1.7.5.min.js";
    script.async=true;
    const timer=setTimeout(()=>fail(new Error("Video player timed out")),12000);
    function fail(err){clearTimeout(timer);script.remove();library=null;reject(err);}
    script.onload=()=>{
      clearTimeout(timer);
      if(window.Hls)resolve(window.Hls);else fail(new Error("Video player unavailable"));
    };
    script.onerror=()=>fail(new Error("Video player unavailable"));
    document.head.appendChild(script);
  });
  return library;
}

export function injectWebcamStyles() {
  if(document.getElementById("webcam-video-styles"))return;
  const style=document.createElement("style");
  style.id="webcam-video-styles";
  style.textContent=[
    "#layer-card .webcam-video[hidden],#layer-card .webcam-video [hidden],#layer-card .webcam-fallback[hidden],.webcam-filter[hidden]{display:none!important;}",
    ".webcam-video{position:relative;width:100%;aspect-ratio:16/9;max-height:42dvh;margin-top:10px;background:#05080e;border-radius:12px;overflow:hidden;}",
    ".webcam-video video{display:block;width:100%;height:100%;object-fit:contain;background:#05080e;}",
    ".webcam-live{position:absolute;top:10px;left:10px;display:flex;align-items:center;gap:6px;padding:4px 9px;border-radius:6px;background:#e52432;color:#fff;font-size:11px;font-weight:750;letter-spacing:.06em;pointer-events:none;}",
    ".webcam-live::before{content:'';width:6px;height:6px;border-radius:50%;background:#fff;}",
    ".webcam-spinner{position:absolute;top:50%;left:50%;width:32px;height:32px;margin:-16px 0 0 -16px;border:3px solid rgba(255,255,255,.25);border-top-color:#fff;border-radius:50%;animation:webcam-spin .8s linear infinite;pointer-events:none;}",
    "@keyframes webcam-spin{to{transform:rotate(360deg)}}",
    ".webcam-fullscreen{position:absolute;top:8px;right:8px;border:1px solid rgba(255,255,255,.25);border-radius:8px;background:rgba(5,8,14,.72);color:#fff;padding:6px 10px;font:inherit;font-size:12px;cursor:pointer;}",
    ".webcam-fullscreen:focus-visible,.webcam-filter:focus-within{outline:2px solid #8edcff;outline-offset:2px;}",
    ".webcam-video:fullscreen{width:100%;height:100%;max-height:none;margin:0;border-radius:0;aspect-ratio:auto;}",
    ".webcam-video:-webkit-full-screen{width:100%;height:100%;max-height:none;margin:0;border-radius:0;}",
    "#layer-card .webcam-fallback{margin:7px 0 0;color:#ffe0a3;font-size:13px;line-height:1.4;}",
    ".webcam-filter{grid-column:1/-1;display:flex;align-items:center;gap:9px;min-height:36px;padding:4px 10px;color:var(--text,#e8eefc);font-size:12px;cursor:pointer;}",
    ".webcam-filter input{width:16px;height:16px;margin:0;accent-color:#ff4d5a;cursor:pointer;}",
    ".webcam-filter i{width:8px;height:8px;border-radius:50%;background:#ff4d5a;flex:none;}",
    ".webcam-filter .webcam-filter-count{margin-left:auto;color:var(--muted,#9fb0d0);}",
    "@media(prefers-reduced-motion:reduce){.webcam-spinner{animation-duration:2s;}}"
  ].join("\n");
  document.head.appendChild(style);
}

export function createWebcamVideo(image,{onFallback,onVisibility}) {
  injectWebcamStyles();
  const wrap=document.createElement("div");
  wrap.className="webcam-video";wrap.hidden=true;
  wrap.innerHTML='<span class="webcam-live" hidden>LIVE</span><span class="webcam-spinner" role="status" aria-label="Loading live video"></span><button type="button" class="webcam-fullscreen" aria-label="Fullscreen video">Fullscreen</button>';
  image.insertAdjacentElement("beforebegin",wrap);
  const note=document.createElement("p");
  note.className="webcam-fallback";note.hidden=true;note.setAttribute("role","status");
  note.textContent="Live video unavailable, showing latest photo";
  image.insertAdjacentElement("afterend",note);
  const badge=wrap.querySelector(".webcam-live"),spinner=wrap.querySelector(".webcam-spinner"),full=wrap.querySelector(".webcam-fullscreen");
  let session=null,current=null,failed=false;

  for(const type of ["pointerdown","pointerup","click","dblclick","wheel","touchstart","touchmove"])wrap.addEventListener(type,e=>e.stopPropagation());

  function stop() {
    const s=session;session=null;
    if(s){
      clearTimeout(s.timer);
      if(document.fullscreenElement===wrap)document.exitFullscreen().catch(()=>{});
      try{s.video.pause();}catch{}
      if(s.video.webkitDisplayingFullscreen){try{s.video.webkitExitFullscreen();}catch{}}
      if(s.hls){try{s.hls.destroy();}catch{}s.hls=null;}
      s.video.removeAttribute("src");
      try{s.video.load();}catch{}
      s.video.remove();
    }
    badge.hidden=true;
  }
  function clear() {
    stop();current=null;failed=false;wrap.hidden=true;note.hidden=true;
  }
  function fallback(s) {
    if(!s||session!==s)return;
    stop();failed=true;wrap.hidden=true;note.hidden=false;
    onFallback();
  }
  function start() {
    if(!current||failed||session||document.hidden)return;
    const video=document.createElement("video");
    video.muted=true;video.defaultMuted=true;
    video.autoplay=true;video.playsInline=true;video.controls=true;
    video.preload="auto";
    video.setAttribute("muted","");
    video.setAttribute("playsinline","");
    video.setAttribute("webkit-playsinline","");
    video.setAttribute("aria-label","Live webcam video: "+(current.title||"camera"));
    video.controlslist="nofullscreen";
    const s={video,hls:null,timer:0,started:false,lastTime:0,progress:Date.now()};
    session=s;
    wrap.prepend(video);wrap.hidden=false;image.hidden=true;
    badge.hidden=true;spinner.hidden=false;
    const valid=()=>session===s;
    function playing() {
      if(!valid())return;
      s.started=true;s.progress=Date.now();
      badge.hidden=false;spinner.hidden=true;
    }
    video.addEventListener("loadedmetadata",()=>{
      if(valid()&&video.videoWidth&&video.videoHeight)wrap.style.aspectRatio=video.videoWidth+" / "+video.videoHeight;
    });
    video.addEventListener("playing",playing);
    video.addEventListener("timeupdate",()=>{
      if(!valid())return;
      if(video.currentTime!==s.lastTime){
        s.lastTime=video.currentTime;s.progress=Date.now();
        if(!video.paused&&video.readyState>=2)playing();
      }
    });
    video.addEventListener("waiting",()=>{
      if(valid()){spinner.hidden=false;badge.hidden=true;}
    });
    video.addEventListener("pause",()=>{
      if(valid()&&video.paused){badge.hidden=true;if(s.started)spinner.hidden=true;}
    });
    video.addEventListener("error",()=>fallback(s));
    video.addEventListener("ended",()=>fallback(s));
    let checked=Date.now();
    function watch() {
      if(!valid())return;
      const now=Date.now();
      if(s.started&&video.paused&&spinner.hidden)s.progress=now;
      else if(now-s.progress>(s.started?20000:15000)){fallback(s);return;}
      checked=now;s.timer=setTimeout(watch,1000);
    }
    s.timer=setTimeout(watch,1000);

    function play() {
      if(!valid())return;
      const p=video.play();
      if(p)p.catch(err=>{
        if(valid()&&err?.name!=="AbortError")fallback(s);
      });
    }
    const url=current.stream;
    const ua=navigator.userAgent;
    const ios=/iPad|iPhone|iPod/.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
    const safari=ios||(/Safari/.test(ua)&&!/Chrome|Chromium|CriOS|Edg|Android|OPR/.test(ua));
    const native=!!video.canPlayType("application/vnd.apple.mpegurl");
    if(safari&&native){
      video.src=url;play();return;
    }
    loadHls().then(Hls=>{
      if(!valid())return;
      if(Hls.isSupported()){
        const hls=new Hls({debug:false,enableWorker:true,maxBufferLength:15,backBufferLength:10,
          manifestLoadingMaxRetry:1,levelLoadingMaxRetry:1,fragLoadingMaxRetry:2});
        s.hls=hls;
        hls.on(Hls.Events.ERROR,(_,data)=>{if(valid()&&data?.fatal)fallback(s);});
        hls.on(Hls.Events.MANIFEST_PARSED,play);
        hls.loadSource(url);hls.attachMedia(video);
      }else if(native){video.src=url;play();}
      else fallback(s);
    }).catch(()=>{
      if(!valid())return;
      if(native){video.src=url;play();}else fallback(s);
    });
  }
  full.addEventListener("click",async()=>{
    const s=session;if(!s)return;
    try{
      if(document.fullscreenElement===wrap){await document.exitFullscreen();return;}
      if(wrap.requestFullscreen)await wrap.requestFullscreen();
      else if(s.video.webkitEnterFullscreen)s.video.webkitEnterFullscreen();
      else if(wrap.webkitRequestFullscreen)wrap.webkitRequestFullscreen();
    }catch{
      try{if(session===s&&s.video.webkitEnterFullscreen)s.video.webkitEnterFullscreen();}catch{}
    }
  });
  document.addEventListener("fullscreenchange",()=>{
    full.textContent=document.fullscreenElement===wrap?"Exit fullscreen":"Fullscreen";
  });
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden){stop();}
    else if(current&&!failed)onVisibility(()=>start());
  });
  window.addEventListener("pagehide",stop);
  window.addEventListener("pageshow",e=>{if(e.persisted&&current&&!failed)onVisibility(()=>start());});

  return {
    clear,
    open(item){
      clear();
      if(!item?.stream)return false;
      try{
        const u=new URL(item.stream);
        if(u.protocol!=="https:")throw new Error("Invalid stream");
      }catch{
        note.hidden=false;return false;
      }
      current=item;
      if(document.hidden){image.hidden=true;wrap.hidden=false;}
      else start();
      return true;
    },
    get active(){return !!current&&!failed;}
  };
}
