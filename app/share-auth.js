(function(root){
  "use strict";
  // Sign the exact transmitted body digest, not a transferable bearer token.
  // MSIE operational keys are device-local and separate from the payment key.
  const BASE="https://rigler.org/fileproxy";
  const CONTEXT={submit:"mogwai.daisy.share.submit.v1",status:"mogwai.daisy.share.status.v1"};
  const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
  async function signHeader(msie,pair,recipient,operation,body,now=Math.floor(Date.now()/1000)){
    if(!Object.hasOwn(CONTEXT,operation)||typeof body!=="string"||!Number.isSafeInteger(now))throw Error("Invalid signed share request.");
    const bytes=new TextEncoder().encode(body);
    const sha256=hex(await root.crypto.subtle.digest("SHA-256",bytes));
    const signed=await msie.attest(pair,recipient,CONTEXT[operation],JSON.stringify({issuedAt:now,sha256}));
    return "MSIE "+JSON.stringify(signed);
  }
  async function authorization(base,operation,body){
    if(base!==BASE)throw Error("Signed Daisy requests are restricted to the enrolled rigler.org endpoint.");
    if(!root.MogwaiMSIE||!root.MogwaiSSHSignaling)throw Error("Device identity is unavailable. Update Mogwai.");
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try{
      const msie=root.MogwaiMSIE;
      const pair=await msie.loadOrCreateKey();
      const recipient=await root.MogwaiSSHSignaling.serverIdentity(msie,root.fetch,controller.signal);
      return await signHeader(msie,pair,recipient,operation,body);
    }catch(error){
      throw Error("Could not sign with your Mogwai device identity. Check the Connections page or try again.",{cause:error});
    }finally{clearTimeout(timer);}
  }
  const api={BASE,authorization,signHeader};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.MogwaiShareAuth=api;
})(globalThis);
