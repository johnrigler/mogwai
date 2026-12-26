(function(root){
  "use strict";
  function bind({document,window,msie,signaling,rendezvous,fetcher,schedule=setTimeout,cancel=clearTimeout,retryDelays=[4000,8000,16000]}){
    const $=id=>document.getElementById("direct-"+id);
    if(!$("join")||!rendezvous||!signaling)return;
    if(typeof rendezvous.createPeerJS!=="function"){ $("status").textContent="PeerJS transport unavailable. Refresh Mogwai."; $("join").disabled=true;return; }
    const validId=id=>typeof id==="string"&&(id.length===32||id.length===36)&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(id);
    let active=null,generation=0,hiddenAt=null,lastShownAt=null,route="unknown",expectedInvitation="";
    let wanted=false,attempt=0,retryTimer=null,pendingRetry=null,qrPinned=false;
    const visible=()=>document.visibilityState!=="hidden";
    const staleAfter=12000;
    function state(label,kind){
      $("box").dataset.state=kind;
      $("badge").textContent=label;
    }
    function renderRoute(){
      if(route==="relay"){
        $("status").textContent="Authenticated device WebRTC through a PeerJS TURN relay.";
        state("LIVE · RELAYED","live");
      }else if(route==="direct"){
        $("status").textContent="Direct device-to-device WebRTC · peer identity verified.";
        state("LIVE · DIRECT","live");
      }else{
        $("status").textContent="Verified device WebRTC · determining selected network route.";
        state("LIVE · WEBRTC","live");
      }
    }
    function showInvitation(id){
      if(!validId(id)||!window.location||!$("invite-panel"))return;
      const url=new URL(window.location.href);url.hash="direct-peer="+id;
      $("invite-panel").hidden=false;
      const code=$("invite-code");if(code)code.textContent=id;
      const link=$("invite-link");if(link){link.href=url.href;link.textContent="This device’s invitation (open on the other device)";}
      try{
        const canvas=$("invite-qr");canvas.replaceChildren();
        new root.QRCode(canvas,{text:url.href,width:180,height:180,correctLevel:root.QRCode.CorrectLevel.M});
      }catch{}
    }
    function scanned(id){
      if(!validId(id))return false;
      if(active?.expect){
        const ok=active.expect(id);
        if(ok){qrPinned=true;$("status").textContent="QR captured; checking signed introduction.";}
        return ok;
      }
      if(active)return false;
      expectedInvitation=id;$("join").onclick();return true;
    }
    const transient=new Set(["PeerJS ICE network failed.","PeerJS network connection failed.","PeerJS data channel failed.",
      "Other device disconnected.","PeerJS signaling or connection failed.","PeerJS signaling timed out.","PeerJS signaling closed.",
      "PeerJS device connection failed.","Rigler.org rendezvous unavailable."]);
    function clearRetry(){if(retryTimer!==null)cancel(retryTimer);retryTimer=null;pendingRetry=null;}
    function resetAttempt(message,notifyServer=true){
      generation++;const old=active;active=null;hiddenAt=null;lastShownAt=null;route="unknown";old?.stop(message,notifyServer);
      if($("invite-panel"))$("invite-panel").hidden=true;
    }
    function finish(message,notifyServer=true){
      wanted=false;clearRetry();resetAttempt(message,notifyServer);
      $("status").textContent=message;state("NOT LIVE","stopped");
      $("join").disabled=false;$("join").textContent="Join other device";$("stop").disabled=true;
    }
    function armRetry(){
      if(!wanted||!pendingRetry||retryTimer!==null)return;
      if(!visible()){$("status").textContent="Paused · retry when this screen is visible.";return;}
      const token=generation,delay=pendingRetry.delay;
      $("status").textContent="Connection did not open. Retrying "+attempt+"/"+retryDelays.length+" in "+Math.ceil(delay/1000)+" seconds…";
      retryTimer=schedule(()=>{
        retryTimer=null;
        if(token!==generation||!wanted||!pendingRetry)return;
        if(!visible()){armRetry();return;}
        pendingRetry=null;startAttempt("");
      },delay);
    }
    function startAttempt(invitation){
      resetAttempt("Joining device rendezvous…",false);
      const ticket=generation;
      let opened=false,paired=false;
      $("result").textContent="—";$("peer").textContent="";
      $("meta").textContent=attempt?"Automatic retry "+attempt+"/"+retryDelays.length+" · waiting for the other device.":"Waiting for the other device.";
      $("join").disabled=false;$("join").textContent="Restart Join";$("stop").disabled=false;state("CONNECTING","connecting");
      active=rendezvous.createPeerJS({msie,signaling,fetcher,expectedRemoteId:invitation,
        onInvitation:id=>{if(ticket===generation)showInvitation(id);},
        onDiagnostic:detail=>{if(window.dispatchEvent&&typeof root.CustomEvent==="function")window.dispatchEvent(new root.CustomEvent("mogwai-direct-diagnostic",{detail}));},
        onStatus:(message,phase)=>{
          if(ticket!==generation)return;
          $("status").textContent=message;
          if(phase==="proof"||phase==="connected")opened=true;
          if(phase!=="closed")return;
          const retryable=transient.has(message)||(paired&&message==="Device rendezvous expired. Join again on both devices.");
          // Retry only before the transport opens, with explicit local Join
          // still active. Never retry a proof/pin/QR failure or after a live
          // peer disconnect (which may have been an intentional Stop).
          if(wanted&&!opened&&!qrPinned&&retryable&&attempt<retryDelays.length){
            resetAttempt(message,false);attempt++;
            pendingRetry={delay:retryDelays[attempt-1]};
            state("RETRYING","connecting");$("meta").textContent="Automatic retry "+attempt+"/"+retryDelays.length;
            armRetry();
          }else finish(wanted&&!opened&&retryable&&attempt>=retryDelays.length?
            "Unable to open the device connection after "+retryDelays.length+" retries. Tap Join to try again.":message,false);
        },
        onPeer:pin=>{paired=true;if(ticket===generation)$("peer").textContent="Enrolled peer · "+pin;},
        onTransport:value=>{if(ticket===generation){route=value;if(lastShownAt!==null&&visible())renderRoute();}},
        onHeartbeat:beat=>{
          if(ticket!==generation)return;
          if(!visible())return;
          opened=true;const now=Date.now();
          if((hiddenAt!==null&&now-hiddenAt>=staleAfter)||(lastShownAt!==null&&now-lastShownAt>=staleAfter)){
            finish("Direct heartbeat became stale while the device slept. Join on both devices again.");return;
          }
          hiddenAt=null;lastShownAt=now;
          $("result").textContent=String(beat.value).padStart(6,"0");
          $("meta").textContent="Peer message #"+beat.sequence+" · generated "+new Date(beat.generatedAt*1000).toISOString();
          renderRoute();
        }});
      active.start();
    }
    $("join").onclick=()=>{
      clearRetry();wanted=true;attempt=0;const invitation=expectedInvitation;expectedInvitation="";qrPinned=!!invitation;
      startAttempt(invitation);
    };
    $("stop").onclick=()=>{expectedInvitation="";finish("Stopped by you.");};
    window.MogwaiDirectPairFromQR=scanned;
    const readInvite=()=>{
      if(!window.location)return;
      const params=new URLSearchParams(window.location.hash.slice(1));
      const ids=params.getAll("direct-peer");if(ids.length===1&&!params.has("connect"))scanned(ids[0]);
    };
    window.addEventListener("hashchange",readInvite);
    readInvite();
    document.addEventListener("visibilitychange",()=>{
      if(pendingRetry){
        if(!visible()){if(retryTimer!==null)cancel(retryTimer);retryTimer=null;$("status").textContent="Paused · retry when this screen is visible.";}
        else armRetry();
        return;
      }
      if(!active)return;
      if(!visible()){
        hiddenAt=Date.now();state("WAITING · BACKGROUND","connecting");
        $("status").textContent="Backgrounded. A fresh direct heartbeat is needed when this device returns.";
      }else{
        const now=Date.now();
        if((hiddenAt!==null&&now-hiddenAt>=staleAfter)||(lastShownAt!==null&&now-lastShownAt>=staleAfter)){
          finish("Direct heartbeat became stale while the device slept. Join on both devices again.");return;
        }
        state("WAITING · FRESH VALUE","connecting");
        $("status").textContent="Waiting for a fresh direct heartbeat.";
      }
    });
    window.addEventListener("pagehide",()=>finish("Direct connection closed.",false));
  }
  if(typeof module!=="undefined"&&module.exports)module.exports={bind};
  else bind({document:root.document,window:root,msie:root.MogwaiMSIE,signaling:root.MogwaiSSHSignaling,rendezvous:root.MogwaiRendezvous,fetcher:root.fetch.bind(root)});
})(globalThis);
