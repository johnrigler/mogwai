(function(root){
  "use strict";
  const ID=/^[a-f0-9]{32}$/;
  const official="https://johnrigler.github.io/mogwai/app/tools/media-notes/";
  function route(value,appBase){
    const raw=String(value||"").trim(), media=new URL("tools/media-notes/",appBase);
    if(ID.test(raw)){media.hash="connect="+raw;return {kind:"pair",id:raw,url:media.href};}
    let u;try{u=new URL(raw);}catch{return {kind:"text",text:raw};}
    if(u.username||u.password||!["https:","http:"].includes(u.protocol))return {kind:"blocked"};
    const normal=x=>x.origin+x.pathname.replace(/index\.html$/,"").replace(/\/?$/,"/");
    if([normal(media),normal(new URL(official))].includes(normal(u))){
      const p=new URLSearchParams(u.hash.slice(1)),id=p.get("connect");
      if(p.has("connect")){
        if(!ID.test(id||""))return {kind:"blocked"};
        media.hash="connect="+id;return {kind:"pair",id,url:media.href};
      }
    }
    // Never auto-launch insecure HTTP, credential URLs or custom URL schemes.
    return {kind:u.protocol==="https:"?"web":"confirm",url:u.href};
  }
  if(typeof module!=="undefined"&&module.exports){module.exports={route};return;}
  const appBase=new URL("./",document.currentScript.src), canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});
  let decoderPromise;
  async function decoder(){
    if(root.BarcodeDetector){
      try{
        const formats=await root.BarcodeDetector.getSupportedFormats();
        if(formats.includes("qr_code")){
          const detector=new root.BarcodeDetector({formats:["qr_code"]});
          return async source=>{try{return (await detector.detect(source))[0]?.rawValue||"";}catch{return (await fallback())(source);}};
        }
      }catch{}
    }
    return fallback();
  }
  function fallback(){
    if(!decoderPromise)decoderPromise=new Promise((resolve,reject)=>{
      const s=document.createElement("script"),timer=setTimeout(()=>{s.remove();reject(Error("QR decoder load timed out."));},12000);
      s.src=new URL("vendor/jsQR.js",appBase).href;
      s.onerror=()=>{clearTimeout(timer);s.remove();reject(Error("QR decoder unavailable."));};
      s.onload=()=>{clearTimeout(timer);if(typeof root.jsQR!=="function"){reject(Error("QR decoder unavailable."));return;}
        resolve(source=>{
          const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;
          if(!w||!h)return "";
          const scale=Math.min(1,1280/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
          ctx.drawImage(source,0,0,canvas.width,canvas.height);
          const data=ctx.getImageData(0,0,canvas.width,canvas.height);
          return root.jsQR(data.data,data.width,data.height,{inversionAttempts:"attemptBoth"})?.data||"";
        });
      };document.head.append(s);
    }).catch(e=>{decoderPromise=null;throw e;});
    return decoderPromise;
  }
  let active=null;
  function open(){
    if(active)return;
    const d=document.createElement("dialog");d.className="mogwai-qr-dialog";
    d.innerHTML='<div class="mogwai-qr-heading"><h2>Scan QR code</h2><button type="button" data-close>Close</button></div><video playsinline muted autoplay aria-label="QR camera preview"></video><p role="status">Starting camera…</p><label>Scan an image <input type="file" accept="image/*"></label><div data-result hidden><textarea readonly rows="3" aria-label="Scanned text"></textarea><button type="button" data-copy>Copy text</button><button type="button" data-open hidden>Open link</button><button type="button" data-rescan>Scan again</button></div>';
    const video=d.querySelector("video"),note=d.querySelector("[role=status]"),result=d.querySelector("[data-result]"),field=d.querySelector("textarea"),openButton=d.querySelector("[data-open]");
    let stream=null,closed=false,frame=0,found=false,epoch=0,handle=null;
    const stopCamera=()=>{epoch++;clearTimeout(frame);stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;};
    const close=()=>{if(closed)return;closed=true;stopCamera();active=null;d.remove();root.removeEventListener("pagehide",close);document.removeEventListener("visibilitychange",visibility);};
    const visibility=()=>{if(document.hidden)close();};
    function navigate(r){
      close();
      if(r.kind==="pair"&&root.MogwaiMediaPairFromQR){root.MogwaiMediaPairFromQR(r.id);return;}
      root.location.assign(r.url);
    }
    function accept(value){
      if(closed||found||!value)return false;
      found=true;stopCamera();const r=route(value,appBase);
      if(r.kind==="pair"||r.kind==="web"){navigate(r);return true;}
      result.hidden=false;field.value=String(value).slice(0,8192);
      note.textContent=r.kind==="confirm"?"HTTP link: review before opening.":r.kind==="blocked"?"Unsupported or unsafe QR link.":"Text QR code";
      openButton.hidden=r.kind!=="confirm";openButton.onclick=()=>navigate(r);
      return true;
    }
    async function scan(ticket){
      if(closed||found||ticket!==epoch)return;
      try{if(video.readyState>=2){const value=await handle(video);if(ticket!==epoch||closed)return;if(accept(value))return;}}
      catch{if(ticket===epoch&&!closed){note.textContent="Camera decoding failed. Try an image.";stopCamera();}return;}
      if(ticket===epoch&&!closed)frame=setTimeout(()=>scan(ticket),160);
    }
    async function start(){
      stopCamera();found=false;result.hidden=true;const ticket=epoch;
      note.textContent="Starting QR reader…";
      try{
        handle=await decoder();if(closed||ticket!==epoch)return;
        if(!navigator.mediaDevices?.getUserMedia)throw Error("Camera unavailable");
        const camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1280}}});
        if(closed||ticket!==epoch){camera.getTracks().forEach(t=>t.stop());return;}
        stream=camera;video.srcObject=stream;await video.play();
        if(closed||ticket!==epoch)return;
        note.textContent="Point the camera at a QR code. Valid links open automatically.";scan(ticket);
      }catch{if(!closed&&ticket===epoch){stopCamera();note.textContent="Camera or QR decoder unavailable. Allow camera access, or scan an image.";}}
    }
    d.querySelector("[data-close]").onclick=close;d.addEventListener("cancel",e=>{e.preventDefault();close();});
    d.querySelector("[data-rescan]").onclick=start;
    d.querySelector("[data-copy]").onclick=async()=>{try{await navigator.clipboard.writeText(field.value);note.textContent="Copied.";}catch{field.select();note.textContent="Select and copy the text."; }};
    d.querySelector("input").onchange=async e=>{
      const file=e.target.files?.[0];if(!file)return;stopCamera();found=false;result.hidden=true;const ticket=epoch;
      let imageURL;try{handle=await decoder();imageURL=URL.createObjectURL(file);const img=new Image();img.src=imageURL;await img.decode();
        if(!closed&&ticket===epoch){const value=await handle(img);if(!closed&&ticket===epoch&&!accept(value))note.textContent="No QR code found. Try a sharper image.";}
      }catch{if(!closed&&ticket===epoch)note.textContent="Could not decode this image.";}
      finally{if(imageURL)URL.revokeObjectURL(imageURL);e.target.value="";}
    };
    document.body.append(d);active=d;d.showModal();root.addEventListener("pagehide",close);document.addEventListener("visibilitychange",visibility);start();
  }
  root.MogwaiQR={route,open};
  document.querySelectorAll("[data-mogwai-qr]").forEach(b=>b.addEventListener("click",open));
})(typeof window!=="undefined"?window:globalThis);
