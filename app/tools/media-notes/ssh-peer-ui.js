(function(root){
  "use strict";
  function bind({document,MSIE,peer,window,signaling,fetcher,cryptoLink}){
    const $=id=>document.getElementById("headless-"+id);
    let active=null,generation=0,aborter=null;
    function close(status="Session closed."){
      generation++;const old=active;active=null;old?.stop();aborter?.abort();aborter=null;
      $("start").disabled=false;$("stop").disabled=true;$("connect").disabled=true;if($("auto"))$("auto").disabled=false;
      $("offer").value="";$("answer").value="";$("status").textContent=status;
    }
    $("start").onclick=async()=>{
      close("Creating local offer…");
      $("result").textContent="";
      const pin=$("pin").value.trim();
      if(!/^msie:v0:[a-f0-9]{64}$/.test(pin)){
        $("status").textContent="Enter an independently verified remote fingerprint first.";
        return;
      }
      const ticket=generation;
      $("start").disabled=true;$("stop").disabled=false;if($("auto"))$("auto").disabled=true;
      try{
        const keyPair=await MSIE.loadOrCreateKey();
        if(ticket!==generation)return;
        active=peer.create({identity:{keyPair,trustedFingerprint:pin},
          onStatus:status=>{if(ticket===generation){$("status").textContent=status;if(active?.phase==="closed"){$("start").disabled=false;$("connect").disabled=true;$("stop").disabled=true;if($("auto"))$("auto").disabled=false;}}},
          onHostname:hostname=>{if(ticket===generation)$("result").textContent=hostname;}});
        const offer=await active.offer();
        if(ticket!==generation)return;
        $("offer").value=offer;$("connect").disabled=false;
        $("status").textContent="Offer ready. Exchange it over your already enrolled SSH connection; keep the SSH session open.";
      }catch{if(ticket===generation)close("Offer unavailable; Web Crypto, storage or WebRTC failed.");}
    };
    if($("auto")&&signaling){
      const connect=async(useCrypto=false)=>{
        close("Checking rigler.org’s public identity…");
        $("result").textContent="";
        const ticket=generation;
        $("auto").disabled=true;$("start").disabled=true;$("stop").disabled=false;
        const controller=new AbortController();aborter=controller;
        const timeout=setTimeout(()=>controller.abort(),45000);
        try{
          const keyPair=await MSIE.loadOrCreateKey();
          if(ticket!==generation)return;
          const cryptoIdentity=useCrypto?await cryptoLink.forConnection(keyPair):null;
          const serverPublicKey=await signaling.serverIdentity(MSIE,fetcher,controller.signal);
          if(ticket!==generation)return;
          $("status").textContent="Creating secure WebRTC offer…";
          active=peer.create({identity:{keyPair,trustedFingerprint:signaling.RIGLER_PIN},cryptoIdentity,
            onStatus:status=>{
              if(ticket===generation){
                $("status").textContent=status;
                if(active?.phase==="closed")close(status);
              }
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
    $("stop").onclick=()=>close();
    window.addEventListener("pagehide",()=>close());
  }
  if(typeof module==="object"&&module.exports)module.exports={bind};
  else bind({document:root.document,MSIE:root.MogwaiMSIE,peer:root.MogwaiSSHPeer,signaling:root.MogwaiSSHSignaling,cryptoLink:root.MogwaiCryptoLink,fetcher:root.fetch.bind(root),window:root});
})(globalThis);
