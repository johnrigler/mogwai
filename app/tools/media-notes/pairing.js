(function(){
  "use strict";
  const P=window.MogwaiPeer,C=window.MogwaiPairingCore,media=window.MogwaiMediaNotes,$=id=>document.getElementById(id);
  const buttons=[...document.querySelectorAll("[data-remote-reaction]")],pending=new Map();
  let role="host",link=null,accepted=false,host=null,requestReply=null,remote=null,remoteAt=0,range=null,attempt=0,peerScript=null,handshakeAt=0;
  const status=(id,text)=>{$(id).textContent=text;};
  let trace=null,lastTrace=null,loggedTypes=new Set(),debugEnabled=true;
  try{debugEnabled=sessionStorage.getItem("mogwai.webrtc.debug")!=="off";}catch{}
  $("pair-debug-enabled").checked=debugEnabled;
  $("pair-debug-enabled").onchange=()=>{
    debugEnabled=$("pair-debug-enabled").checked;
    try{sessionStorage.setItem("mogwai.webrtc.debug",debugEnabled?"on":"off");}catch{}
    if(!debugEnabled){lastTrace?.disable();status("pair-debug-status","Diagnostics off.");}
    else status("pair-debug-status","Diagnostics enabled for the next pairing attempt.");
  };
  function record(event,detail){trace?.record(event,detail);}
  function recordMessage(direction,type){
    const key=direction+":"+type;
    if(type==="state"&&loggedTypes.has(key)&&direction!=="app-send-failed")return;
    loggedTypes.add(key);record(direction,type);
  }
  function beginTrace(session){
    if(!debugEnabled)return;
    const base=window.MogwaiTargets.active().fileproxy;
    const instance=window.MogwaiPairDebug.create({session,role,enabled:true,base,fetchOptions:base?window.MogwaiTargets.fetchOptions(new URL(base)):{},
      status:(message,id)=>{if(lastTrace===instance){status("pair-debug-status",message);status("pair-debug-id",id?"Trace: "+id:"");}}
    });
    trace=lastTrace=instance;loggedTypes=new Set();$("pair-debug-download").disabled=false;
    record("start",role);
  }
  $("pair-debug-download").onclick=async()=>{
    if(!lastTrace)return;await lastTrace.ready;
    const url=URL.createObjectURL(new Blob([JSON.stringify(lastTrace.doc(),null,2)+"\n"],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="mogwai-webrtc-debug-"+lastTrace.doc().role+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  function log(who,text){
    const p=document.createElement("p");p.textContent=who+": "+text;$("pair-log").append(p);
    while($("pair-log").children.length>100)$("pair-log").firstChild.remove();
    $("pair-log").scrollTop=$("pair-log").scrollHeight;
  }
  function renderRemote(){
    const valid=accepted&&remote?.videoId&&Date.now()-remoteAt<4000;
    $("remote-clock").textContent=valid?C.stamp(remote.seconds):"--:--";
    status("remote-video",valid?"YouTube · "+remote.videoId+" · "+({1:"Playing",2:"Paused",3:"Buffering",0:"Ended",5:"Ready","-1":"Ready"}[remote.playerState]||""):"Waiting for Chromebook playback position");
    buttons.forEach(b=>b.disabled=!valid);$("remote-range").disabled=!valid||[...pending.values()].some(x=>x.type==="range");
    $("remote-clear").hidden=range===null;
    $("remote-range").textContent=range===null?"Mark start of passage":"Start: "+C.stamp(range);
    $("pair-message").disabled=$("pair-send").disabled=!accepted;
    if(accepted&&$("pair-chat").closest("details")&&!$("pair-chat").closest("details").dataset.paired){
      $("pair-chat").closest("details").open=true;$("pair-chat").closest("details").dataset.paired="true";
    }
  }
  function clearPending(){
    if(pending.size)status("remote-receipt",pending.size+" request(s) not acknowledged. Check the Chromebook draft.");
    pending.clear();range=null;remote=null;remoteAt=0;
  }
  function stop(){
    attempt++;trace?.finish();trace=null;link?.stop();link=null;accepted=false;host=null;requestReply=null;handshakeAt=0;clearPending();
    $("invite-panel").hidden=$("pair-request").hidden=$("pair-stop").hidden=true;
    $("pair-start").disabled=false;const dialogue=$("pair-chat").closest("details");if(dialogue)delete dialogue.dataset.paired;renderRemote();
  }
  function setRole(next){
    stop();role=next;document.body.dataset.mediaRole=next;
    if(role==="join")media.pause();
    $("media-controller").hidden=role!=="join";$("media-host").hidden=$("media-weekly").hidden=role!=="host";
    $("join-form").hidden=role!=="join";$("pair-mode").textContent=role==="host"?"Join device":"Host video";
    status("pair-status","Not paired");
  }
  function send(type,fields={}){try{if(!link)throw Error("Not paired.");link.send(C.encode(type,fields));recordMessage("app-send",type);}catch(e){recordMessage("app-send-failed",type);throw e;}}
  function pushState(){if(role==="host"&&accepted)try{send("state",media.snapshot());}catch{}}
  function onMessage(raw){
    const m=C.decode(raw);if(!m){record("app-invalid");return;}recordMessage("app-receive",m.type);
    if(role==="join"&&m.type==="hello"){
      // A repeated hello is safe, and each one is acknowledged until the host
      // verifies application messages can travel in both directions.
      try{send("hello-ack");accepted=true;handshakeAt=0;record("app-ready");status("pair-status","Paired with Chromebook");renderRemote();}
      catch{status("pair-status","Channel opened but handshake reply failed.");}
      return;
    }
    if(role==="host"&&m.type==="hello-ack"&&host){
      if(!accepted){accepted=true;handshakeAt=0;record("app-ready");status("pair-status","Phone paired");renderRemote();pushState();}
      return;
    }
    if(!accepted)return;
    if(m.type==="chat"){log("Other device",m.text);return;}
    if(role==="host"){
      const response=host.reply(m);
      if(response){const {type,...fields}=response;try{send(type,fields);}catch{}}
      return;
    }
    if(m.type==="state"){
      if(remote?.videoId!==m.videoId)range=null;
      remote=m;remoteAt=Date.now();renderRemote();return;
    }
    const p=pending.get(m.id);if(!p)return;
    if(m.type==="ack"&&p.type==="react"&&p.videoId===m.videoId&&p.reaction===m.reaction){
      pending.delete(m.id);range=null;
      status("remote-receipt",m.reaction+" · "+(m.start===null?C.stamp(m.seconds):C.stamp(m.start)+"–"+C.stamp(m.seconds))+
        (m.saved?" · saved to Chromebook draft":" · session only on Chromebook; download draft"));
    }else if(m.type==="range-ack"&&p.type==="range"&&p.videoId===m.videoId){
      pending.delete(m.id);range=remote?.videoId===m.videoId?m.seconds:null;status("remote-receipt","Start marked · "+C.stamp(m.seconds));
    }else if(m.type==="reject"){pending.delete(m.id);status("remote-receipt","Not saved: "+m.reason);}
    renderRemote();
  }
  function loadPeer(){
    if(window.Peer)return Promise.resolve();
    if(!peerScript)peerScript=new Promise((resolve,reject)=>{
      const s=document.createElement("script"),timer=setTimeout(()=>{s.remove();reject(Error("PeerJS load timed out."));},15000);
      s.src="https://unpkg.com/peerjs@1.5.0/dist/peerjs.min.js";s.crossOrigin="anonymous";
      s.onload=()=>{clearTimeout(timer);window.Peer?resolve():reject(Error("PeerJS unavailable."));};
      s.onerror=()=>{clearTimeout(timer);reject(Error("PeerJS could not load."));};document.head.append(s);
    }).catch(e=>{peerScript=null;throw e;});
    return peerScript;
  }
  async function pair(target=""){
    stop();const ticket=++attempt,expectedRole=role,own=P.random();
    try{beginTrace(target||own);}catch{status("pair-debug-status","Diagnostics unavailable.");}
    record("signal-loading");
    status("pair-status","Starting WebRTC signaling…");$("pair-start").disabled=true;$("pair-stop").hidden=false;
    try{
      await loadPeer();if(ticket!==attempt||role!==expectedRole)return;record("signal-ready");
      link=P.create({sessionId:own,onTrace:record,peerFactory:id=>new Peer(id,{debug:1}),
        onReady:id=>{
          if(role==="host"){
            const url=P.invite(location.href,id);$("invite-link").href=url;$("invite-link").textContent=url;$("invite-panel").hidden=false;
            $("pair-qr").replaceChildren();try{new QRCode($("pair-qr"),{text:url,width:220,height:220,correctLevel:QRCode.CorrectLevel.M});}catch{}
            status("pair-status","Scan this code with Mogwai, then accept the phone here.");
          }else status("pair-status","Connecting to Chromebook…");
        },
        onRequest:(id,reply)=>{
          requestReply=reply;$("pair-request").hidden=false;status("pair-request-name","Incoming device · "+id.slice(0,8));status("pair-status","Accept only your own device.");
        },
        onOpen:()=>{
          record("app-open");requestReply=null;$("pair-request").hidden=true;
          if(role==="host"){
            host=C.host(media);$("invite-panel").hidden=true;
            handshakeAt=Date.now();status("pair-status","Data channel open. Confirming phone response…");
            try{send("hello");}catch{status("pair-status","Could not send initial state; retrying…");}
          }else{handshakeAt=Date.now();status("pair-status","Data channel open. Waiting for Chromebook to accept…");}
          renderRemote();
        },
        onMessage,onStatus:message=>{if(!accepted)status("pair-status",message);},onClose:message=>{stop();status("pair-status",message);}
      });link.start(target);
    }catch(error){if(ticket===attempt){record("signal-error");stop();status("pair-status",error.message);}}
  }
  $("pair-mode").onclick=()=>setRole(role==="host"?"join":"host");
  $("pair-start").onclick=()=>pair();
  $("pair-stop").onclick=()=>{record("disconnect");stop();status("pair-status","Disconnected");};
  $("pair-accept").onclick=()=>{const reply=requestReply;requestReply=null;$("pair-request").hidden=true;reply?.(true);};
  $("pair-reject").onclick=()=>{const reply=requestReply;requestReply=null;$("pair-request").hidden=true;reply?.(false);};
  $("copy-pair").onclick=async()=>{try{await navigator.clipboard.writeText($("invite-link").href);status("pair-status","Pairing link copied.");}catch{status("pair-status","Copy the pairing URL above.");}};
  $("join-form").onsubmit=e=>{e.preventDefault();try{pair(P.fromInput($("join-input").value,location.href));}catch(error){status("pair-status",error.message);}};
  $("pair-chat").onsubmit=e=>{e.preventDefault();const text=$("pair-message").value.trim();if(!accepted||!text)return;try{send("chat",{text});log("Me",text);$("pair-message").value="";}catch(error){status("pair-status",error.message);}};
  function request(type,reaction){
    if(!accepted||!remote?.videoId||Date.now()-remoteAt>=4000){status("remote-receipt","No recent Chromebook playback position.");return;}
    if(pending.size>=30){status("remote-receipt","Too many pending requests; check the connection.");return;}
    if(type==="range"&&[...pending.values()].some(x=>x.type==="range"))return;
    const id=P.random(),fields={id,videoId:remote.videoId};if(type==="react")fields.reaction=reaction;
    pending.set(id,{type,...fields});
    try{send(type,fields);status("remote-receipt",pending.size+" request(s) waiting for Chromebook receipt.");}
    catch(error){pending.delete(id);status("remote-receipt","Not saved: "+error.message);}
    renderRemote();
  }
  buttons.forEach(b=>b.onclick=()=>request("react",b.dataset.remoteReaction));
  $("remote-range").onclick=()=>request("range");
  $("remote-clear").onclick=()=>{if(accepted)try{send("clear-range");range=null;renderRemote();}catch(error){status("remote-receipt",error.message);}};
  setInterval(()=>{
    if(handshakeAt&&!accepted&&Date.now()-handshakeAt>25000){
      record("app-handshake-timeout");stop();status("pair-status","Data channel opened but the other device did not confirm. Refresh both Media Notes pages and pair again.");return;
    }
    if(role==="host"){
      if(accepted)pushState();
      else if(host&&handshakeAt)try{send("hello");}catch{}
    }else renderRemote();
  },1000);
  window.addEventListener("pagehide",stop);
  function autoJoin(id){
    setRole("join");$("join-input").value=id;pair(id);
  }
  window.MogwaiMediaPairFromQR=autoJoin;
  function readInvite(){
    try{const id=P.fromLocation(location.href);if(id)autoJoin(id);else setRole("host");}
    catch(error){status("pair-status",error.message);}
  }
  window.addEventListener("hashchange",readInvite);readInvite();
})();
