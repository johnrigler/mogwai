(function(root){
  "use strict";
  function bind({document,MSIE,clipboard}){
    const show=document.getElementById("peer-identity-show");
    const output=document.getElementById("peer-identity-fingerprint");
    const copy=document.getElementById("peer-identity-copy");
    const status=document.getElementById("peer-identity-status");
    let fingerprint="";
    show.onclick=async()=>{
      show.disabled=true;
      copy.hidden=true;
      output.textContent="";
      fingerprint="";
      try{
        const key=await MSIE.loadOrCreateKey();
        const pub=await MSIE.publicHex(key);
        fingerprint=await MSIE.fingerprint(pub);
        output.textContent=fingerprint;
        copy.hidden=false;
        status.textContent="Local identity ready. A remote peer must independently verify its fingerprint. Existing QR pairing has not gained MSIE authorization.";
      }catch{
        status.textContent="Device identity unavailable: Web Crypto or local key storage is not supported. No fallback private key was saved.";
      }finally{show.disabled=false;}
    };
    copy.onclick=async()=>{
      if(!fingerprint)return;
      try{await clipboard.writeText(fingerprint);status.textContent="Public fingerprint copied. Compare it through a trusted channel.";}
      catch{ status.textContent="Copy the public fingerprint shown above."; }
    };
  }
  if(typeof module==="object"&&module.exports)module.exports={bind};
  else bind({document:root.document,MSIE:root.MogwaiMSIE,clipboard:root.navigator.clipboard});
})(globalThis);
