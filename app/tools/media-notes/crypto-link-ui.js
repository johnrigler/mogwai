(function(root){
  "use strict";
  const BASE="https://johnrigler.github.io/chisel/";
  const SIGNER=["js/chisel.js","js/chisel.sign.js","vendor/noble-secp256k1-3.2.0.browser.js","js/chisel.secp256k1.js","js/chisel.secp256k1.noble.js","js/chisel.sign.backend.js","js/chisel.identity.js","js/chisel.mogwai-link.js?rev=20261225-dialogue-link-v2"];
  let loading;
  async function load(){
    if(root.location.origin!==new URL(BASE).origin)throw Error("Open the official same-origin Mogwai app.");
    if(root.CHISEL_MOGWAI_LINK)return root.CHISEL_MOGWAI_LINK;
    if(!loading)loading=(async()=>{
      for(const name of SIGNER){await new Promise((resolve,reject)=>{const script=root.document.createElement("script");script.src=BASE+name;script.onload=resolve;script.onerror=()=>reject(Error("Chisel verifier unavailable"));root.document.head.appendChild(script);});}
      if(!root.CHISEL_MOGWAI_LINK)throw Error("Chisel link module unavailable");return root.CHISEL_MOGWAI_LINK;
    })().catch(e=>{loading=null;throw e;});return loading;
  }
  function bind({document,MSIE,sessionStorage,localStorage,location,loadLink=load}){
    const $=id=>document.getElementById("crypto-link-"+id);let link=null,generation=0;
    function display(text){$("status").textContent=text;$("forget").hidden=!link;$("export").hidden=!link;$("connect").disabled=!link;}
    async function refresh(){const ticket=++generation;link=null;display("Checking device link…");try{
      const L=await loadLink(),key=await MSIE.loadOrCreateKey(),pub=await MSIE.publicHex(key);
      const result=await L.take(sessionStorage,localStorage,pub), saved=result||L.read(localStorage,L.SAVED);
      if(ticket!==generation)return;
      if(saved&&await L.verify(saved,pub)){if(ticket!==generation)return;link=saved;display("Linked Litecoin address: "+saved.payload.address+" · expires "+new Date(saved.payload.expiresAt*1000).toLocaleString()+". Connect with Litecoin to have rigler.org verify it over WebRTC.");}
      else display("No verified Litecoin link on this device.");
    }catch(e){if(ticket===generation)display(e.message||"Identity link unavailable");}}
    $("start").onclick=async()=>{try{const L=await loadLink(),key=await MSIE.loadOrCreateKey();L.begin(sessionStorage,await MSIE.publicHex(key));location.assign(L.SIGN);}catch(e){display(e.message||"Could not start link");}};
    $("forget").onclick=async()=>{generation++;link=null;try{const L=await loadLink();localStorage.removeItem(L.SAVED);sessionStorage.removeItem(L.PENDING);sessionStorage.removeItem(L.RESULT);display("Link removed from this device.");}catch(e){display("Could not remove the saved link.");}};
    $("export").onclick=()=>{if(!link)return;const url=URL.createObjectURL(new Blob([JSON.stringify(link,null,2)+"\n"],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="mogwai-litecoin-link.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
    async function peerRefresh(){const p=document.getElementById("dialogue-ltc-status");if(!p)return;try{
      const L=await loadLink(),key=await MSIE.loadOrCreateKey(),pub=await MSIE.publicHex(key),keys=L.scopeKeys(L.DIALOGUE);
      const proof=await L.take(sessionStorage,localStorage,pub,L.epoch(),L.DIALOGUE)||L.read(localStorage,keys.saved);
      const valid=await L.verify(proof,pub,L.epoch(),L.DIALOGUE);p.textContent=valid?"Peer-dialogue Litecoin link ready: "+proof.payload.address+". Share it only with the connected peer.":"No peer-dialogue Litecoin link. Rigler.org link remains separate.";
      document.getElementById("dialogue-ltc-forget").hidden=!valid;
    }catch(e){p.textContent=e.message||"Litecoin link unavailable";}}
    const peerButton=document.getElementById("dialogue-ltc-link");if(peerButton)peerButton.onclick=async()=>{try{const L=await loadLink(),key=await MSIE.loadOrCreateKey();L.begin(sessionStorage,await MSIE.publicHex(key),L.epoch(),L.DIALOGUE);location.assign(L.scopeKeys(L.DIALOGUE).signURL);}catch(e){document.getElementById("dialogue-ltc-status").textContent=e.message;}};
    const peerForget=document.getElementById("dialogue-ltc-forget");if(peerForget)peerForget.onclick=async()=>{const L=await loadLink(),keys=L.scopeKeys(L.DIALOGUE);localStorage.removeItem(keys.saved);sessionStorage.removeItem(keys.pending);sessionStorage.removeItem(keys.result);await peerRefresh();};
    return {refresh,peerRefresh,async peerProof(){const L=await loadLink(),pub=await MSIE.publicHex(await MSIE.loadOrCreateKey()),proof=L.read(localStorage,L.scopeKeys(L.DIALOGUE).saved);if(!await L.verify(proof,pub,L.epoch(),L.DIALOGUE))throw Error("Link your Litecoin identity for peer dialogue first.");return proof;},async verifyPeerProof(proof,pub){const L=await loadLink();return L.verify(proof,pub,L.epoch(),L.DIALOGUE);},async forConnection(keyPair){const L=await loadLink(),pub=await MSIE.publicHex(keyPair);const current=L.read(localStorage,L.SAVED);if(!await L.verify(current,pub))throw Error("Link expired or device changed. Link your Litecoin identity again.");return current;}};
  }
  if(typeof module==="object"&&module.exports)module.exports={bind};else{root.MogwaiCryptoLink=bind({document:root.document,MSIE:root.MogwaiMSIE,sessionStorage:root.sessionStorage,localStorage:root.localStorage,location:root.location});try{if(root.localStorage.getItem("mogwai.cryptoLink.v1")||root.sessionStorage.getItem("mogwai.cryptoLink.result.v1"))root.MogwaiCryptoLink.refresh();if(root.localStorage.getItem("mogwai.dialogueLink.v1")||root.sessionStorage.getItem("mogwai.dialogueLink.result.v1"))root.MogwaiCryptoLink.peerRefresh();}catch{}}
})(globalThis);
