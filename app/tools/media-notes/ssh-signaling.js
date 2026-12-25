(function(root){
  "use strict";
  const OFFER="mogwai.webrtc.hostname.offer.v1",ANSWER="mogwai.webrtc.hostname.answer.v1";
  function exact(o,keys){return o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===keys.slice().sort().join(",");}
  async function createOffer(msie,keyPair,pin,serverPublicKey,offer,now=Math.floor(Date.now()/1000)){
    if(!/^msie:v0:[a-f0-9]{64}$/.test(pin)||await msie.fingerprint(serverPublicKey)!==pin)
      throw Error("Signaling server identity does not match your trusted pin.");
    if(typeof offer!=="string"||!Number.isSafeInteger(now))throw Error("Invalid offer");
    return msie.attest(keyPair,serverPublicKey,OFFER,JSON.stringify({issuedAt:now,offer}));
  }
  async function verifyAnswer(msie,keyPair,pin,request,message){
    const recipient=await msie.publicHex(keyPair);
    if(!message||message.publicKey!==request.recipient||await msie.fingerprint(message.publicKey)!==pin||
       !await msie.verifyAttestation(message,recipient,ANSWER))throw Error("Unverified signaling answer.");
    const payload=JSON.parse(message.payload);
    if(!exact(payload,["requestId","answer"])||payload.requestId!==request.id||typeof payload.answer!=="string")
      throw Error("Answer does not match the active offer.");
    return payload.answer;
  }
  const api={OFFER,ANSWER,createOffer,verifyAnswer};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.MogwaiSSHSignaling=api;
})(globalThis);
