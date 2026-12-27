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
  const MEDIA_STATES=["playing","paused","buffering","ready","ended"];
  function playbackState(n){return ({[-1]:"ready",0:"ended",1:"playing",2:"paused",3:"buffering",5:"ready"})[n]||null;}
  function createControl({visible,preserveOnHide=()=>false,apply,applyLayout=()=>{},applyPlayback=()=>{},applyVideo=()=>{},allowOpen=visible,openVideo=applyVideo,snapshotPlayback=()=>null,snapshotLayout=()=>null,changed=()=>{},now=Date.now}){
    let cue=null,ready=false,armed=false,opening=false,epoch=null,layoutSequence=null;
    let layoutMeta=null,lastLayoutReport=null,lastLayoutReportAt=-Infinity;
    let mediaMeta=null,mediaTransport=null,mediaEpoch=null,playbackSequence=null,videoSequence=0,lastReport=null,lastReportAt=-Infinity;
    const state=()=>({cue,ready,armed,mediaRole:mediaMeta?.mediaRole??null,mediaReady:mediaMeta?.mediaReady===true,
      canArm:ready&&visible()&&mediaMeta?.mediaRole!=="controller"});
    const render=()=>changed(state());
    function syncPlayback(force=false){
      if(!mediaMeta?.paired||!mediaTransport)return;
      const role=mediaMeta.mediaRole,hostEpoch=mediaMeta.mediaEpoch;
      if(role==="host"&&opening)return;
      if(role==="host"&&(!armed||!ready||!visible())){
        mediaTransport.release(hostEpoch);return;
      }
      if(!armed||!ready||!visible()||role==="controller")return;
      const actual=snapshotPlayback();
      if(!MEDIA_STATES.includes(actual))return;
      const reportEpoch=role==="host"?hostEpoch:null;
      if(role==="host"&&mediaMeta.mediaReady&&mediaMeta.playbackState===actual)return;
      const key=(reportEpoch||"claim")+":"+actual;
      // A retry is a new current state reading, never a replayed command.
      if(!force&&key===lastReport&&now()-lastReportAt<500)return;
      if(mediaTransport.report(actual,reportEpoch)){lastReport=key;lastReportAt=now();}
    }
    function syncLayout(force=false){
      if(!armed||!ready||!visible()||!layoutMeta?.paired||!mediaTransport?.layout||
        (mediaMeta&&mediaMeta.mediaRole!=="host"))return;
      const actual=snapshotLayout();
      if(!["full","normal"].includes(actual))return;
      if(actual===layoutMeta.layout){lastLayoutReport=null;return;}
      const key=epoch+":"+layoutSequence+":"+actual;
      if(!force&&key===lastLayoutReport&&now()-lastLayoutReportAt<500)return;
      if(mediaTransport.layout(actual)){lastLayoutReport=key;lastLayoutReportAt=now();}
    }
    function disarm(){opening=false;armed=false;syncPlayback(true);render();}
    function setReady(value,keepArm=false){ready=value===true;if(keepArm&&armed){opening=!ready;syncPlayback(true);render();}else disarm();}
    function suspend(){
      // A sleeping viewer keeps the local permission but not the session
      // baseline. No queued command may cross the sleep boundary.
      opening=false;cue=null;epoch=null;layoutSequence=null;layoutMeta=null;lastLayoutReport=null;lastLayoutReportAt=-Infinity;
      mediaMeta=null;mediaTransport=null;mediaEpoch=null;playbackSequence=null;videoSequence=0;lastReport=null;lastReportAt=-Infinity;
      render();
    }
    function observe(value,meta=null,transport=null){
      if(!visible()&&preserveOnHide()){suspend();return;}
      const prior=cue,previousEpoch=epoch,previousSequence=layoutSequence;
      const previousMediaEpoch=mediaEpoch,previousPlaybackSequence=playbackSequence,previousVideoSequence=videoSequence;
      cue=(value==="go"||value==="standby")?value:null;
      epoch=cue&&typeof meta?.pairEpoch==="string"?meta.pairEpoch:null;
      layoutSequence=epoch&&Number.isSafeInteger(meta.layoutSequence)?meta.layoutSequence:null;
      mediaMeta=cue&&typeof meta?.mediaRole==="string"?meta:null;
      mediaTransport=transport;
      mediaEpoch=mediaMeta?.mediaEpoch??null;
      playbackSequence=mediaEpoch&&Number.isSafeInteger(mediaMeta.playbackSequence)?mediaMeta.playbackSequence:null;
      if(!visible()||mediaMeta?.mediaRole==="controller")armed=false;
      const samePair=previousEpoch===epoch;
      if(armed&&!mediaMeta&&samePair&&prior&&cue&&cue!==prior){
        try{apply(cue);}catch{armed=false;}
      }
      if(armed&&epoch&&samePair&&previousSequence!==null&&layoutSequence>previousSequence&&["full","normal"].includes(meta.layout)&&(!mediaMeta||mediaMeta.mediaRole==="host")){
        try{applyLayout(meta.layout);}catch{armed=false;}
      }
      if(epoch&&samePair&&previousSequence!==null&&layoutSequence<previousSequence){
        layoutSequence=previousSequence;
      }else layoutMeta=epoch&&layoutSequence!==null?meta:null;
      if(!samePair){lastLayoutReport=null;lastLayoutReportAt=-Infinity;}
      const sameMedia=mediaEpoch&&mediaEpoch===previousMediaEpoch;
      if(armed&&sameMedia&&mediaMeta.mediaRole==="host"&&mediaMeta.mediaReady&&previousPlaybackSequence!==null&&playbackSequence>previousPlaybackSequence&&["play","pause"].includes(mediaMeta.playbackCommand)){
        try{applyPlayback(mediaMeta.playbackCommand);}catch{armed=false;}
      }
      if(sameMedia&&previousPlaybackSequence!==null&&playbackSequence<previousPlaybackSequence)playbackSequence=previousPlaybackSequence;
      videoSequence=mediaMeta?.videoReady&&Number.isSafeInteger(mediaMeta.videoSequence)?mediaMeta.videoSequence:0;
      const freshOpen=mediaMeta?.videoOpen===true&&samePair&&epoch&&allowOpen()&&mediaMeta.mediaRole==="host"&&mediaMeta.videoReady&&mediaMeta.videoStatus==="pending"&&
        (!sameMedia||videoSequence>previousVideoSequence)&&idPattern.test(mediaMeta.videoId||"");
      if(freshOpen){
        armed=true;opening=!ready;
        try{openVideo(mediaMeta.videoId,videoSequence,mediaEpoch);}catch{reportVideo("error",videoSequence,mediaEpoch);}
      }else if(armed&&ready&&sameMedia&&mediaMeta.mediaRole==="host"&&mediaMeta.videoReady&&mediaMeta.videoStatus==="pending"&&videoSequence>previousVideoSequence&&idPattern.test(mediaMeta.videoId||"")){
        try{applyVideo(mediaMeta.videoId,videoSequence,mediaEpoch);}catch{reportVideo("error",videoSequence,mediaEpoch);}
      }
      if(sameMedia&&videoSequence<previousVideoSequence)videoSequence=previousVideoSequence;
      if(!sameMedia){lastReport=null;lastReportAt=-Infinity;}
      syncLayout();syncPlayback();render();
    }
    function reportVideo(status,sequence,expectedEpoch){
      if(!armed||(!ready&&!(opening&&status==="error"))||!visible()||mediaMeta?.mediaRole!=="host"||!mediaMeta.videoReady||
        mediaMeta.videoStatus!=="pending"||mediaMeta.videoSequence!==sequence||mediaEpoch!==expectedEpoch)return false;
      return !!mediaTransport?.video?.(status,sequence,expectedEpoch);
    }
    function toggle(){
      if(armed){disarm();return false;}
      if(!state().canArm)return false;
      armed=true;syncLayout(true);syncPlayback(true);render();return true;
    }
    return {observe,setReady,disarm,suspend,toggle,state,refresh:render,syncPlayback,syncLayout,reportVideo};
  }
  if(typeof module==="object"&&module.exports){module.exports={youtubeId,createControl,playbackState};return;}
  const doc=root.document,$=id=>doc.getElementById(id);
  const viewer=$("cue-viewer"),main=$("mogwai-main"),form=$("cue-video-form");
  if(!viewer||!main||!form)return;
  const shell=$("cue-video-player"),stage=$("cue-video-stage"),screenActions=$("cue-video-screen-actions"),arm=$("cue-video-arm"),status=$("cue-video-status"),connection=$("cue-video-connection");
  let player=null,token=0,apiPromise=null,stateTimer=null,layoutTimer=null,exitingNative=false,wasNativeFull=false,remoteVideo=null;
  const nativeFull=()=>!!doc.fullscreenElement&&!!stage?.contains(doc.fullscreenElement);
  const visible=()=>main.dataset.section==="watch"&&doc.visibilityState!=="hidden";
  const controller=createControl({
    visible,preserveOnHide:()=>main.dataset.section==="watch"&&doc.visibilityState==="hidden",
    applyLayout(layout){setExpanded(layout==="full");},
    apply(cue){applyPlayer(cue==="go"?"play":"pause");},
    applyPlayback:applyPlayer,
    applyVideo:selectVideo,
    allowOpen:()=>doc.visibilityState!=="hidden"&&["watch","communication"].includes(main.dataset.section),
    openVideo(id,sequence,epoch){
      if(main.dataset.section!=="watch")root.MogwaiSections?.navigate("#watch");
      if(controller.state().ready&&player?.cueVideoById)selectVideo(id,sequence,epoch);
      else load(id,null,{id,sequence,epoch,result:null,cued:false});
    },
    snapshotPlayback(){try{return playbackState(player?.getPlayerState());}catch{return null;}},
    snapshotLayout(){return exitingNative?null:stage?.hasAttribute("data-expanded")||nativeFull()?"full":"normal";},
    changed(s){
      arm.hidden=connection.hidden=!s.ready||s.mediaRole==="controller";
      arm.disabled=!s.armed&&!s.canArm;
      arm.textContent=s.armed?"Disable phone control":"Enable phone control";
      connection.textContent=s.armed?(s.cue?(s.mediaRole===null?"Phone control enabled: Go plays; Standby pauses.":s.mediaReady?"Phone control enabled. The phone follows actual playback.":"Connecting the player to the phone…"):"Phone control waiting for the other device to reconnect."):
        s.mediaRole==="controller"?"The other device is hosting the player.":s.cue?"Both devices connected. Load a video and enable phone control.":s.ready?"Enable phone control now; it will wait for the phone to connect.":"Load a video to enable phone control.";
    }
  });
  function publishPlayer(){
    controller.syncPlayback(true);publishVideo();
    clearTimeout(stateTimer);
    // Coalesce rapid buffering/playing callbacks; report the current native
    // player reading again after the gateway’s short message-rate floor.
    stateTimer=setTimeout(()=>controller.syncPlayback(true),180);
  }
  function applyPlayer(action){
    if(!player)throw Error("Player unavailable.");
    status.textContent=action==="play"?"Play requested…":"Pause requested…";
    try{if(action==="play")player.playVideo();else player.pauseVideo();}
    catch(e){status.textContent="The player could not accept the command. Try its own controls.";throw e;}
  }
  function selectVideo(id,sequence,epoch){
    if(!player?.cueVideoById)throw Error("Player unavailable.");
    remoteVideo={id,sequence,epoch,result:null,cued:false};
    status.textContent="Loading video from phone…";
    try{
      if(youtubeId(player.getVideoUrl())===id&&player.getPlayerState()===5){remoteVideo.cued=true;publishVideo();return;}
    }catch{}
    try{player.cueVideoById(id);}
    catch{remoteVideo.result="error";publishVideo();}
  }
  function publishVideo(){
    const pending=remoteVideo;
    if(!pending)return;
    if(!pending.result)try{
      // cueVideoById requests a cued, not playing, video. Wait for the
      // matching video to actually reach CUED (5), not a stale playing state.
      if(pending.cued&&youtubeId(player.getVideoUrl())===pending.id&&[0,1,2,5].includes(player.getPlayerState()))pending.result="loaded";
    }catch{}
    if(pending.result&&controller.reportVideo(pending.result,pending.sequence,pending.epoch)){
      if(pending.result==="loaded")$("cue-video-url").value="https://youtu.be/"+pending.id;
      status.textContent=pending.result==="loaded"?"Video ready. Use Play or the video controls.":"This video could not load. Choose another video.";
    }
  }
  // The authenticated cue UI is the only producer of these confirmed values.
  root.MogwaiCueViewer=Object.freeze({youtubeId,observe(cue,meta,transport){
    if(remoteVideo&&(meta?.mediaEpoch!==remoteVideo.epoch||meta.videoSequence!==remoteVideo.sequence||meta.videoStatus!=="pending"))remoteVideo=null;
    controller.observe(cue,meta,transport);publishVideo();
  },disarm(){remoteVideo=null;controller.disarm();}});
  function setExpanded(expanded){
    if(!stage||!screenActions)return;
    stage.toggleAttribute("data-expanded",expanded);
    screenActions.hidden=!expanded;
    if(!expanded&&nativeFull()&&!exitingNative){
      exitingNative=true;
      Promise.resolve(doc.exitFullscreen?.()).catch(()=>{}).finally(()=>{exitingNative=false;publishLayout();});
    }
  }
  function publishLayout(){
    controller.syncLayout(true);
    clearTimeout(layoutTimer);
    layoutTimer=setTimeout(()=>controller.syncLayout(true),300);
  }
  function localExit(){setExpanded(false);publishLayout();}
  $("cue-video-exit")?.addEventListener("click",localExit);
  $("cue-video-browser-full")?.addEventListener("click",()=>stage.requestFullscreen?.().catch(()=>{}));
  doc.addEventListener("keydown",e=>{if(e.key==="Escape"&&stage?.hasAttribute("data-expanded"))localExit();});
  doc.addEventListener("fullscreenchange",()=>{
    const full=nativeFull();
    if(wasNativeFull&&!full)setExpanded(false);
    if(full||wasNativeFull)publishLayout();
    wasNativeFull=full;
  });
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
  async function load(id,start,pending=null){
    const generation=++token;clearTimeout(stateTimer);clearTimeout(layoutTimer);
    remoteVideo=pending;controller.setReady(false,!!pending);setExpanded(false);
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
      if(start)url.searchParams.set("start",start);
      frame.src=url.href;
      shell.append(frame);
      player=new root.YT.Player(frame,{events:{
        onReady(e){
          if(generation!==token)return;
          player=e.target;controller.setReady(true,!!pending&&remoteVideo===pending);
          status.textContent="Video ready. Press Play on the video.";
          if(pending&&remoteVideo===pending)selectVideo(pending.id,pending.sequence,pending.epoch);
        },
        onStateChange(e){
          if(generation!==token)return;
          if(remoteVideo&&e.data===5)remoteVideo.cued=true;
          const state={0:"Video ended",1:"Playing",2:"Paused",3:"Buffering…",5:"Video ready"}[e.data];
          if(state)status.textContent=state;
          publishPlayer();
        },
        onAutoplayBlocked(){
          if(generation===token){status.textContent="Playback blocked by browser. Press Play on the video once, then try the phone again.";publishPlayer();}
        },
        onError(){
          if(generation!==token)return;
          if(remoteVideo){
            remoteVideo.result="error";publishVideo();return;
          }
          controller.setReady(false);
          status.textContent="This video cannot play here. Try another embeddable video.";
        }
      }});
    }catch(error){if(generation===token){if(pending&&remoteVideo===pending){pending.result="error";publishVideo();}else controller.setReady(false);status.textContent=error.message;}}
  }
  form.addEventListener("submit",event=>{
    event.preventDefault();
    try{
      const value=$("cue-video-url").value.trim(),id=youtubeId(value);
      const start=value===id?null:new URL(value).searchParams.get("t");
      load(id,/^[1-9][0-9]{0,8}$/.test(start)?start:null);
    }
    catch{controller.disarm();status.textContent="Use a valid HTTPS YouTube video link or video ID.";}
  });
  arm.addEventListener("click",()=>controller.toggle());
  function visibilityChanged(){
    if(!visible()){
      remoteVideo=null;
      if(main.dataset.section==="watch"&&doc.visibilityState==="hidden")controller.suspend();
      else controller.disarm();
      setExpanded(false);
      try{if([1,3].includes(player?.getPlayerState?.()))player.pauseVideo();}catch{}
    }else controller.refresh();
  }
  doc.addEventListener("visibilitychange",visibilityChanged);
  new MutationObserver(visibilityChanged).observe(main,{attributes:true,attributeFilter:["data-section"]});
  controller.disarm();
})(globalThis);
