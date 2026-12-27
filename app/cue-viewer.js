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
  function validSource(meta){
    if(idPattern.test(meta.videoId||""))return true;
    try{return !!meta.lantern&&root.MogwaiWatchModules.link(meta.videoId).href===meta.videoId;}catch{return false;}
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
        (!sameMedia||videoSequence>previousVideoSequence)&&validSource(mediaMeta);
      if(freshOpen){
        armed=true;opening=!ready;
        try{openVideo(mediaMeta.videoId,videoSequence,mediaEpoch);}catch{reportVideo("error",videoSequence,mediaEpoch);}
      }else if(armed&&ready&&sameMedia&&mediaMeta.mediaRole==="host"&&mediaMeta.videoReady&&mediaMeta.videoStatus==="pending"&&videoSequence>previousVideoSequence&&validSource(mediaMeta)){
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
  const exit=$("cue-video-exit"),browserFull=$("cue-video-browser-full"),floatButton=$("cue-video-float"),windowStatus=$("cue-video-window-status");
  const external=$("watch-external");
  let player=null,token=0,apiPromise=null,stateTimer=null,layoutTimer=null,exitingNative=false,wasNativeFull=false,remoteVideo=null;
  let floating=null,openingFloat=false;
  const nativeFloat=!!root.documentPictureInPicture?.requestWindow;
  const canFloat=nativeFloat||root.matchMedia?.("(any-pointer:fine)").matches===true;
  const nativeFull=()=>!!doc.fullscreenElement&&!!stage?.contains(doc.fullscreenElement);
  const isFloating=()=>main.dataset.section==="watch"&&!!floating&&!floating.win.closed&&floating.win.document.visibilityState!=="hidden";
  const visible=()=>main.dataset.section==="watch"&&(doc.visibilityState!=="hidden"||isFloating());
  const controller=createControl({
    visible,preserveOnHide:()=>main.dataset.section==="watch"&&doc.visibilityState==="hidden",
    applyLayout(layout){setExpanded(layout==="full");},
    apply(cue){applyPlayer(cue==="go"?"play":"pause");},
    applyPlayback:applyPlayer,
    applyVideo:selectVideo,
    allowOpen:()=>doc.visibilityState!=="hidden"&&["watch","communication"].includes(main.dataset.section),
    openVideo(id,sequence,epoch){
      if(main.dataset.section!=="watch")root.MogwaiSections?.navigate("#watch");
      if(!idPattern.test(id))loadSource(id,{id,sequence,epoch,result:null});
      else if(controller.state().ready&&player?.cueVideoById)selectVideo(id,sequence,epoch);
      else load(id,null,{id,sequence,epoch,result:null,cued:false});
    },
    snapshotPlayback(){try{return playbackState(player?.getPlayerState());}catch{return null;}},
    snapshotLayout(){return exitingNative?null:stage?.hasAttribute("data-expanded")||nativeFull()?"full":"normal";},
    changed(s){
      renderScreen(s.ready);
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
    if(!idPattern.test(id))return loadSource(id,{id,sequence,epoch,result:null});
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
      if(pending.result==="loaded")$("cue-video-url").value=idPattern.test(pending.id)?"https://youtu.be/"+pending.id:pending.id;
      if(!idPattern.test(pending.id))return;
      status.textContent=pending.result==="loaded"?"Video ready. Use Play or the video controls.":"This video could not load. Choose another video.";
    }
  }
  // The authenticated cue UI is the only producer of these confirmed values.
  root.MogwaiCueViewer=Object.freeze({youtubeId,isFloating,
    scene(){
      if(!visible()||!controller.state().ready||!player)throw Error("Load a video in Watch first.");
      const id=youtubeId(player.getVideoUrl()),time=player.getCurrentTime();
      if(!Number.isFinite(time)||time<0)throw Error("Playback position unavailable.");
      if(stage.hasAttribute("data-expanded")||nativeFull())localExit();
      return {id,seconds:Math.floor(time)};
    },
    observe(cue,meta,transport){
    if(remoteVideo&&(meta?.mediaEpoch!==remoteVideo.epoch||meta.videoSequence!==remoteVideo.sequence||meta.videoStatus!=="pending"))remoteVideo=null;
    controller.observe(cue,meta,transport);publishVideo();
  },disarm(){remoteVideo=null;controller.disarm();}});
  function renderScreen(ready=controller.state().ready){
    const full=stage.hasAttribute("data-expanded")||nativeFull();
    screenActions.hidden=!ready;
    exit.hidden=!full;
    browserFull.hidden=!!floating||nativeFull();
    browserFull.textContent=full?"Browser full screen":"Full screen";
    floatButton.hidden=!canFloat||!!player?.source;
    if($("scene-mark"))$("scene-mark").hidden=!!player?.source;
    floatButton.disabled=openingFloat;
    floatButton.textContent=floating?"Return to Watch":"Float";
    stage.toggleAttribute("data-floating",!!floating&&player!==floating.inline);
  }
  function setExpanded(expanded){
    if(!stage||!screenActions)return;
    if(expanded&&floating&&doc.visibilityState!=="hidden")closeFloat();
    if(expanded&&floating)return;
    stage.toggleAttribute("data-expanded",expanded);
    renderScreen();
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
  exit.addEventListener("click",localExit);
  browserFull.addEventListener("click",()=>{
    if(!stage.requestFullscreen){setExpanded(true);publishLayout();return;}
    stage.requestFullscreen().catch(()=>{setExpanded(true);publishLayout();});
  });
  floatButton.addEventListener("click",()=>floating?closeFloat():openFloat());
  doc.addEventListener("keydown",e=>{
    if(e.key!=="Escape")return;
    if(floating)closeFloat();
    else if(stage.hasAttribute("data-expanded"))localExit();
  });
  doc.addEventListener("fullscreenchange",()=>{
    const full=nativeFull();
    if(wasNativeFull&&!full)setExpanded(false);
    renderScreen();
    if(full||wasNativeFull)publishLayout();
    wasNativeFull=full;
  });
  // Reparenting a YouTube iframe into another document reloads it. Keep the
  // inline player intact until the window is ready. Only one player owns
  // playback and the existing phone session at a time.
  function playbackPosition(source){
    const time=source.getCurrentTime();
    return {id:youtubeId(source.getVideoUrl()),time:Number.isFinite(time)?Math.max(0,time):0,
      playing:[1,3].includes(source.getPlayerState()),volume:source.getVolume?.(),muted:source.isMuted?.()};
  }
  function resumeAt(target,position){
    if(Number.isFinite(position.volume))target.setVolume?.(position.volume);
    if(position.muted!==undefined)position.muted?target.mute?.():target.unMute?.();
    const video={videoId:position.id,startSeconds:position.time};
    if(position.playing&&visible())target.loadVideoById(video);
    else target.cueVideoById(video);
  }
  function closeFloat(restore=true){
    const session=floating;
    if(!session)return;
    floating=null;
    clearTimeout(session.timeout);
    const active=player!==session.inline;
    let position;
    if(active){
      const preview=player;
      try{position=playbackPosition(preview);}catch{}
      player=session.inline;
      try{preview.pauseVideo();}catch{}
    }
    try{session.preview?.destroy();}catch{}
    if(!session.win.closed)session.win.close();
    windowStatus.textContent="";
    renderScreen();
    if(restore&&doc.visibilityState==="hidden"){
      visibilityChanged();
      doc.dispatchEvent(new Event("mogwai-float-closed"));
    }
    if(restore&&active&&position){
      try{resumeAt(player,position);}catch{windowStatus.textContent="Press Play to resume in Watch.";}
    }
  }
  async function openFloat(){
    if(!canFloat||openingFloat||floating||!visible()||!controller.state().ready)return;
    const generation=token;
    openingFloat=true;renderScreen();
    windowStatus.textContent="";
    let session;
    try{
      const win=nativeFloat?await root.documentPictureInPicture.requestWindow({width:432,height:243}):
        root.open("about:blank","_blank","popup,width=432,height=243,resizable=yes");
      if(!win)throw Error("Window blocked");
      if(generation!==token||!visible()||!controller.state().ready){win.close();return;}
      session=floating={win,inline:player};
      const failed=()=>{
        if(floating!==session)return;
        closeFloat();
        windowStatus.textContent="Could not play in the floating window. Use Watch instead.";
      };
      win.addEventListener("pagehide",()=>{if(floating===session)closeFloat();},{once:true});
      win.document.addEventListener("visibilitychange",()=>{
        if(floating===session&&!visible())closeFloat();
      });
      win.document.title="Mogwai · Video";
      const body=win.document.body;
      body.style.cssText="margin:0;width:100vw;height:100vh;background:#000;overflow:hidden";
      const style=win.document.createElement("style");
      style.textContent="iframe{display:block;border:0;width:100%;height:100%}";
      win.document.head.append(style);
      localExit();
      windowStatus.textContent="Opening floating player…";
      session.timeout=setTimeout(failed,12000);
      // The iframe posts its events to its own parent window, not the opener.
      await youtubeAPI(win);
      if(floating!==session)return;
      const initial=playbackPosition(player);
      session.preview=createPlayer(body,initial.id,Math.floor(initial.time),target=>{
        if(floating!==session)return;
        clearTimeout(session.timeout);
        try{
          const position=playbackPosition(session.inline);
          player=target;
          session.inline.pauseVideo();
          renderScreen();
          resumeAt(target,position);
          windowStatus.textContent="Video in floating window.";
        }catch{failed();}
      },failed,win);
    }catch{
      if(generation!==token||session&&session!==floating)return;
      closeFloat();
      windowStatus.textContent="Could not open the floating window. Check browser permissions and try again.";
    }finally{openingFloat=false;renderScreen();}
  }
  function youtubeAPI(win=root){
    if(win.YT?.Player)return Promise.resolve();
    if(win===root&&apiPromise)return apiPromise;
    const promise=new Promise((resolve,reject)=>{
      const script=win.document.createElement("script");
      let timer;
      function finish(error){
        clearTimeout(timer);
        if(error){script.remove();reject(error);}else resolve();
      }
      win.onYouTubeIframeAPIReady=()=>finish();
      script.src="https://www.youtube.com/iframe_api";
      script.referrerPolicy="strict-origin-when-cross-origin";
      script.onerror=()=>finish(Error("YouTube player could not load."));
      timer=setTimeout(()=>finish(Error("YouTube player timed out.")),15000);
      win.document.head.append(script);
    }).catch(e=>{if(win===root)apiPromise=null;throw e;});
    if(win===root)apiPromise=promise;
    return promise;
  }
  function createPlayer(host,id,start,ready,failed,win=root){
    const generation=token,inline=win===root;
    const frame=win.document.createElement("iframe");
    frame.title="YouTube video";
    frame.referrerPolicy="strict-origin-when-cross-origin";
    frame.allow="autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen=inline;
    const url=new URL("https://www.youtube.com/embed/"+id);
    url.search=new URLSearchParams({enablejsapi:"1",origin:root.location.origin,playsinline:"1",autoplay:"0"});
    if(start)url.searchParams.set("start",start);
    frame.src=url.href;
    host.append(frame);
    let instance;
    const active=()=>generation===token&&instance===player;
    instance=new win.YT.Player(frame,{events:{
      onReady(e){if(generation===token)ready(e.target);},
      onStateChange(e){
        if(!active())return;
        if(remoteVideo&&e.data===5)remoteVideo.cued=true;
        const state={0:"Video ended",1:"Playing",2:"Paused",3:"Buffering…",5:"Video ready"}[e.data];
        if(state)status.textContent=state;
        publishPlayer();
      },
      onAutoplayBlocked(e){
        if(active()){status.textContent="Playback blocked by browser. Press Play on the video once, then try the phone again.";publishPlayer();}
      },
      onError(e){
        if(generation!==token)return;
        if(active()&&remoteVideo){remoteVideo.result="error";publishVideo();return;}
        if(failed){failed();return;}
        if(!active())return;
        controller.setReady(false);
        status.textContent="This video cannot play here. Try another embeddable video.";
      }
    }});
    return instance;
  }
  function loadSource(value,pending=null){
    const source=root.MogwaiWatchModules.resolve(value);
    closeFloat(false);
    const generation=++token;
    clearTimeout(stateTimer);clearTimeout(layoutTimer);
    remoteVideo=pending;controller.setReady(false,!!pending);setExpanded(false);
    try{player?.destroy();}catch{}
    player=null;shell.replaceChildren();shell.hidden=true;
    external.href=value;
    external.textContent="Open "+new URL(value).hostname+" in a new tab";
    external.hidden=false;
    if(source.kind==="page"){
      status.textContent="Open this service on the watching device. Use its own playback controls.";
      if(pending){
        pending.result="loaded";
        controller.setReady(true,true);
        publishVideo();
        controller.setReady(false);
      }
      return;
    }
    shell.hidden=false;
    status.textContent="Loading video…";
    const element=doc.createElement(source.kind==="video"?"video":"iframe");
    let current=5,ready=false;
    const failed=()=>{
      if(generation!==token)return;
      if(pending&&remoteVideo===pending){pending.result="error";publishVideo();}
      controller.setReady(false);
      player?.destroy();player=null;
      shell.hidden=true;
      status.textContent="This player did not load. Open the link or try a different module.";
    };
    const timeout=setTimeout(failed,20000);
    function update(state){
      if(generation!==token)return;
      current=state;
      if(!ready){
        clearTimeout(timeout);ready=true;
        controller.setReady(true,!!pending&&remoteVideo===pending);
        status.textContent="Video ready. Press Play.";
        if(pending&&remoteVideo===pending)pending.result="loaded";
      }
      publishPlayer();
    }
    let detach=()=>{};
    const adapter={getPlayerState:()=>current,source:true,destroy(){clearTimeout(timeout);detach();element.remove();}};
    if(source.kind==="video"){
      element.controls=true; element.playsInline=true; element.preload="metadata";
      adapter.playVideo=()=>element.play().catch(()=>{status.textContent="Press Play on the video to allow playback.";});
      adapter.pauseVideo=()=>element.pause();
      detach=()=>{element.pause();element.removeAttribute("src");element.load();};
      element.addEventListener("loadedmetadata",()=>update(5));
      element.addEventListener("playing",()=>update(1));
      element.addEventListener("waiting",()=>{if(ready&&!element.paused)update(3);});
      element.addEventListener("pause",()=>{if(ready)update(element.ended?0:2);});
      element.addEventListener("ended",()=>update(0));
      element.addEventListener("error",failed);
    }else{
      const m=source.module,origin=new URL(source.url).origin;
      element.title=m.name; element.referrerPolicy="no-referrer";
      element.setAttribute("sandbox","allow-scripts allow-same-origin");
      element.allow="fullscreen; autoplay";
      const receive=event=>{
        if(event.origin!==origin||event.source!==element.contentWindow)return;
        const value=event.data?.[m.field];
        for(const [name,n] of [["ready",5],["playing",1],["paused",2],["ended",0],["buffering",3]]){
          if(typeof value==="string"&&m.events[name]===value){update(n);break;}
        }
      };
      root.addEventListener("message",receive);
      detach=()=>root.removeEventListener("message",receive);
      adapter.playVideo=()=>element.contentWindow.postMessage(m.play,origin);
      adapter.pauseVideo=()=>element.contentWindow.postMessage(m.pause,origin);
    }
    player=adapter;
    shell.append(element);
    element.src=source.url;
  }
  async function load(id,start,pending=null){
    if(external)external.hidden=true;
    closeFloat(false);
    const generation=++token;clearTimeout(stateTimer);clearTimeout(layoutTimer);
    remoteVideo=pending;controller.setReady(false,!!pending);setExpanded(false);
    try{player?.destroy();}catch{}
    player=null;shell.replaceChildren();shell.hidden=false;
    status.textContent="Loading YouTube player…";
    try{
      await youtubeAPI();
      if(generation!==token)return;
      if(!visible()){shell.hidden=true;status.textContent="Viewer closed. Load the video again when ready.";return;}
      player=createPlayer(shell,id,start,target=>{
        player=target;controller.setReady(true,!!pending&&remoteVideo===pending);
        status.textContent="Video ready. Press Play on the video.";
        if(pending&&remoteVideo===pending)selectVideo(pending.id,pending.sequence,pending.epoch);
      });
    }catch(error){if(generation===token){if(pending&&remoteVideo===pending){pending.result="error";publishVideo();}else controller.setReady(false);status.textContent=error.message;}}
  }
  form.addEventListener("submit",event=>{
    event.preventDefault();
    try{
      const value=$("cue-video-url").value.trim(),id=youtubeId(value);
      const start=value===id?null:new URL(value).searchParams.get("t");
      load(id,/^[1-9][0-9]{0,8}$/.test(start)?start:null);
    }
    catch{
      try{loadSource($("cue-video-url").value.trim());}
      catch{controller.disarm();status.textContent="Use an HTTPS video or service link, or a YouTube ID.";}
    }
  });
  arm.addEventListener("click",()=>controller.toggle());
  function visibilityChanged(){
    if(!visible()){
      closeFloat(false);
      remoteVideo=null;
      if(main.dataset.section==="watch"&&doc.visibilityState==="hidden")controller.suspend();
      else controller.disarm();
      setExpanded(false);
      try{if([1,3].includes(player?.getPlayerState?.()))player.pauseVideo();}catch{}
    }else controller.refresh();
  }
  doc.addEventListener("visibilitychange",visibilityChanged);
  root.addEventListener?.("pagehide",()=>closeFloat(false));
  new MutationObserver(visibilityChanged).observe(main,{attributes:true,attributeFilter:["data-section"]});
  controller.disarm();
})(globalThis);
