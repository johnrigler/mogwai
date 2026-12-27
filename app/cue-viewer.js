(function(root){
  "use strict";
  const idPattern=/^[A-Za-z0-9_-]{11}$/;
  function youtubeId(value){
    const text=String(value||"").trim();
    if(idPattern.test(text))return text;
    const u=new URL(text);
    if(u.protocol!=="https:"||u.username||u.password||u.port)throw Error("Use an HTTPS YouTube link.");
    let id;
    if(u.hostname==="youtu.be")id=u.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
    else if(["youtube.com","www.youtube.com","m.youtube.com"].includes(u.hostname)){
      id=u.pathname==="/watch"?u.searchParams.get("v"):u.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
    }
    if(!idPattern.test(id||""))throw Error("Use a YouTube video link or its 11-character ID.");
    return id;
  }
  // Use only a fresh, confirmed change in the existing paired cue state.
  // Arming, reconnecting, repeated heartbeats and replacing a player never
  // play an old cue. A lost peer suspends control; the first fresh paired state is a baseline. Closing the local viewer disarms it.
  function createControl({visible,apply,applyLayout=()=>{},changed=()=>{}}){
    let cue=null,ready=false,armed=false,epoch=null,layoutSequence=null;
    const state=()=>({cue,ready,armed,canArm:!!cue&&ready&&visible()});
    const render=()=>changed(state());
    function disarm(){armed=false;render();}
    function setReady(value){ready=value===true;disarm();}
    function observe(value,meta=null){
      const prior=cue,previousEpoch=epoch,previousSequence=layoutSequence;
      cue=(value==="go"||value==="standby")?value:null;
      epoch=cue&&typeof meta?.pairEpoch==="string"?meta.pairEpoch:null;
      layoutSequence=epoch&&Number.isSafeInteger(meta.layoutSequence)?meta.layoutSequence:null;
      if(!visible())armed=false;
      const samePair=previousEpoch===epoch;
      if(armed&&samePair&&prior&&cue&&cue!==prior){
        try{apply(cue);}catch{armed=false;}
      }
      if(armed&&epoch&&samePair&&previousSequence!==null&&layoutSequence>previousSequence&&["full","normal"].includes(meta.layout)){
        try{applyLayout(meta.layout);}catch{armed=false;}
      }
      // A stale duplicate must not lower the high-water mark.
      if(epoch&&samePair&&previousSequence!==null&&layoutSequence<previousSequence)layoutSequence=previousSequence;
      render();
    }
    function toggle(){
      if(armed){disarm();return false;}
      if(!state().canArm)return false;
      armed=true;render();return true;
    }
    return {observe,setReady,disarm,toggle,state,refresh:render};
  }
  if(typeof module==="object"&&module.exports){module.exports={youtubeId,createControl};return;}
  const doc=root.document,$=id=>doc.getElementById(id);
  const details=$("cue-viewer"),main=$("mogwai-main"),form=$("cue-video-form");
  if(!details||!main||!form)return;
  const shell=$("cue-video-player"),stage=$("cue-video-stage"),screenActions=$("cue-video-screen-actions"),arm=$("cue-video-arm"),status=$("cue-video-status"),connection=$("cue-video-connection");
  let player=null,token=0,apiPromise=null;
  const visible=()=>details.open&&main.dataset.section==="communication"&&doc.visibilityState!=="hidden";
  const controller=createControl({
    visible,
    applyLayout(layout){setExpanded(layout==="full");},
    apply(cue){
      if(!player)throw Error("Player unavailable.");
      status.textContent=cue==="go"?"Play requested…":"Pause requested…";
      try{if(cue==="go")player.playVideo();else player.pauseVideo();}
      catch(e){status.textContent="The player could not accept the command. Try its own controls.";throw e;}
    },
    changed(s){
      arm.disabled=!s.armed&&!s.canArm;
      arm.textContent=s.armed?"Disable phone control":"Enable phone control";
      connection.textContent=s.armed?(s.cue?"Phone control enabled: Go plays; Standby pauses.":"Phone control waiting for the other device to reconnect."):
        s.cue?"Both devices connected. Load a video and enable phone control.":"Connect both devices to enable phone control.";
    }
  });
  // The authenticated cue UI is the only producer of these confirmed values.
  root.MogwaiCueViewer=Object.freeze({observe:controller.observe,disarm:controller.disarm});
  function setExpanded(expanded){
    if(!stage||!screenActions)return;
    stage.toggleAttribute("data-expanded",expanded);
    screenActions.hidden=!expanded;
    if(!expanded&&doc.fullscreenElement===stage)doc.exitFullscreen?.().catch(()=>{});
  }
  $("cue-video-exit")?.addEventListener("click",()=>setExpanded(false));
  $("cue-video-browser-full")?.addEventListener("click",()=>stage.requestFullscreen?.().catch(()=>{}));
  doc.addEventListener("keydown",e=>{if(e.key==="Escape"&&stage?.hasAttribute("data-expanded"))setExpanded(false);});
  function youtubeAPI(){
    if(root.YT?.Player)return Promise.resolve();
    if(!apiPromise)apiPromise=new Promise((resolve,reject)=>{
      const script=doc.createElement("script");
      let timer;
      function finish(error){
        clearTimeout(timer);
        if(error){script.remove();reject(error);}else resolve();
      }
      root.onYouTubeIframeAPIReady=()=>finish();
      script.src="https://www.youtube.com/iframe_api";
      script.referrerPolicy="strict-origin-when-cross-origin";
      script.onerror=()=>finish(Error("YouTube player could not load."));
      timer=setTimeout(()=>finish(Error("YouTube player timed out.")),15000);
      doc.head.append(script);
    }).catch(e=>{apiPromise=null;throw e;});
    return apiPromise;
  }
  async function load(id){
    const generation=++token;
    controller.setReady(false);setExpanded(false);
    try{player?.destroy();}catch{}
    player=null;shell.replaceChildren();shell.hidden=false;
    status.textContent="Loading YouTube player…";
    try{
      await youtubeAPI();
      if(generation!==token)return;
      if(!visible()){shell.hidden=true;status.textContent="Viewer closed. Load the video again when ready.";return;}
      const frame=doc.createElement("iframe");
      frame.title="YouTube video";
      frame.referrerPolicy="strict-origin-when-cross-origin";
      frame.allow="autoplay; encrypted-media; picture-in-picture; fullscreen";
      frame.allowFullscreen=true;
      const url=new URL("https://www.youtube.com/embed/"+id);
      url.search=new URLSearchParams({enablejsapi:"1",origin:root.location.origin,playsinline:"1",autoplay:"0"});
      frame.src=url.href;
      shell.append(frame);
      player=new root.YT.Player(frame,{events:{
        onReady(e){
          if(generation!==token)return;
          player=e.target;controller.setReady(true);
          status.textContent="Video ready. Enable phone control, then tap Go on the phone.";
        },
        onStateChange(e){
          if(generation!==token)return;
          const state={0:"Video ended",1:"Playing",2:"Paused",3:"Buffering…",5:"Video ready"}[e.data];
          if(state)status.textContent=state;
        },
        onAutoplayBlocked(){
          if(generation===token)status.textContent="Playback blocked by browser. Press Play on the video once, then try the phone again.";
        },
        onError(){
          if(generation!==token)return;
          controller.setReady(false);
          status.textContent="This video cannot play here. Try another embeddable video.";
        }
      }});
    }catch(error){if(generation===token){controller.setReady(false);status.textContent=error.message;}}
  }
  form.addEventListener("submit",event=>{
    event.preventDefault();
    try{load(youtubeId($("cue-video-url").value));}
    catch{controller.disarm();status.textContent="Use a valid HTTPS YouTube video link or video ID.";}
  });
  arm.addEventListener("click",()=>controller.toggle());
  function visibilityChanged(){
    if(!visible()){
      controller.disarm();setExpanded(false);
      try{if(player?.getPlayerState?.()===1)player.pauseVideo();}catch{}
    }else controller.refresh();
  }
  details.addEventListener("toggle",visibilityChanged);
  doc.addEventListener("visibilitychange",visibilityChanged);
  new MutationObserver(visibilityChanged).observe(main,{attributes:true,attributeFilter:["data-section"]});
  controller.disarm();
})(globalThis);
