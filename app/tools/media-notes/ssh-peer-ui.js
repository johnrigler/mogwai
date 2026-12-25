(function(root){
  "use strict";
  function bind({document,MSIE,peer,window}){
    const $=id=>document.getElementById("headless-"+id);
    let active=null,generation=0;
    function close(status="Session closed."){
      generation++;const old=active;active=null;old?.stop();
      $("start").disabled=false;$("stop").disabled=true;$("connect").disabled=true;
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
      $("start").disabled=true;$("stop").disabled=false;
      try{
        const keyPair=await MSIE.loadOrCreateKey();
        if(ticket!==generation)return;
        active=peer.create({identity:{keyPair,trustedFingerprint:pin},
          onStatus:status=>{if(ticket===generation){$("status").textContent=status;if(active?.phase==="closed"){$("start").disabled=false;$("connect").disabled=true;$("stop").disabled=true;}}},
          onHostname:hostname=>{if(ticket===generation)$("result").textContent=hostname;}});
        const offer=await active.offer();
        if(ticket!==generation)return;
        $("offer").value=offer;$("connect").disabled=false;
        $("status").textContent="Offer ready. Exchange it over your already enrolled SSH connection; keep the SSH session open.";
      }catch{if(ticket===generation)close("Offer unavailable; Web Crypto, storage or WebRTC failed.");}
    };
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
  else bind({document:root.document,MSIE:root.MogwaiMSIE,peer:root.MogwaiSSHPeer,window:root});
})(globalThis);
