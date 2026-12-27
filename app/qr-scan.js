(function(root){
  "use strict";
  const ID=/^[a-f0-9]{32}$/;
  const directId=s=>typeof s==="string"&&(s.length===32||s.length===36)&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(s);
  // Keep the 128-bit signaling ID unchanged. This is standard Bitcoin Base58,
  // including leading zero bytes; R: identifies the Recorder rather than a key.
  const BASE58="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  function recorderCode(id){
    if(!ID.test(id))throw Error("Invalid Recorder session ID.");
    let n=BigInt("0x"+id), encoded="";
    while(n){encoded=BASE58[Number(n%58n)]+encoded;n/=58n;}
    const zeros=(id.match(/^(?:00)*/)||[""])[0].length/2;
    return "R:"+"1".repeat(zeros)+encoded;
  }
  function recorderId(value,allowBare=false){
    const raw=String(value||"").trim(), tagged=raw.startsWith("R:");
    if(!tagged&&!allowBare)return "";
    const code=tagged?raw.slice(2):raw;
    if(code.length<16||code.length>22||![...code].every(c=>BASE58.includes(c)))return "";
    let n=0n;for(const c of code)n=n*58n+BigInt(BASE58.indexOf(c));
    if(n>=1n<<128n)return "";
    const id=n.toString(16).padStart(32,"0");
    return recorderCode(id)==="R:"+code?id:"";
  }
  const officialBase="https://johnrigler.github.io/mogwai/app/";
  function route(value,appBase,purpose="general"){
    const raw=String(value||"").trim(), media=new URL("tools/media-notes/",appBase), recorder=new URL("recorder/",appBase);
    const pair=(destination,kind,id)=>{destination.hash="connect="+id;return {kind,id,url:destination.href};};
    // Only the explicit direct-peer scanner treats a bare UUID as a
    // direct ID; general scans keep legacy and unrelated UUID handling.
    if(purpose==="direct"&&directId(raw)){media.hash="direct-peer="+raw;return {kind:"direct-pair",id:raw,url:media.href};}
    if(raw.startsWith("R:")){
      const id=recorderId(raw);
      return id?pair(recorder,"recorder-pair",id):{kind:"blocked"};
    }
    if(ID.test(raw))return purpose==="recorder"?pair(recorder,"recorder-pair",raw):pair(media,"pair",raw);
    if(purpose==="recorder"){
      const id=recorderId(raw,true);
      if(id)return pair(recorder,"recorder-pair",id);
    }
    let u;try{u=new URL(raw);}catch{return {kind:"text",text:raw};}
    if(u.username||u.password||!["https:","http:"].includes(u.protocol))return {kind:"blocked"};
    const normal=x=>x.origin+x.pathname.replace(/index\.html$/,"").replace(/\/?$/,"/");
    for(const [destination,path,kind] of [[media,"tools/media-notes/","pair"],[recorder,"recorder/","recorder-pair"]]){
      if(![normal(destination),normal(new URL(path,officialBase))].includes(normal(u)))continue;
      const p=new URLSearchParams(u.hash.slice(1)),id=p.get("connect");
      if(kind==="pair"&&p.has("direct-peer")){
        const direct=p.get("direct-peer");
        if(p.has("connect")||!directId(direct)||p.getAll("direct-peer").length!==1)return {kind:"blocked"};
        destination.hash="direct-peer="+direct;return {kind:"direct-pair",id:direct,url:destination.href};
      }
      if(p.has("connect")){
        if(!ID.test(id||"")||p.getAll("connect").length!==1)return {kind:"blocked"};
        return pair(destination,kind,id);
      }
    }
    // Never auto-launch insecure HTTP, credential URLs or custom URL schemes.
    return {kind:u.protocol==="https:"?"web":"confirm",url:u.href};
  }
  // The same centered rectangle is used by the visible guide and actual decoding.
  const FRAME_INSET=.10;
  const FORMATS=Object.freeze(["qr_code","aztec","data_matrix","pdf417","code_128","code_39","code_93","codabar","ean_13","ean_8","itf","upc_a","upc_e"]);
  function cropRect(w,h,viewW,viewH){
    if(![w,h,viewW,viewH].every(n=>Number.isFinite(n)&&n>0))return null;
    const scale=Math.max(viewW/w,viewH/h);
    const fw=viewW*(1-2*FRAME_INSET)/scale,fh=viewH*(1-2*FRAME_INSET)/scale;
    return {x:(w-fw)/2,y:(h-fh)/2,width:fw,height:fh};
  }
  function normalizeDetection(result){
    if(!result||typeof result.rawValue!=="string"||!result.rawValue.trim()||result.rawValue.length>8192||!FORMATS.includes(result.format))return null;
    return {format:result.format,value:result.rawValue};
  }
  function possibleKey(value){
    const v=String(value||"").trim();
    // Chisel's key-fragment stickers, WIFs and raw private key inputs must not
    // enter the general-purpose inbox or a navigation URL.
    return /^(?:0x)?(?:[0-9a-f]{16}|[0-9a-f]{64})$/i.test(v) ||
      /^[1-9A-HJ-NP-Za-km-z]{51,52}$/.test(v) ||
      /(?:^|[?#&{"',\s])(?:privateKeyHex|privateKey|wif|fragment|seedPhrase|mnemonic)\s*["']?\s*[:=]/i.test(v);
  }
  function actionFor(detection,appBase,purpose="general"){
    if(!detection)return {kind:"blocked"};
    if(detection.format==="qr_code"&&possibleKey(detection.value))return {kind:"key"};
    // A linear barcode may contain arbitrary text, including a pairing-like
    // identifier. Only QR codes opt into the existing automatic QR actions.
    return detection.format==="qr_code"?route(detection.value,appBase,purpose):{kind:"text",text:detection.value};
  }
  // Public-address QR companions for Chisel's glyph/color badges contain the
  // full address. The user chooses a named chain rather than guessing identity.
  function chiselAddressLink(detection){
    if(!detection||detection.format!=="qr_code"||possibleKey(detection.value))return null;
    const value=detection.value.trim();
    let page,label;
    if(/^0x[0-9a-f]{40}$/i.test(value)){page="polygon.html";label="View Polygon address";}
    else if(/^[13][1-9A-HJ-NP-Za-km-z]{25,39}$/.test(value)||(/^bc1[02-9ac-hj-np-z]{11,90}$/i.test(value)&&(value===value.toLowerCase()||value===value.toUpperCase()))){page="bitcoin.html";label="View Bitcoin address";}
    else return null;
    const url=new URL(page,"https://johnrigler.github.io/chisel/");
    url.hash=new URLSearchParams({address:value}).toString();
    return {label,url:url.href};
  }
  function receiptFor(detection,appBase){
    const action=actionFor(detection,appBase);
    if(["blocked","key","pair","recorder-pair","direct-pair"].includes(action.kind))return null;
    return {text:detection.value,scan_format:detection.format};
  }
  function receiptURL(detection,appBase){
    const receipt=receiptFor(detection,appBase);
    if(!receipt)return null;
    const url=new URL(appBase);url.hash=new URLSearchParams({share:JSON.stringify(receipt)}).toString();return url.href;
  }
  // Dependency-free retail barcode fallback for browsers without native
  // BarcodeDetector. EAN-13 includes UPC-A encoded with a leading zero.
  const SOFTWARE_FORMATS=Object.freeze(["qr_code","ean_13","ean_8"]);
  const EAN_L=["3211","2221","2122","1411","1132","1231","1114","1312","1213","3112"];
  const EAN_G=EAN_L.map(p=>Array.from(p).reverse().join(""));
  const EAN_PARITY=["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
  function validEAN(value){
    if(!/^\d{8}$|^\d{13}$/.test(value))return false;
    return [...value].reverse().reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10===0;
  }
  function readEANLine(values){
    if(values.length<80)return null;
    let min=255,max=0;
    for(const v of values){min=Math.min(min,v);max=Math.max(max,v);}
    if(max-min<55)return null;
    const threshold=(min+max)/2,runs=[];
    let dark=values[0]<threshold,n=0;
    for(const v of values){
      const next=v<threshold;
      if(next!==dark){runs.push({dark,n});dark=next;n=0;}
      n++;
    }
    runs.push({dark,n});
    function read(start,digits,modules){
      const runCount=11+digits*8,end=start+runCount;
      if(end>=runs.length||!runs[start].dark||runs[start-1].dark||runs[end].dark)return null;
      const lengths=runs.slice(start,end).map(r=>r.n),scale=lengths.reduce((a,b)=>a+b,0)/modules;
      if(scale<1.3||runs[start-1].n<5*scale||runs[end].n<5*scale)return null;
      const fit=(i,p)=>Array.from(p).every((v,j)=>Math.abs(lengths[i+j]/scale-Number(v))<=.55);
      if(!fit(0,"111")||!fit(3+digits*4,"11111")||!fit(runCount-3,"111"))return null;
      const digit=(offset,sets)=>{
        const matches=[];
        for(const [parity,patterns] of sets)for(let i=0;i<10;i++)if(fit(offset,patterns[i]))matches.push([i,parity]);
        return matches.length===1?matches[0]:null;
      };
      let left="",right="",parity="";
      for(let k=0;k<digits;k++){
        const a=digit(3+k*4,digits===6?[["L",EAN_L],["G",EAN_G]]:[["L",EAN_L]]);
        const b=digit(8+digits*4+k*4,[["R",EAN_L]]);
        if(!a||!b)return null;
        left+=a[0];right+=b[0];parity+=a[1];
      }
      const lead=digits===6?EAN_PARITY.indexOf(parity):-1;
      if(digits===6&&lead<0)return null;
      const value=(digits===6?String(lead):"")+left+right;
      return validEAN(value)?{format:digits===6?"ean_13":"ean_8",value}:null;
    }
    const hits=new Map();
    for(let i=1;i<runs.length;i++)if(runs[i].dark){
      for(const [digits,modules] of [[6,95],[4,67]]){
        const found=read(i,digits,modules);
        if(found)hits.set(found.value,found);
      }
    }
    return hits.size===1?[...hits.values()][0]:null;
  }
  function decodeRetail(data,width,height){
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||data.length!==width*height*4)return null;
    const hits=new Map();
    // Require agreement on multiple distinct lines: a random QR or text
    // pattern should never be treated as a product code.
    for(const vertical of [false,true]){
      const length=vertical?height:width,cross=vertical?width:height,seen=new Set();
      for(const fraction of [.25,.375,.5,.625,.75]){
        const fixed=Math.floor((cross-1)*fraction);
        if(seen.has(fixed))continue;seen.add(fixed);
        const line=new Uint8Array(length);
        for(let i=0;i<length;i++){
          const offset=4*(vertical?i*width+fixed:fixed*width+i);
          line[i]=Math.round((data[offset]*299+data[offset+1]*587+data[offset+2]*114)/1000);
        }
        const a=readEANLine(line),b=readEANLine(line.reverse());
        if(a&&b&&a.value!==b.value)continue;
        const found=a||b;
        if(found){const prior=hits.get(found.value);hits.set(found.value,{...found,count:(prior?.count||0)+1});}
      }
    }
    if(hits.size!==1)return null;
    const hit=[...hits.values()][0];
    return hit.count>=2?{format:hit.format,value:hit.value}:null;
  }
  async function createDecoder(Detector,loadFallback){
    if(Detector){
      try{
        const available=await Detector.getSupportedFormats();
        const formats=FORMATS.filter(f=>available.includes(f));
        if(formats.length){
          const detector=new Detector({formats});
          return {formats:[...new Set([...formats,...SOFTWARE_FORMATS])],decode:async source=>{
            try{
              const hits=(await detector.detect(source)).map(normalizeDetection).filter(Boolean);
              // The camera uses the guide's crop. Do not guess between codes.
              if(hits.length>1)return null;
              if(hits.length===1)return hits[0];
            }catch{}
            return (await loadFallback())(source);
          }};
        }
      }catch{}
    }
    return {formats:[...SOFTWARE_FORMATS],decode:await loadFallback()};
  }
  if(typeof module!=="undefined"&&module.exports){module.exports={recorderCode,recorderId,route,FORMATS,cropRect,normalizeDetection,actionFor,receiptFor,receiptURL,chiselAddressLink,createDecoder,decodeRetail,validEAN};return;}
  const appBase=new URL("./",document.currentScript.src), canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});
  let decoderPromise;
  function decoder(){return createDecoder(root.BarcodeDetector,fallback);}
  function fallback(){
    if(!decoderPromise)decoderPromise=new Promise((resolve,reject)=>{
      const s=document.createElement("script"),timer=setTimeout(()=>{s.remove();reject(Error("QR decoder load timed out."));},12000);
      s.src=new URL("vendor/jsQR.js",appBase).href;
      s.onerror=()=>{clearTimeout(timer);s.remove();reject(Error("QR decoder unavailable."));};
      s.onload=()=>{clearTimeout(timer);if(typeof root.jsQR!=="function"){reject(Error("QR decoder unavailable."));return;}
        resolve(source=>{
          const data=ctx.getImageData(0,0,source.width,source.height);
          return decodeRetail(data.data,data.width,data.height)||normalizeDetection({rawValue:root.jsQR(data.data,data.width,data.height,{inversionAttempts:"attemptBoth"})?.data,format:"qr_code"});
        });
      };document.head.append(s);
    }).catch(e=>{decoderPromise=null;throw e;});
    return decoderPromise;
  }
  function sample(source,view){
    const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;
    if(!w||!h)return null;
    const rect=view?cropRect(w,h,view.clientWidth,view.clientHeight):{x:0,y:0,width:w,height:h};
    if(!rect)return null;
    const scale=Math.min(1,1280/Math.max(rect.width,rect.height));
    canvas.width=Math.max(1,Math.round(rect.width*scale));canvas.height=Math.max(1,Math.round(rect.height*scale));
    ctx.drawImage(source,rect.x,rect.y,rect.width,rect.height,0,0,canvas.width,canvas.height);
    return canvas;
  }
  let active=null;
  function open(purpose="general"){
    if(active)return;
    const d=document.createElement("dialog");d.className="mogwai-qr-dialog";
    d.innerHTML='<div class="mogwai-qr-heading"><h2>Scan a code</h2><button type="button" data-close>Close</button></div><div class="mogwai-qr-preview"><video playsinline muted autoplay aria-label="Code camera preview"></video><div class="mogwai-qr-frame" aria-hidden="true"></div></div><p class="mogwai-qr-formats" data-formats></p><p role="status">Starting camera…</p><label>Scan an image <input type="file" accept="image/*"></label><div data-result hidden><textarea readonly rows="3" aria-label="Scanned text"></textarea><button type="button" data-copy>Copy text</button><button type="button" data-save>Save in Mogwai</button><button type="button" data-open hidden>Open link</button><a data-address hidden>View Chisel address</a><a data-key hidden href="https://johnrigler.github.io/chisel/qrScan.html">Open Chisel key scanner</a></div><button type="button" data-rescan>Scan again</button>';
    const video=d.querySelector("video"),note=d.querySelector("[role=status]"),result=d.querySelector("[data-result]"),field=d.querySelector("textarea"),openButton=d.querySelector("[data-open]"), saveButton=d.querySelector("[data-save]"),copyButton=d.querySelector("[data-copy]"),keyLink=d.querySelector("[data-key]"),addressLink=d.querySelector("[data-address]"),formatsNote=d.querySelector("[data-formats]"),view=d.querySelector(".mogwai-qr-preview");
    let stream=null,closed=false,frame=0,found=false,epoch=0,handle=null;
    const stopCamera=()=>{epoch++;clearTimeout(frame);stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;};
    const close=()=>{if(closed)return;closed=true;stopCamera();active=null;d.remove();root.removeEventListener("pagehide",close);document.removeEventListener("visibilitychange",visibility);};
    const visibility=()=>{if(document.hidden)close();};
    function navigate(r){
      close();
      if(r.kind==="web"&&root.MogwaiWatchScenes?.scan(r.url))return;
      if(r.kind==="pair"&&root.MogwaiMediaPairFromQR){root.MogwaiMediaPairFromQR(r.id);return;}
      if(r.kind==="direct-pair"&&root.MogwaiDirectPairFromQR){root.MogwaiDirectPairFromQR(r.id);return;}
      if(r.kind==="recorder-pair"&&root.MogwaiRecorderPairFromQR){root.MogwaiRecorderPairFromQR(r.id);return;}
      root.location.assign(r.url);
    }
    function capabilities(){
      const barcodes=handle.formats.filter(f=>f!=="qr_code");
      formatsNote.textContent=barcodes.length?"QR + "+barcodes.map(f=>f.toUpperCase().replaceAll("_"," ")).join(", "):"QR only on this browser. Other barcodes need a supported camera decoder.";
    }
    function accept(detection){
      if(closed||found||!detection)return false;
      found=true;stopCamera();const r=actionFor(detection,appBase,purpose);
      if(purpose==="scene"){
        result.hidden=true;
        if(r.kind==="web"&&root.MogwaiWatchScenes?.scan(r.url)){close();return true;}
        note.textContent="This is not a reply for this Watch session. Scan a Mogwai reply QR.";return true;
      }
      if(purpose==="recorder"&&r.kind!=="recorder-pair"){result.hidden=true;note.textContent="This is not a Recorder invitation. Scan the QR shown by Host recorder.";return true;}
      if(purpose==="direct"&&r.kind!=="direct-pair"){result.hidden=true;note.textContent="Scan the other enrolled device’s direct-peer invitation.";return true;}
      if(r.kind==="pair"||r.kind==="recorder-pair"||r.kind==="direct-pair"||r.kind==="web"){navigate(r);return true;}
      result.hidden=false;field.value=r.kind==="key"?"":detection.value;
      const format=detection.format.toUpperCase().replaceAll("_"," ");
      note.textContent=r.kind==="key"?"Possible key or key fragment. Rescan in Chisel’s dedicated key scanner; not saved.":r.kind==="confirm"?"HTTP link: review before opening.":r.kind==="blocked"?"Unsupported or unsafe QR link.":format+" detected. Save it as a private Mogwai note or copy the text.";
      keyLink.hidden=r.kind!=="key";copyButton.hidden=r.kind==="key";
      const address=chiselAddressLink(detection);addressLink.hidden=!address;
      if(address){addressLink.href=address.url;addressLink.textContent=address.label;}else addressLink.removeAttribute("href");
      const target=receiptURL(detection,appBase);saveButton.hidden=!target;
      saveButton.onclick=()=>{if(target){close();root.location.assign(target);}};
      openButton.hidden=r.kind!=="confirm";openButton.onclick=()=>navigate(r);
      return true;
    }
    async function scan(ticket){
      if(closed||found||ticket!==epoch)return;
      try{if(video.readyState>=2){const shot=sample(video,view);const value=shot?await handle.decode(shot):null;if(ticket!==epoch||closed)return;if(accept(value))return;}}
      catch{if(ticket===epoch&&!closed){note.textContent="Camera decoding failed. Try an image.";stopCamera();}return;}
      if(ticket===epoch&&!closed)frame=setTimeout(()=>scan(ticket),160);
    }
    async function start(){
      stopCamera();found=false;result.hidden=true;field.value="";const ticket=epoch;
      note.textContent="Starting code reader…";
      try{
        handle=await decoder();if(closed||ticket!==epoch)return;capabilities();
        if(!navigator.mediaDevices?.getUserMedia)throw Error("Camera unavailable");
        const camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1280}}});
        if(closed||ticket!==epoch){camera.getTracks().forEach(t=>t.stop());return;}
        stream=camera;video.srcObject=stream;await video.play();
        if(closed||ticket!==epoch)return;
        note.textContent=purpose==="scene"?"Place the reply QR inside the box.":purpose==="recorder"?"Place the Recorder invitation inside the box.":purpose==="direct"?"Place the other device’s invitation inside the box.":"Place one code inside the box. QR links open automatically.";scan(ticket);
      }catch{if(!closed&&ticket===epoch){stopCamera();note.textContent="Camera or code decoder unavailable. Allow camera access, or scan an image.";}}
    }
    d.querySelector("[data-close]").onclick=close;d.addEventListener("cancel",e=>{e.preventDefault();close();});
    d.querySelector("[data-rescan]").onclick=start;
    d.querySelector("[data-copy]").onclick=async()=>{try{await navigator.clipboard.writeText(field.value);note.textContent="Copied.";}catch{field.select();note.textContent="Select and copy the text."; }};
    d.querySelector("input").onchange=async e=>{
      const file=e.target.files?.[0];if(!file)return;stopCamera();found=false;result.hidden=true;field.value="";const ticket=epoch;
      let imageURL;try{handle=await decoder();if(closed||ticket!==epoch)return;capabilities();imageURL=URL.createObjectURL(file);const img=new Image();img.src=imageURL;await img.decode();
        if(!closed&&ticket===epoch){const shot=sample(img,null);const value=shot?await handle.decode(shot):null;if(!closed&&ticket===epoch&&!accept(value))note.textContent="No supported code found. Try a sharper image with just one code.";}
      }catch{if(!closed&&ticket===epoch)note.textContent="Could not decode this image.";}
      finally{if(imageURL)URL.revokeObjectURL(imageURL);e.target.value="";}
    };
    document.body.append(d);active=d;d.showModal();root.addEventListener("pagehide",close);document.addEventListener("visibilitychange",visibility);start();
  }
  root.MogwaiQR={recorderCode,recorderId,route,open,FORMATS,cropRect,normalizeDetection,actionFor,receiptFor,chiselAddressLink};
  document.querySelectorAll("[data-mogwai-qr]").forEach(b=>b.addEventListener("click",()=>open(["recorder","direct","scene"].includes(b.dataset.mogwaiQr)?b.dataset.mogwaiQr:"general")));
})(typeof window!=="undefined"?window:globalThis);
