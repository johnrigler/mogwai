(function(root){
  "use strict";
  function bind({document,MSIE,peer,window,signaling,fetcher,cryptoLink,
                 schedule=setTimeout,cancel=clearTimeout,now=Date.now}){
    const $=id=>document.getElementById("headless-"+id);
    let active=null,generation=0,aborter=null,connecting=false,liveWanted=false,retryTimer=null,retries=0,freshTimer=null;
    let lastVisibleBeat=null,minFreshTime=null,wakeLock=null,wakePending=false,wakeRevision=0,resumeCuePending=false,firstCueDue=null,lastFailure="Connection lost.";
    const retryDelays=[3000,8000,15000,30000,70000];
    const heartbeatButton=$("heartbeat"),heartbeatMeta=$("heartbeat-meta"),liveBox=$("live-box"),liveBadge=$("live-badge");
    let cueFreshAt=null, confirmedCue=null, confirmedState=null, pendingCue=null, pendingTimer=null,pendingLayout=null,layoutTimer=null,pendingPlayback=null,playbackTimer=null,pendingVideo=null,videoTimer=null;
    const cueOutput=$("cue-result"),cueStatus=$("cue-status"),cueGo=$("cue-go"),cueStandby=$("cue-standby"),cueBox=$("cue-box"),cueToggle=$("cue-toggle");
    const layoutPanel=$("layout-controls"),layoutToggle=$("layout-toggle"),layoutStatus=$("layout-status");
    const videoInput=document.getElementById("cue-video-url"),videoButton=$("video-load"),videoStatus=$("video-status");
    const compact=!!cueToggle, intentKey="mogwai.cue.live.v1";
    let remotePanel=false,linkSent=false;
    function rememberIntent(wanted){if(compact)try{if(wanted)window.localStorage.setItem(intentKey,"1");else window.localStorage.removeItem(intentKey);}catch{}}
    function rememberedIntent(){try{return compact&&window.localStorage.getItem(intentKey)==="1";}catch{return false;}}
    function clearPending(){if(pendingTimer!==null)cancel(pendingTimer);pendingTimer=null;pendingCue=null;}
    function clearLayout(){if(layoutTimer!==null)cancel(layoutTimer);layoutTimer=null;pendingLayout=null;}
    function clearPlayback(){if(playbackTimer!==null)cancel(playbackTimer);playbackTimer=null;pendingPlayback=null;}
    function clearVideo(){if(videoTimer!==null)cancel(videoTimer);videoTimer=null;pendingVideo=null;}
    const playing=v=>v==="playing"||v==="buffering";
    const playbackLabels={playing:"PLAYING",paused:"PAUSED",buffering:"BUFFERING",ready:"READY",ended:"ENDED"};
    const playbackTransport={
      report:(state,epoch)=>visible()&&!!confirmedState&&active?.reportPlayback?.(state,epoch),
      release:epoch=>visible()&&!!confirmedState&&active?.releasePlayback?.(epoch),
      layout:value=>visible()&&!!confirmedState?.pairEpoch&&active?.sendLayout?.(value),
      video:(status,sequence,epoch)=>visible()&&confirmedState?.mediaEpoch===epoch&&active?.reportVideo?.(status,sequence,epoch)
    };
    function renderVideo(state,ready,loading){
      if(!videoButton)return;
      videoButton.disabled=!ready||loading;
      videoButton.hidden=state?.mediaRole==="host";
      videoStatus.textContent=videoButton.hidden?"":!ready?(state?.videoOpen?"Connect both devices to load a video on the other screen.":"For Chromebook playback, connect both devices. On the Chromebook, load a video in Watch and enable phone control."):
        loading?"Loading on the Chromebook…":state.videoStatus==="loaded"?(linkSent?"Link delivered. Check the Chromebook.":"Video ready on the Chromebook."):state.videoStatus==="error"?"Video could not be loaded. Try another link.":"";
    }
    function renderCue(state=null){
      const paired=state?.paired===true&&visible();
      confirmedCue=paired?state.cue:null;confirmedState=paired?state:null;
      if(compact)try{
        window.MogwaiLantern?.observe(confirmedState,(message,epoch)=>visible()&&confirmedState?.pairEpoch===epoch&&active?.sendLantern?.(message,epoch),liveWanted);
      }catch{/* A game must not interrupt the shared connection. */}
      if(compact)try{window.MogwaiCueViewer?.observe(confirmedCue,confirmedState,playbackTransport);}catch{/* optional viewer must never interrupt cues */}
      if(!paired||pendingCue===confirmedCue)clearPending();
      const mediaMode=compact&&paired&&typeof state.mediaRole==="string";
      const actual=mediaMode&&state.mediaReady?state.playbackState:null;
      const playbackReady=mediaMode&&state.mediaReady&&state.mediaRole==="controller"&&!!playbackLabels[actual];
      // Keep the phone's panel in place across missed updates, not its authority
      // to send commands. Only a fresh controller state can enable the buttons.
      if(playbackReady)remotePanel=true;
      else if(!liveWanted||paired&&(!mediaMode||state.mediaRole==="host"))remotePanel=false;
      const recovering=remotePanel&&!playbackReady;
      const videoReady=mediaMode&&state.videoReady===true&&(state.videoOpen?state.mediaRole!=="host":playbackReady);
      if(!videoReady||pendingVideo&&(pendingVideo.epoch!==state.mediaEpoch||state.videoSequence>pendingVideo.sequence))clearVideo();
      const loadingVideo=videoReady&&(!!pendingVideo||state.videoStatus==="pending");
      renderVideo(confirmedState,videoReady,loadingVideo);
      if(!playbackReady||pendingPlayback&&(pendingPlayback.epoch!==state.mediaEpoch||
        (pendingPlayback.command==="play"?actual==="playing":["paused","ready","ended"].includes(actual))))clearPlayback();
      if(cueOutput)cueOutput.textContent=paired?(mediaMode?(playbackLabels[actual]||"WAITING FOR VIDEO"):state.cue.toUpperCase()):compact?(liveWanted?"WAITING":"DISCONNECTED"):"WAITING";
      if(recovering&&!paired&&!lastVisibleBeat&&cueOutput)cueOutput.textContent="RECONNECTING";
      cueBox?.toggleAttribute?.("data-playback",remotePanel);
      if(cueBox)cueBox.dataset.cue=paired?(mediaMode?(actual?playing(actual)?"go":"standby":"waiting"):state.cue):"waiting";
      if(cueStatus)cueStatus.textContent=paired?(mediaMode?(pendingPlayback?"Waiting for actual playback…":state.mediaRole==="host"?"Sharing this device’s playback state.":actual?"Connected to the viewer.":state.videoOpen?"Both devices connected. Load a video from either device.":"Open Watch and enable phone control on the watching device."):
        (pendingCue?"Waiting for confirmation…":"Both devices connected through rigler.org.")):
        compact?(liveWanted?(lastVisibleBeat?(cueFreshAt===null?"Checking the shared connection…":"Connected to rigler.org. Waiting for the other device."):"Connecting to rigler.org…"):"Connect on both devices."):"Connect live on both devices.";
      if(cueStatus&&recovering&&paired)cueStatus.textContent="Waiting for playback status from the Chromebook.";
      if(cueGo)cueGo.disabled=!paired;
      if(cueStandby)cueStandby.disabled=!paired;
      const layoutReady=paired&&typeof state.pairEpoch==="string"&&Number.isSafeInteger(state.layoutSequence)&&(!mediaMode||playbackReady);
      if(!layoutReady||pendingLayout&&(pendingLayout.epoch!==state.pairEpoch||state.layoutSequence>pendingLayout.sequence))clearLayout();
      if(cueToggle){
        cueToggle.hidden=!remotePanel&&(mediaMode||!paired);
        cueToggle.disabled=mediaMode?!playbackReady||!!pendingPlayback||loadingVideo:!paired||!!pendingCue||!!pendingLayout;
        cueToggle.textContent=recovering?"Play / Pause":mediaMode?(playing(actual)?"Pause":"Play"):paired?(state.cue==="go"?"Switch to Standby":"Switch to Go"):"Waiting for both devices";
      }
      if(layoutPanel)layoutPanel.hidden=!layoutReady&&!remotePanel;
      if(layoutToggle){
        const expanded=layoutReady&&state.layout==="full";
        layoutToggle.textContent=recovering?"Screen size":expanded?"Exit full screen":"Full screen";
        layoutToggle.setAttribute?.("aria-pressed",String(expanded));
        layoutToggle.disabled=!layoutReady||!!pendingLayout||!!pendingCue;
      }
      if(layoutStatus)layoutStatus.textContent=layoutReady?(pendingLayout?"Waiting for layout confirmation…":""):"";

    }
    function sendCue(value){
      if(compact&&(!confirmedCue||pendingCue||pendingLayout||typeof confirmedState?.mediaRole==="string"||!visible()))return;
      if(active?.sendCue?.(value)){
        if(cueStatus)cueStatus.textContent="Sending cue…";
        if(compact){
          pendingCue=value;cueToggle.disabled=true;if(layoutToggle)layoutToggle.disabled=true;
          pendingTimer=schedule(()=>{clearPending();renderCue(confirmedState);if(cueStatus)cueStatus.textContent="Not confirmed. Check the other screen before retrying.";},3500);
        }
      }
    }
    function sendLayout(value){
      if(!confirmedState?.pairEpoch||pendingLayout||pendingCue||!visible()||layoutToggle?.disabled)return;
      if(active?.sendLayout?.(value)){
        pendingLayout={epoch:confirmedState.pairEpoch,sequence:confirmedState.layoutSequence};
        renderCue(confirmedState);
        layoutTimer=schedule(()=>{clearLayout();renderCue(confirmedState);if(layoutStatus)layoutStatus.textContent="Layout request not confirmed.";},3500);
      }
    }
    function sendPlayback(){
      const state=confirmedState;
      if(state?.mediaRole!=="controller"||!state.mediaReady||!visible()||pendingPlayback||pendingVideo||state.videoStatus==="pending")return;
      const command=playing(state.playbackState)?"pause":"play";
      if(active?.sendPlayback?.(command,state.mediaEpoch)){
        pendingPlayback={epoch:state.mediaEpoch,command};
        renderCue(confirmedState);
        playbackTimer=schedule(()=>{clearPlayback();renderCue(confirmedState);if(cueStatus)cueStatus.textContent="Playback not confirmed. Check the viewer.";},4500);
      }
    }
    if(videoButton)videoButton.onclick=()=>{
      const state=confirmedState;
      if(!state?.videoReady||state.mediaRole==="host"||(!state.videoOpen&&(state.mediaRole!=="controller"||!state.mediaReady))||pendingVideo||state.videoStatus==="pending"||!visible())return;
      let id;
      try{id=window.MogwaiCueViewer.youtubeId(videoInput.value);}catch{
        try{
          if(!state.lantern)throw Error();
          id=window.MogwaiWatchModules.link(videoInput.value.trim()).href;
        }catch{videoStatus.textContent=state.lantern?"Use a public HTTPS video or service link.":"Paste a valid HTTPS YouTube link. Other links require an updated relay.";return;}
      }
      if(active?.sendVideo?.(id,state.mediaEpoch??(state.videoOpen?state.pairEpoch?.slice(0,32):null))){
        linkSent=id.startsWith("https://");
        pendingVideo={epoch:state.mediaEpoch,sequence:state.videoSequence};
        renderCue(state);
        videoTimer=schedule(()=>{clearVideo();renderCue(confirmedState);videoStatus.textContent="Request not confirmed. Check the watching device.";},5000);
      }else videoStatus.textContent="Not connected. Try again after reconnecting.";
    };
    videoInput?.addEventListener?.("input",()=>{
      if(!videoButton.disabled)videoStatus.textContent="";
    });
    if(layoutToggle)layoutToggle.onclick=()=>sendLayout(confirmedState?.layout==="full"?"normal":"full");
    if(cueGo)cueGo.onclick=()=>sendCue("go");
    if(cueStandby)cueStandby.onclick=()=>sendCue("standby");
    if(cueToggle)cueToggle.onclick=()=>typeof confirmedState?.mediaRole==="string"?sendPlayback():sendCue(confirmedCue==="go"?"standby":"go");
    // A visible video-only window is still a local watching device. This
    // exception never applies to a hidden phone or the media-notes tools.
    const floating=()=>compact&&window.MogwaiCueViewer?.isFloating?.()===true;
    const keepAwake=$("keep-awake"),wakeStatus=$("wake-status"),visible=()=>document.visibilityState!=="hidden"||floating();
    const online=()=>window.navigator?.onLine!==false;
    const transientStatus=new Set(["No remote heartbeat received; connection closed.","Peer disconnected.","Network connection failed (ICE).",
      "Data channel failed.","Session expired; create a new offer.","Another connection is active. Wait briefly, then retry.",
      "Rigler.org signaling is unavailable. Try again shortly.","ICE gathering timed out.","Connection attempt cancelled or timed out. Retry when ready.","No fresh heartbeat after resume.","No fresh shared session from rigler.org.","Cue bridge is unavailable. Try again when rigler.org is ready."]);
    const noticePanel=$("join-notice"),noticeButton=$("join-other"),directJoin=document.getElementById("direct-join");
    let noticeTimer=null,noticeDeadline=0;
    function clearNotice(){
      if(noticeTimer!==null)cancel(noticeTimer);
      noticeTimer=null;noticeDeadline=0;
      if(noticePanel)noticePanel.hidden=true;
      if(noticeButton)noticeButton.disabled=true;
    }
    function renderNotice(beat){
      if(!noticePanel||!noticeButton||!directJoin)return;
      const estimatedRemoteTime=lastVisibleBeat?lastVisibleBeat.generatedAt+Math.max(0,Math.floor((now()-lastVisibleBeat.receivedAt)/1000)):beat.generatedAt;
      const ttl=Number.isSafeInteger(beat.pendingJoinUntil)?beat.pendingJoinUntil-Math.max(beat.generatedAt,estimatedRemoteTime):0;
      if(!visible()||directJoin.disabled||ttl<=0||ttl>8){clearNotice();return;}
      if(noticeTimer!==null)cancel(noticeTimer);
      const deadline=now()+ttl*1000;noticeDeadline=deadline;
      noticePanel.hidden=false;noticeButton.disabled=false;
      noticeTimer=schedule(()=>{if(noticeDeadline===deadline)clearNotice();},ttl*1000);
    }
    if(noticeButton)noticeButton.onclick=()=>{
      // A notice only points to the existing explicit Join action. A
      // click still starts the normal signed rendezvous and mutual proof.
      const permitted=liveWanted&&active&&visible()&&noticeDeadline>now()&&!noticePanel?.hidden&&directJoin&&!directJoin.disabled;
      clearNotice();
      if(permitted)directJoin.click();
    };
    directJoin?.addEventListener?.("click",clearNotice);
    let diagnosticQueue=[],diagnosticStored=0;
    function diagnosticStatus(message){const el=document.getElementById("direct-diag-status");if(el)el.textContent=message;}
    function flushDiagnostics(){
      while(diagnosticQueue.length&&active?.reportDiagnostic?.(diagnosticQueue[0]))diagnosticQueue.shift();
    }
    window.addEventListener("mogwai-direct-diagnostic",event=>{
      if(!event.detail||typeof event.detail!=="object")return;
      if(diagnosticQueue.length>=64)diagnosticQueue.shift();
      diagnosticQueue.push(event.detail);
      flushDiagnostics();
      if(diagnosticQueue.length)diagnosticStatus("Diagnostics waiting for the authenticated rigler.org connection.");
    });
    async function heartbeatCapabilities(signal){
      if(!signaling?.RIGLER_URL)return {};
      try{
        const response=await fetcher(new URL("../../health",signaling.RIGLER_URL+"/").href,{signal,credentials:"omit",cache:"no-store",redirect:"error"});
        if(!response.ok)return {};
        const capabilities=(await response.json())?.capabilities;
        return {diagnostics:capabilities?.mogwaiWebRTCDiagnostics===true,notices:capabilities?.mogwaiWebRTCJoinNotices===true,cue:capabilities?.mogwaiWebRTCCueBridge===true,layout:capabilities?.mogwaiWebRTCCueLayout===true,media:capabilities?.mogwaiWebRTCPlayback===true,video:capabilities?.mogwaiWebRTCVideoLoad===true,openVideo:capabilities?.mogwaiWebRTCVideoOpen===true};
      }catch{return {};}
    }
    function liveState(state,label){if(liveBox)liveBox.dataset.state=state;if(liveBadge)liveBadge.textContent=label;}
    function enableHeartbeat(enabled){if(heartbeatButton){heartbeatButton.disabled=!enabled;if(compact)heartbeatButton.hidden=!enabled;}if(compact)$("stop").hidden=enabled;}
    function clearResult(){ $("result").textContent="—";if(heartbeatMeta)heartbeatMeta.textContent="Waiting for the first remote value."; }
    function clearRetry(){if(retryTimer!==null)cancel(retryTimer);retryTimer=null;}
    function clearFresh(){if(freshTimer!==null)cancel(freshTimer);freshTimer=null;minFreshTime=null;}
    function setWakeStatus(message){if(wakeStatus)wakeStatus.textContent=message;}
    function releaseWake(){
      wakeRevision++;const lock=wakeLock;wakeLock=null;wakePending=false;
      if(lock)Promise.resolve(lock.release()).catch(()=>{});
      setWakeStatus(keepAwake?.checked?"Display hold inactive.":"Display uses normal power settings.");
    }
    async function requestWake(){
      if(!keepAwake?.checked||!liveWanted||!visible()||wakeLock||wakePending)return;
      if(!window.navigator?.wakeLock?.request){setWakeStatus("Screen wake lock not available on this browser.");return;}
      const revision=++wakeRevision;wakePending=true;
      try{
        const lock=await window.navigator.wakeLock.request("screen");
        if(revision!==wakeRevision||!keepAwake.checked||!liveWanted||!visible()){
          await lock.release();return;
        }
        wakeLock=lock;
        if(lock.released){wakeLock=null;setWakeStatus("Display hold unavailable; connection can still resume when visible.");return;}
        setWakeStatus("Display held awake while this view is visible.");
        lock.addEventListener("release",()=>{
          if(wakeLock!==lock)return;
          wakeLock=null;setWakeStatus("Display hold released by browser; it may sleep.");
        });
      }catch{if(revision===wakeRevision)setWakeStatus("Display hold unavailable; connection can still resume when visible.");}
      finally{if(revision===wakeRevision)wakePending=false;}
    }
    if(keepAwake){
      keepAwake.onchange=()=>{if(!keepAwake.checked)releaseWake();else if(liveWanted)requestWake();else setWakeStatus("Starts when you tap Connect live.");};
      if(!window.navigator?.wakeLock?.request){keepAwake.disabled=true;setWakeStatus("Screen wake lock not available on this browser.");}
    }
    function resetTransport(status,keepLive=false){
      cueFreshAt=null;firstCueDue=null;lastVisibleBeat=null;resumeCuePending=false;renderCue();
      generation++;connecting=false;const old=active;active=null;old?.stop();aborter?.abort();aborter=null;
      clearRetry();clearFresh();clearNotice();
      if($("start"))$("start").disabled=keepLive;$("stop").disabled=!keepLive;if($("connect"))$("connect").disabled=true;if($("auto"))$("auto").disabled=keepLive;enableHeartbeat(!keepLive);
      if($("offer"))$("offer").value="";if($("answer"))$("answer").value="";$("status").textContent=status;
      liveState(keepLive?"connecting":"stopped",keepLive?"CONNECTING":"NOT LIVE");
    }
    function close(status="Session closed.",disarmViewer=true){
      liveWanted=false;retries=0;releaseWake();resetTransport(status);
      if(compact&&disarmViewer)try{window.MogwaiCueViewer?.disarm();}catch{}
    }
    function scheduleRetry(){
      if(!liveWanted||active||connecting||retryTimer!==null)return;
      if(!visible()||!online()){
        $("status").textContent="Connection paused. It will retry when the page is visible and online.";
        liveState("connecting","WAITING");return;
      }
      if(!compact&&retries>=retryDelays.length){rememberIntent(false);close(lastFailure+" Automatic retries exhausted. Tap Connect to retry.");return;}
      // A sleeping device can leave a server lease occupied for two minutes.
      // Keep the explicit compact connection intent until Disconnect, without
      // hammering the service or retrying an authentication failure.
      const delay=retryDelays[Math.min(retries,retryDelays.length-1)];
      $("status").textContent=lastFailure+" Retrying in "+delay/1000+" seconds.";
      liveState("connecting","RECONNECTING");
      const ticket=generation;
      retryTimer=schedule(()=>{
        retryTimer=null;
        if(ticket!==generation||!liveWanted||!visible()||!online())return;
        retries=Math.min(retries+1,retryDelays.length);connect(false,true,true);
      },delay);
    }
    function failed(status,transient=transientStatus.has(status)){
      if(!liveWanted||!transient){rememberIntent(false);close(status);return;}
      lastFailure=transientStatus.has(status)?status:"Network connection failed.";
      resetTransport(status,true);
      if(heartbeatMeta)heartbeatMeta.textContent="Previous value shown; no current live reading.";
      scheduleRetry();
    }
    if($("start"))$("start").onclick=async()=>{
      close("Creating local offer…");
      clearResult();
      const pin=$("pin").value.trim();
      if(!/^msie:v0:[a-f0-9]{64}$/.test(pin)){
        $("status").textContent="Enter an independently verified remote fingerprint first.";
        return;
      }
      const ticket=generation;
      $("start").disabled=true;$("stop").disabled=false;if($("auto"))$("auto").disabled=true;enableHeartbeat(false);
      try{
        const keyPair=await MSIE.loadOrCreateKey();
        if(ticket!==generation)return;
        active=peer.create({identity:{keyPair,trustedFingerprint:pin},
          onStatus:status=>{if(ticket===generation){$("status").textContent=status;if(active?.phase==="closed"){$("start").disabled=false;$("connect").disabled=true;$("stop").disabled=true;if($("auto"))$("auto").disabled=false;enableHeartbeat(true);}}},
          onHostname:hostname=>{if(ticket===generation)$("result").textContent=hostname;}});
        const offer=await active.offer();
        if(ticket!==generation)return;
        $("offer").value=offer;$("connect").disabled=false;
        $("status").textContent="Offer ready. Exchange it over your already enrolled SSH connection; keep the SSH session open.";
      }catch{if(ticket===generation)close("Offer unavailable; Web Crypto, storage or WebRTC failed.");}
    };
    async function connect(useCrypto=false,heartbeat=false,isRetry=false){
      if(heartbeat){
        if(!liveWanted)return;
        resetTransport("Checking rigler.org’s public identity…",true);
        if(!isRetry)clearResult();
        else if(heartbeatMeta)heartbeatMeta.textContent="Previous value shown; waiting for a fresh connection.";
        requestWake();
      }else{close("Checking rigler.org’s public identity…");clearResult();liveState("connecting","CONNECTING");}
      const ticket=generation;
      if($("auto"))$("auto").disabled=true;if($("start"))$("start").disabled=true;$("stop").disabled=false;enableHeartbeat(false);
      connecting=true;const controller=new AbortController();aborter=controller;
      const timeout=schedule(()=>controller.abort(),45000);
      try{
        const keyPair=await MSIE.loadOrCreateKey();
        if(ticket!==generation)return;
        const cryptoIdentity=useCrypto?await cryptoLink.forConnection(keyPair):null;
        const serverPublicKey=await signaling.serverIdentity(MSIE,fetcher,controller.signal);
        const capabilities=heartbeat?await heartbeatCapabilities(controller.signal):{};
        const cueEnabled=capabilities.cue===true,diagnosticEnabled=!cueEnabled&&capabilities.diagnostics===true,noticesEnabled=!cueEnabled&&capabilities.notices===true;
        if(compact&&!cueEnabled)throw Error("Cue bridge is unavailable. Try again when rigler.org is ready.");
        if(heartbeat&&cueStatus&&!cueEnabled)cueStatus.textContent="Cue bridge is not available yet.";
        if(ticket!==generation)return;
        $("status").textContent="Creating secure WebRTC offer…";
        active=peer.create({identity:{keyPair,trustedFingerprint:signaling.RIGLER_PIN},cryptoIdentity,heartbeat,heartbeatVisible:visible,diagnostics:diagnosticEnabled,notices:noticesEnabled,cue:cueEnabled,lantern:compact&&cueEnabled&&capabilities.layout===true,layout:compact&&cueEnabled&&capabilities.layout===true,media:compact&&cueEnabled&&capabilities.layout===true&&capabilities.media===true,video:compact&&cueEnabled&&capabilities.layout===true&&capabilities.media===true&&capabilities.video===true,openVideo:compact&&cueEnabled&&capabilities.layout===true&&capabilities.media===true&&capabilities.video===true&&capabilities.openVideo===true,
          onCue:state=>{if(ticket===generation&&liveWanted&&visible()&&!resumeCuePending){cueFreshAt=now();renderCue(state);}},
          onDiagnosticReady:()=>{if(ticket===generation){diagnosticStatus("Authenticated diagnostic channel ready.");flushDiagnostics();}},
          onDiagnosticResult:ack=>{if(ticket===generation){if(ack.stored)diagnosticStored++;diagnosticStatus(ack.stored?"Private diagnostics saved by rigler.org: "+diagnosticStored:"Diagnostic sample rejected or storage unavailable.");}},
          onStatus:status=>{
            if(ticket!==generation)return;
            if(active?.phase==="closed"){failed(status);return;}
            if(!heartbeat||!status.startsWith("Live")&&visible())$("status").textContent=status;
          },
          onHeartbeat:beat=>{
            if(ticket!==generation||!liveWanted||!visible())return;
            // A frozen page may receive queued old frames. ACK them at the
            // transport, but do not label them live until the remote time
            // approaches where our last visible reading would now be.
            if(minFreshTime!==null&&beat.generatedAt<minFreshTime)return;
            resumeCuePending=false;
            // The heartbeat and shared-session stream are separate. A live
            // random number must not mask an absent bridge; valid unpaired
            // frames are healthy and must never cause a reconnect loop.
            if(compact&&cueEnabled){
              const t=now();
              if(firstCueDue===null)firstCueDue=t+10000;
              if(cueFreshAt===null?t>=firstCueDue:t-cueFreshAt>10000){failed("No fresh shared session from rigler.org.");return;}
              if(cueFreshAt!==null&&t-cueFreshAt>6500)renderCue();
            }else if(cueEnabled&&cueFreshAt!==null&&now()-cueFreshAt>6500)renderCue();
            flushDiagnostics();clearFresh();if(noticesEnabled)renderNotice(beat);else clearNotice();if(!compact||cueFreshAt!==null&&now()-cueFreshAt<=6500)retries=0;lastVisibleBeat={generatedAt:beat.generatedAt,receivedAt:now()};
            if(compact&&!confirmedCue)renderCue();
            liveState("live","LIVE");$("status").textContent=compact?"Authenticated connection to rigler.org.":"Live · remote heartbeat received.";$("result").textContent=String(beat.value).padStart(6,"0");
            if(heartbeatMeta)heartbeatMeta.textContent="Remote message #"+beat.sequence+" · generated "+new Date(beat.generatedAt*1000).toISOString();
          },
          onHostname:(hostname,address)=>{
            if(ticket===generation){
              $("result").textContent=hostname;
              close(address?"Verified Litecoin identity over WebRTC: "+address+" · rigler.org hostname authenticated.":"Verified rigler.org identity and hostname over WebRTC.");
            }
          }});
        const offer=await active.offer();
        if(ticket!==generation)return;
        $("status").textContent="Exchanging the signed offer and answer…";
        const answer=await signaling.exchange(MSIE,fetcher,keyPair,serverPublicKey,offer,controller.signal);
        if(ticket!==generation)return;
        $("status").textContent="Connecting and proving both device identities…";
        await active.answer(answer);
      }catch(err){
        if(ticket===generation){
          const reason=err?.name==="AbortError"?"Connection attempt cancelled or timed out. Retry when ready.":err?.message||"Connection failed.";
          failed(reason,transientStatus.has(reason)||err?.name==="TypeError"&&/^(Failed to fetch|NetworkError|Load failed)/i.test(reason));
        }
      }finally{cancel(timeout);if(ticket===generation)connecting=false;}
    }
    if(signaling){
      if($("auto"))$("auto").onclick=()=>connect(false);
      if(heartbeatButton)heartbeatButton.onclick=()=>{
        lastFailure="Connection lost.";close("Starting connection.",false);liveWanted=true;rememberIntent(true);return connect(false,true);
      };
      const linked=document.getElementById("crypto-link-connect");if(linked&&cryptoLink)linked.onclick=()=>connect(true);
    }
    function visibilityChanged(){
      if(!visible())renderCue();
      if(!liveWanted){if(compact&&visible())restore();return;}
      // A short app switch should retain the existing authenticated lease.
      // If Android freezes it, reconnect with the same enrolled key on return.
      // Render no queued cues until a fresh heartbeat confirms the resumed path.
      if(compact){
        if(!visible())resumeCuePending=true;
        else if(!active&&!connecting&&online()){clearRetry();retries=0;connect(false,true,true);return;}
        else if(active){resumeCuePending=true;cueFreshAt=null;firstCueDue=null;renderCue();}
      }
      active?.refreshHeartbeatDeadline?.();
      if(!visible()){
        clearRetry();clearFresh();clearNotice();releaseWake();
        liveState("connecting","BACKGROUND");
        $("status").textContent="Browser may pause WebRTC while the screen is off. It will resume or reconnect when visible.";
        return;
      }
      requestWake();
      if(!active){scheduleRetry();return;}
      if(active.phase==="heartbeat"){
        clearFresh();clearNotice();liveState("connecting","RESUMING");
        $("status").textContent="Checking for a fresh remote reading…";
        if(heartbeatMeta)heartbeatMeta.textContent="Previous value retained; waiting for a fresh reading.";
        // If the screen went off before any reading was displayed, there
        // is no clock reference for distinguishing queued readings. Begin
        // a fresh authenticated session instead of calling a backlog live.
        if(!lastVisibleBeat){failed("No fresh heartbeat after resume.");return;}
        minFreshTime=lastVisibleBeat.generatedAt+Math.max(compact?1:0,Math.floor((now()-lastVisibleBeat.receivedAt)/1000)-2);
        const ticket=generation;
        freshTimer=schedule(()=>{freshTimer=null;if(ticket===generation&&liveWanted&&visible())failed("No fresh heartbeat after resume.");},10000);
      }
    }
    document.addEventListener?.("visibilitychange",()=>{if(!floating())visibilityChanged();});
    document.addEventListener?.("mogwai-float-closed",()=>{if(!visible())visibilityChanged();});
    // Chromium's resume event is distinct from visibility transitions on
    // some devices; only visible pages are allowed to start new sessions.
    document.addEventListener?.("resume",()=>{if(visible()&&liveWanted)visibilityChanged();});
    window.addEventListener("online",()=>{
      if(compact&&!liveWanted){restore();return;}
      if(compact&&visible()&&liveWanted&&!active&&!connecting){clearRetry();retries=0;connect(false,true,true);}
      else if(liveWanted&&!active)scheduleRetry();
    });
    // A desktop can suspend with its document still marked visible. Recover
    // on focus if the last heartbeat is stale, but leave a healthy waiting
    // device alone. pageshow also handles restored browser history.
    function resumeIfNeeded(){
      if(!compact||!visible())return;
      if(!liveWanted){restore();return;}
      if((!active&&!connecting&&online())||(active?.phase==="heartbeat"&&lastVisibleBeat&&now()-lastVisibleBeat.receivedAt>10000))visibilityChanged();
    }
    window.addEventListener("focus",resumeIfNeeded);
    if($("connect"))$("connect").onclick=async()=>{
      if(!active||$("connect").disabled)return;
      const ticket=generation;
      $("connect").disabled=true;
      $("status").textContent="Waiting for the pinned peer proof…";
      try{await active.answer($("answer").value.trim());}
      catch{if(ticket===generation)close("Answer rejected or connection failed.");}
    };
    $("stop").onclick=()=>{rememberIntent(false);close("Stopped by you. No further remote values.");};
    window.addEventListener("pagehide",event=>close("Session closed.",!compact||!event?.persisted));
    function restore(){if(!liveWanted&&rememberedIntent()&&visible()&&online()){liveWanted=true;connect(false,true);}}
    if(compact){
      window.addEventListener("pageshow",resumeIfNeeded);
      renderCue();
      restore();
    }
  }
  if(typeof module==="object"&&module.exports)module.exports={bind};
  else bind({document:root.document,MSIE:root.MogwaiMSIE,peer:root.MogwaiSSHPeer,signaling:root.MogwaiSSHSignaling,cryptoLink:root.MogwaiCryptoLink,fetcher:root.fetch.bind(root),window:root});
})(globalThis);
