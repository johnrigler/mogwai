(function(root){
  "use strict";
  // MSIE v0 uses separate, non-exportable operational keys, never wallet keys.
  const crypto=root.crypto, enc=new TextEncoder();
  const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
  function bytes(s,n){if(typeof s!=="string"||s.length!==n*2||!/^[0-9a-f]+$/.test(s))throw Error("Invalid MSIE bytes");return Uint8Array.from(s.match(/../g),x=>parseInt(x,16));}
  function exact(o,keys){if(!o||Array.isArray(o)||typeof o!=="object"||Object.keys(o).sort().join(",")!==keys.slice().sort().join(","))throw Error("Invalid MSIE message");}
  const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
  const canonical=fields=>enc.encode(JSON.stringify(fields));
  const fingerprint=async pub=>"msie:v0:"+hex(await crypto.subtle.digest("SHA-256",bytes(pub,32)));
  const keyGenerate=()=>crypto.subtle.generateKey({name:"Ed25519"},false,["sign","verify"]);
  const publicHex=async pair=>hex(await crypto.subtle.exportKey("raw",pair.publicKey));
  const sign=async (key,fields)=>hex(await crypto.subtle.sign("Ed25519",key,canonical(fields)));
  const verify=async (pub,sig,fields)=>crypto.subtle.verify("Ed25519",await crypto.subtle.importKey("raw",bytes(pub,32),"Ed25519",false,["verify"]),bytes(sig,64),canonical(fields));
  // Initial pilot is a single negotiated DTLS fingerprint per description;
  // reject ambiguous multiple transports rather than guessing which is used.
  function sdpFingerprint(sdp){
    if(typeof sdp!=="string"||sdp.length>262144)throw Error("Invalid SDP");
    const lines=sdp.split(/\r?\n/).filter(l=>l.startsWith("a=fingerprint:"));
    if(!lines.length)throw Error("Missing DTLS fingerprint");
    const values=lines.map(l=>{const m=/^a=fingerprint:sha-256 ([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){31})$/.exec(l);if(!m){if(/^a=fingerprint:sha-(384|512) [0-9a-fA-F:]+$/.test(l))return null;throw Error("Unsupported DTLS fingerprint");}return m[1].replaceAll(":","").toLowerCase();});
    const valid=values.filter(Boolean);if(new Set(valid).size!==1)throw Error("Missing or ambiguous DTLS fingerprints");return valid[0];
  }
  const other=role=>role==="offerer"?"answerer":role==="answerer"?"offerer":(()=>{throw Error("Invalid MSIE role");})();
  async function createSession({keyPair,role,localFingerprint,remoteFingerprint,trustedFingerprint=null}){
    const peerRole=other(role);bytes(localFingerprint,32);bytes(remoteFingerprint,32);
    const localPub=await publicHex(keyPair),nonce=random();let peerPub=null,peerNonce=null,proofSent=false,proofVerified=false,authorized=false,failed=false;
    const fail=()=>{failed=true;authorized=false;proofVerified=false;throw Error("MSIE handshake failed");};
    const guard=()=>{if(failed)throw Error("MSIE session closed");};
    const message=(type,fields)=>({v:0,type,...fields});
    function parse(m,type,fields){exact(m,["v","type","role",...fields]);if(m.v!==0||m.type!==type||m.role!==peerRole)throw Error("MSIE version, type or role mismatch");}
    function proofFields(signer){
      const own=[localPub,nonce,localFingerprint], peer=[peerPub,peerNonce,remoteFingerprint];
      return ["mogwai-msie-v0/proof",signer,...(role==="offerer"?own.concat(peer):peer.concat(own))];
    }
    return {
      identity(){guard();return message("IDENTITY",{role,publicKey:localPub});},
      async receiveIdentity(m){guard();try{parse(m,"IDENTITY",["publicKey"]);bytes(m.publicKey,32);if(peerPub!==null||m.publicKey===localPub)throw Error();peerPub=m.publicKey;return message("CHALLENGE",{role,nonce});}catch{return fail();}},
      async receiveChallenge(m){guard();try{parse(m,"CHALLENGE",["nonce"]);bytes(m.nonce,32);if(!peerPub||peerNonce||m.nonce===nonce)throw Error();peerNonce=m.nonce;const signature=await sign(keyPair.privateKey,proofFields(role));proofSent=true;return message("PROOF",{role,signature});}catch{return fail();}},
      async receiveProof(m){guard();try{parse(m,"PROOF",["signature"]);if(!proofSent||proofVerified||!await verify(peerPub,m.signature,proofFields(peerRole)))throw Error();proofVerified=true;authorized=trustedFingerprint!==null&&await fingerprint(peerPub)===trustedFingerprint;return authorized;}catch{return fail();}},
      get authorized(){return !failed&&authorized;},get verified(){return !failed&&proofVerified;},
      async peerIdentity(){return peerPub?fingerprint(peerPub):null;},
      async localIdentity(){return fingerprint(localPub);},
      // Common binding for application attestations; never a permission grant.
      async dialogueBinding(){guard();if(!proofVerified)throw Error("MSIE proof required");return hex(await crypto.subtle.digest("SHA-256",canonical(["mogwai-msie-v0/dialogue-binding",...proofFields(role).slice(2)])));}
    };
  }
  // IndexedDB structured clone preserves non-exportable CryptoKey objects.
  // No localStorage or secret fallback. Explicit caller controls key deletion.
  function dbOpen(){
    return new Promise((resolve,reject)=>{const req=root.indexedDB.open("mogwai-msie-v0",1);req.onupgradeneeded=()=>req.result.createObjectStore("keys");req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
  }
  async function loadOrCreateKey(){
    const candidate=await keyGenerate(),db=await dbOpen();
    return new Promise((resolve,reject)=>{const tx=db.transaction("keys","readwrite"),store=tx.objectStore("keys"),get=store.get("operational");let result;
      get.onsuccess=()=>{result=get.result||candidate;if(!get.result)store.add(result,"operational");};
      tx.oncomplete=()=>{db.close();resolve(result);};tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||Error("MSIE storage unavailable"));};
    });
  }
  async function deleteKey(){const db=await dbOpen();return new Promise((resolve,reject)=>{const tx=db.transaction("keys","readwrite");tx.objectStore("keys").delete("operational");tx.oncomplete=()=>{db.close();resolve();};tx.onerror=tx.onabort=()=>{db.close();reject(tx.error);};});}
  // ATTEST signs bounded UTF-8 text as hex to make Unicode byte encoding exact.
  function attestationFields(pub,recipient,context,id,payload){
    bytes(pub,32);bytes(recipient,32);bytes(id,32);
    if(typeof context!=="string"||!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(context)||typeof payload!=="string"||enc.encode(payload).length>16384||/[\uD800-\uDFFF]/u.test(payload))throw Error("Invalid attestation");
    return ["mogwai-msie-v0/attest",pub,recipient,context,id,hex(enc.encode(payload))];
  }
  async function attest(pair,recipient,context,payload){
    const publicKey=await publicHex(pair),id=random();
    return {v:0,type:"ATTEST",publicKey,recipient,context,id,payload,signature:await sign(pair.privateKey,attestationFields(publicKey,recipient,context,id,payload))};
  }
  async function verifyAttestation(m,expectedRecipient,expectedContext){
    try{exact(m,["v","type","publicKey","recipient","context","id","payload","signature"]);if(m.v!==0||m.type!=="ATTEST"||m.recipient!==expectedRecipient||m.context!==expectedContext)return false;
      return await verify(m.publicKey,m.signature,attestationFields(m.publicKey,m.recipient,m.context,m.id,m.payload));}catch{return false;}
  }
  const api={attest,verifyAttestation,keyGenerate,publicHex,fingerprint,sdpFingerprint,createSession,loadOrCreateKey,deleteKey};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.MogwaiMSIE=api;
})(typeof window!=="undefined"?window:globalThis);
