(function(root){
  "use strict";
  function bind({document,MSIE,peer,window,signaling,fetcher,cryptoLink}){
    const $=id=>document.getElementById("headless-"+id);
    let active=null,generation=0,aborter=null;
    const heartbeatButton=$("heartbeat"), heartbeatMeta=$("heartbeat-meta"), liveBox=$("live-box"), liveBadge=$("live-badge");
    function liveState(state,label){if(liveBox)liveBox.dataset.state=state;if(liveBadge)liveBadge.textContent=label;}
    function enableHeartbeat(enabled){if(heartbeatButton)heartbeatButton.disabled=!enabled;}
    function clearResult(){ $("result").textContent="—"; if(heartbeatMeta)heartbeatMeta.textContent="Waiting for the first remote value."; }
    function close(status="Session closed."){
      generation++;const old=active;active=null;old?.stop();aborter?.abort();aborter=null;
      $("start").disabled=false;$("stop").disabled=true;$("connect").disabled=true;if($("auto"))$("auto").disabled=false;enableHeartbeat(true);
      $("offer").value="";$("answer").value="";$("status").textContent=status;liveState("stopped","NOT LIVE");
    }
    $("start").onclick=async()=>{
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
    if($("auto")&&signaling){
      const connect=async(useCrypto=false,heartbeat=false)=>{
        close("Checking rigler.org’s public identity…");
        clearResult();liveState("connecting","CONNECTING");
        const ticket=generation;
        $("auto").disabled=true;$("start").disabled=true;$("stop").disabled=false;enableHeartbeat(false);
        const controller=new AbortController();aborter=controller;
        const timeout=setTimeout(()=>controller.abort(),45000);
        try{
          const keyPair=await MSIE.loadOrCreateKey();
          if(ticket!==generation)return;
          const cryptoIdentity=useCrypto?await cryptoLink.forConnection(keyPair):null;
          const serverPublicKey=await signaling.serverIdentity(MSIE,fetcher,controller.signal);
          if(ticket!==generation)return;
          $("status").textContent="Creating secure WebRTC offer…";
          active=peer.create({identity:{keyPair,trustedFingerprint:signaling.RIGLER_PIN},cryptoIdentity,heartbeat,
            onStatus:status=>{
              if(ticket===generation){
                $("status").textContent=status;
                if(active?.phase==="closed")close(status);
              }
            },
            onHeartbeat:beat=>{
              if(ticket!==generation)return;
              liveState("live","LIVE");$("result").textContent=String(beat.value).padStart(6,"0");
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
          if(ticket===generation)close(err?.name==="AbortError"?"Connection attempt cancelled or timed out. Retry when ready.":err?.message||"Connection failed.");
        }finally{clearTimeout(timeout);}
      };
      $("auto").onclick=()=>connect(false);
      if(heartbeatButton)heartbeatButton.onclick=()=>connect(false,true);
      const linked=document.getElementById("crypto-link-connect");if(linked&&cryptoLink)linked.onclick=()=>connect(true);
    }
    $("connect").onclick=async()=>{
      if(!active||$("connect").disabled)return;
      const ticket=generation;
      $("connect").disabled=true;
      $("status").textContent="Waiting for the pinned peer proof…";
      try{await active.answer($("answer").value.trim());}
      catch{if(ticket===generation)close("Answer rejected or connection failed.");}
    };
    $("stop").onclick=()=>close("Stopped by you. No further remote values.");
    window.addEventListener("pagehide",()=>close());
  }
  if(typeof module==="object"&&module.exports)module.exports={bind};
  else bind({document:root.document,MSIE:root.MogwaiMSIE,peer:root.MogwaiSSHPeer,signaling:root.MogwaiSSHSignaling,cryptoLink:root.MogwaiCryptoLink,fetcher:root.fetch.bind(root),window:root});
})(globalThis);
