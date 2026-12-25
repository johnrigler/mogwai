const {test}=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const Q=require("../app/qr-scan.js"),M=require("../app/tools/media-notes/msie.js"),D=require("../app/tools/media-notes/dialogue-core.js"),C=require("../app/recorder/camera-session.js");
const script=fs.readFileSync(path.join(__dirname,"../app/recorder/recorder-peer.js"),"utf8");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await wait(10);}throw Error("Timed out");}
test("Recorder UI verifies paired device, reports actual armed and recording state, refuses remote start before explicit consent",async()=>{
 let host,controller,helloAttempts=0;const fp="aa".repeat(32).match(/../g).join(":"),fp2="bb".repeat(32).match(/../g).join(":");
 const sdp=x=>"v=0\n"+"a=fingerprint:sha-256 "+x+"\n";
 function peerApi(side){return {id:x=>{assert.match(x,/^[a-f0-9]{32}$/);return x;},random:()=>side==="host"?"a".repeat(32):"b".repeat(32),invite:()=> "https://johnrigler.github.io/mogwai/app/recorder/#connect="+"a".repeat(32),fromLocation:()=>"",fromInput:()=> "a".repeat(32),create(o){
  const p={o,start(){if(side==="host"){host=p;o.onReady("a".repeat(32));}else{controller=p;o.onReady("b".repeat(32));host.o.onRequest("b".repeat(32),yes=>{if(yes){controller.o.onOpen("a".repeat(32),false,{localDescription:{sdp:sdp(fp2)},remoteDescription:{sdp:sdp(fp)}});host.o.onOpen("b".repeat(32),true,{localDescription:{sdp:sdp(fp)},remoteDescription:{sdp:sdp(fp2)}});}});}},send(raw){if(side==="host"&&raw==="mogwai-recorder-hello-v1"&&++helloAttempts===1)return;setImmediate(()=>{(side==="host"?controller:host).o.onMessage(raw);});},stop(){}};return p;}};}
 async function fixture(side){const elements=new Map(),buttons=D.RECORDER_CONTROLS.map(action=>({dataset:{recordControl:action},disabled:true}));let captures=0,stops=0,docked=null;const key=await M.keyGenerate();
  function elem(id){if(!elements.has(id))elements.set(id,{hidden:false,disabled:false,checked:false,textContent:"",value:"",replaceChildren(){}});return elements.get(id);}
  const track={stop(){stops++},addEventListener(){}},stream={getTracks:()=>[track],getVideoTracks:()=>[track]};
  class Recorder{static isTypeSupported(){return true}constructor(){this.mimeType="video/webm";}start(){}pause(){}resume(){}stop(){this.ondataavailable({data:new Blob(["x"])});this.onstop();}}
  const w={MogwaiQR:Q,MogwaiPeer:peerApi(side),MogwaiDialogue:D,MogwaiMSIE:{...M,loadOrCreateKey:async()=>key},MogwaiCameraSession:C,MogwaiRecorderPreview:{show(){},clear(){},dock(v){docked=v},screenBusy:()=>false},Peer:function(){},MediaRecorder:Recorder,addEventListener(){}};
  const ctx={window:w,document:{getElementById:elem,querySelectorAll:()=>buttons},navigator:{mediaDevices:{getUserMedia:async()=>{captures++;return stream;},getDisplayMedia(){}}},MediaRecorder:Recorder,location:{href:"https://johnrigler.github.io/mogwai/app/recorder/"},URL,Blob,setTimeout:(fn,ms)=>setTimeout(fn,ms===1000?10:ms),clearTimeout,setInterval:()=>0,QRCode:Object.assign(function(_el,opts){elem("remote-qr").payload=opts.text;},{CorrectLevel:{M:0}})};
  vm.runInNewContext(script,ctx);
  return {scan:id=>w.MogwaiRecorderPairFromQR(id),elem,button:a=>buttons.find(b=>b.dataset.recordControl===a),captures:()=>captures,stops:()=>stops,docked:()=>docked};
 }
 const h=await fixture("host"),c=await fixture("controller");h.elem("remote-host").onclick();await until(()=>host);
 assert.equal(h.elem("remote-qr").payload,Q.recorderCode("a".repeat(32)));assert.equal(h.elem("remote-invite-code").textContent,h.elem("remote-qr").payload);
 c.scan(Q.route(h.elem("remote-qr").payload,"https://johnrigler.github.io/mogwai/app/","recorder").id);await until(()=>controller);h.elem("remote-accept").onclick();
 await until(()=>h.elem("remote-proof").textContent.startsWith("Verified device")&&c.elem("remote-proof").textContent.startsWith("Verified device"));
 assert(helloAttempts>=2,"dropped first hello is retried");assert.match(h.elem("remote-trace").textContent,/proof-verified/);assert(c.button("start").disabled);assert.equal(h.captures(),0);await h.elem("remote-camera-arm").onclick();
 await until(()=>c.elem("remote-peer-state").textContent.includes("armed"));assert(c.button("start").disabled);assert.equal(h.elem("remote-camera-state").textContent,"armed");
 h.elem("remote-camera-enable").checked=true;h.elem("remote-camera-enable").onchange();await until(()=>!c.button("start").disabled);
 c.button("start").onclick();await until(()=>c.elem("remote-peer-state").textContent.includes("recording"));assert.equal(h.captures(),1);assert.equal(c.captures(),0);
 c.button("dock").onclick();await until(()=>h.docked()===true);c.button("pause").onclick();await until(()=>c.elem("remote-peer-state").textContent.includes("paused"));
 c.button("resume").onclick();await until(()=>c.elem("remote-peer-state").textContent.includes("recording"));c.button("stop").onclick();await until(()=>c.elem("remote-peer-state").textContent.includes("ready"));
 assert.equal(h.stops(),1);assert.equal(h.elem("remote-camera-download").hidden,false);assert(c.button("start").disabled);
 h.elem("remote-disconnect").onclick();c.elem("remote-disconnect").onclick();
});
