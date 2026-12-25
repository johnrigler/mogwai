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
  const RIGLER_URL="https://rigler.org/fileproxy/v1/mogwai-remote/webrtc";
  const RIGLER_PIN="msie:v0:c4cf26a72309ea4f732336111415522ea79eaf072990722f1a3afb3d677980a2";
  async function request(fetcher,path,options,limit){
    const response=await fetcher(RIGLER_URL+path,{credentials:"omit",cache:"no-store",redirect:"error",...options});
    if(!response.ok){
      if(response.status===403)throw Error("This device is not enrolled or its signed request was rejected.");
      if(response.status===429)throw Error("Another connection is active. Wait briefly, then retry.");
      throw Error("Rigler.org signaling is unavailable. Try again shortly.");
    }
    const size=Number(response.headers?.get("Content-Length")||0);
    if(size>limit)throw Error("Signaling response exceeded the allowed size.");
    const raw=await response.text();
    if(new TextEncoder().encode(raw).length>limit)throw Error("Signaling response exceeded the allowed size.");
    return JSON.parse(raw);
  }
  async function serverIdentity(msie,fetcher,signal){
    const identity=await request(fetcher,"/identity",{method:"GET",signal},1024);
    if(!exact(identity,["schema","publicKey"])||identity.schema!=="mogwai-webrtc-signaling-v1"||await msie.fingerprint(identity.publicKey)!==RIGLER_PIN)
      throw Error("Rigler.org's public identity does not match the enrolled host.");
    return identity.publicKey;
  }
  async function exchange(msie,fetcher,keyPair,serverPublicKey,offer,signal){
    const signed=await createOffer(msie,keyPair,RIGLER_PIN,serverPublicKey,offer);
    const answer=await request(fetcher,"/offer",{method:"POST",signal,headers:{"Content-Type":"application/json"},body:JSON.stringify(signed)},32768);
    return verifyAnswer(msie,keyPair,RIGLER_PIN,signed,answer);
  }
  const api={OFFER,ANSWER,createOffer,verifyAnswer,RIGLER_URL,RIGLER_PIN,serverIdentity,exchange};

  if(typeof module==="object"&&module.exports)module.exports=api;else root.MogwaiSSHSignaling=api;
})(globalThis);
