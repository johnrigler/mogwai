(function(root){
"use strict";
// Compatibility test for John Rigler's fork of Jack McKernan's MIT Cue System.
// Kept separate from signed dialogue, Recorder, and media control.
const CUE_URL="https://johnrigler.github.io/Peer-to-Peer-Cue-System/peer.html";
const CUES=new Set(["Reset","Go","Fade","Off"]);
function target(value,P){
  const s=String(value||"").trim();if(/^[a-f0-9]{32}$/.test(s))return P.id(s);
  const u=new URL(s),expected=new URL(CUE_URL);
  if(u.origin!==expected.origin||u.pathname!==expected.pathname||u.username||u.password||u.hash||[...u.searchParams.keys()].length!==1)throw Error("Use the Cue peer.html invitation or its 32-character session ID.");
  return P.id(u.searchParams.get("connect"));
}
function invitation(id,P){const u=new URL(CUE_URL);u.searchParams.set("connect",P.id(id));return u.href;}
function decode(raw){return typeof raw==="string"&&raw.length>0&&raw.length<=500?{kind:CUES.has(raw)?"cue":"text",value:raw}:null;}
const api={target,invitation,decode};
if(typeof module==="object"&&module.exports){module.exports=api;return;}
const $=id=>document.getElementById(id),P=root.MogwaiPeer,D=root.MogwaiPairDebug;
const buttons=[...document.querySelectorAll("[data-cue-test]")];let link=null,reply=null,attempt=0,script=null,own="",events=[];
const status=s=>{$("cue-test-status").textContent=s;};
function trace(event,detail){const row=D.sanitize(event,detail);if(!row)return;if(events.length>=100)events.shift();events.push({at:new Date().toISOString(),...row});$("cue-test-debug").disabled=false;}
function log(value){const el=$("cue-test-log"),lines=(el.textContent+"\n"+value).split("\n");el.textContent=lines.slice(-30).join("\n");}
function ready(connected){$("cue-test-message").disabled=$("cue-test-send").disabled=!connected;buttons.forEach(b=>b.disabled=!connected);}
function stop(message="Test stopped."){attempt++;link?.stop();link=null;reply=null;own="";ready(false);$("cue-test-invite").hidden=$("cue-test-request").hidden=true;$("cue-test-stop").disabled=true;status(message);}
function loadPeer(){if(root.Peer)return Promise.resolve();if(!script)script=new Promise((resolve,reject)=>{const s=document.createElement("script"),timer=setTimeout(()=>{s.remove();reject(Error("PeerJS load timed out."));},15000);s.src="https://unpkg.com/peerjs@1.5.0/dist/peerjs.min.js";s.crossOrigin="anonymous";s.onload=()=>{clearTimeout(timer);root.Peer?resolve():reject(Error("PeerJS unavailable."));};s.onerror=()=>{clearTimeout(timer);reject(Error("PeerJS unavailable."));};document.head.append(s);}).catch(e=>{script=null;throw e;});return script;}
async function start(remote=""){
  stop();const ticket=++attempt;events=[];$("cue-test-log").textContent="";$("cue-test-debug").disabled=true;$("cue-test-indicator").textContent="Standby";$("cue-test-stop").disabled=false;status("Opening test signaling…");
  try{await loadPeer();if(ticket!==attempt)return;link=P.createCueTest({sessionId:P.random(),peerFactory:id=>new root.Peer(id,{debug:1}),onTrace:trace,outgoingWaitMs:120000,channelWaitMs:45000,
    onReady:id=>{own=id;if(remote){status("Connecting to Cue…");return;}const url=invitation(id,P);$("cue-test-id").textContent=id;$("cue-test-link").href=url;$("cue-test-invite").hidden=false;const qr=$("cue-test-qr");qr.replaceChildren();try{const size=Math.max(180,Math.min(300,Math.floor(qr.clientWidth-40)));new root.QRCode(qr,{text:url,width:size,height:size,correctLevel:root.QRCode.CorrectLevel.M});}catch{}status("Scan the invitation on the Cue device, then press Connect.");},
    onRequest:(_,respond)=>{reply=respond;$("cue-test-request").hidden=false;status("Incoming test invitation.");},
    onOpen:()=>{$("cue-test-request").hidden=$("cue-test-invite").hidden=true;status("Data channel open · unsigned Cue diagnostic");trace("app-open");ready(true);},
    onMessage:raw=>{const data=decode(raw);if(!data){trace("app-invalid");return;}trace("app-receive",data.kind==="cue"?"cue":"chat");if(data.kind==="cue"){$("cue-test-indicator").textContent=data.value==="Reset"?"Standby":data.value;}log("Other: "+data.value);},
    onStatus:status,onClose:m=>{if(ticket===attempt)stop(m);}
  });link.start(remote);}catch(e){if(ticket===attempt)stop(e.message);}
}
function send(value){if(!link?.connected||!decode(value))return false;try{link.send(value);trace("app-send",CUES.has(value)?"cue":"chat");log("Me: "+value);return true;}catch{status("Test channel unavailable.");return false;}}
$("cue-test-host").onclick=()=>start();$("cue-test-stop").onclick=()=>stop();
$("cue-test-join").onsubmit=e=>{e.preventDefault();try{start(target($("cue-test-target").value,P));}catch(error){status(error.message);}};
$("cue-test-accept").onclick=()=>{const r=reply;reply=null;$("cue-test-request").hidden=true;r?.(true);};
$("cue-test-reject").onclick=()=>{const r=reply;reply=null;$("cue-test-request").hidden=true;r?.(false);};
$("cue-test-chat").onsubmit=e=>{e.preventDefault();const input=$("cue-test-message"),value=input.value.trim();if(CUES.has(value)){status("Use the separate cue buttons.");return;}if(send(value))input.value="";};
buttons.forEach(b=>b.onclick=()=>send(b.dataset.cueTest));
$("cue-test-copy").onclick=async()=>{try{await navigator.clipboard.writeText(own);status("Session ID copied.");}catch{status("Select and copy the ID displayed above.");}};
$("cue-test-debug").onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({schema:"mogwai-cue-test-v1",events},null,2)+"\n"],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="mogwai-cue-test.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
root.addEventListener("beforeunload",()=>stop());
})(globalThis);
