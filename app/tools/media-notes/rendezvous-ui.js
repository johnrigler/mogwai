(function(root){
  "use strict";
  function bind({document,window,msie,signaling,rendezvous,fetcher}){
    const $=id=>document.getElementById("direct-"+id);
    if(!$("join")||!rendezvous||!signaling)return;
    let active=null,generation=0,hiddenAt=null,lastShownAt=null,route="unknown";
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
    function finish(message,notifyServer=true){
      generation++;const old=active;active=null;hiddenAt=null;lastShownAt=null;route="unknown";old?.stop(message,notifyServer);
      $("status").textContent=message;state("NOT LIVE","stopped");
      $("join").disabled=false;$("stop").disabled=true;
    }
    $("join").onclick=()=>{
      finish("Joining device rendezvous…",false);
      const ticket=generation;
      $("result").textContent="—";$("peer").textContent="";$("meta").textContent="Waiting for the other device.";
      $("join").disabled=true;$("stop").disabled=false;state("CONNECTING","connecting");
      active=rendezvous.create({msie,signaling,fetcher,
        onDiagnostic:detail=>{if(window.dispatchEvent&&typeof root.CustomEvent==="function")window.dispatchEvent(new root.CustomEvent("mogwai-direct-diagnostic",{detail}));},
        onStatus:(message,phase)=>{
          if(ticket!==generation)return;
          $("status").textContent=message;
          if(phase==="closed"){active=null;generation++;$("join").disabled=false;$("stop").disabled=true;state("NOT LIVE","stopped");}
        },
        onPeer:pin=>{if(ticket===generation)$("peer").textContent="Enrolled peer · "+pin;},
        onTransport:value=>{if(ticket===generation){route=value;if(lastShownAt!==null&&visible())renderRoute();}},
        onHeartbeat:beat=>{
          if(ticket!==generation)return;
          if(!visible())return;
          const now=Date.now();
          if((hiddenAt!==null&&now-hiddenAt>=staleAfter)||(lastShownAt!==null&&now-lastShownAt>=staleAfter)){
            finish("Direct heartbeat became stale while the device slept. Join on both devices again.");return;
          }
          hiddenAt=null;lastShownAt=now;
          $("result").textContent=String(beat.value).padStart(6,"0");
          $("meta").textContent="Peer message #"+beat.sequence+" · generated "+new Date(beat.generatedAt*1000).toISOString();
          renderRoute();
        }});
      active.start();
    };
    $("stop").onclick=()=>finish("Stopped by you.");
    document.addEventListener("visibilitychange",()=>{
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
