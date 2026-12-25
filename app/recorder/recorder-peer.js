(function(){
"use strict";
const $=id=>document.getElementById(id),P=window.MogwaiPeer,Q=window.MogwaiQR,D=window.MogwaiDialogue,M=window.MogwaiMSIE,preview=window.MogwaiRecorderPreview;
const controls=[...document.querySelectorAll("[data-record-control]")],text=(id,s)=>{$(id).textContent=s;},HELLO="mogwai-recorder-hello-v1",ACK="mogwai-recorder-ack-v1";
let link=null,dialogue=null,creating=null,queue=Promise.resolve(),generation=0,role=null,transport=null,inbound=false,verified=false,remoteState="",remotePermission=false,remoteSeq=0,stateSeq=0,packetCount=0,reply=null,proofTimer=null,helloTimer=null,scriptPromise=null,downloadUrl=null;
const traceEvents=[];
function trace(event,detail){const row={at:new Date().toISOString(),event,...(detail?{detail}: {})};if(traceEvents.length>=100)traceEvents.shift();traceEvents.push(row);const output=$("remote-trace");if(output)output.textContent=traceEvents.map(x=>x.at.slice(11,23)+" "+x.event+(x.detail?" · "+x.detail:"")).join("\n");}
function transportTrace(event,detail){const safe=new Set(["new","checking","connected","completed","disconnected","failed","closed","gathering","complete","connecting","stable","unknown","browser-unavailable","browser-incompatible","invalid-id","invalid-key","network","peer-unavailable","ssl-unavailable","server-error","socket-error","socket-closed","unavailable-id","webrtc"]);const iceDetail=event==="ice-candidate-type"&&["host","srflx","prflx","relay","complete"].includes(detail)||event==="ice-candidate-error"&&typeof detail==="string"&&/^(?:[3-6][0-9]{2}|701)$/.test(detail);trace(event,safe.has(detail)||iceDetail?detail:undefined);}
function retryHello(ticket){clearTimeout(helloTimer);if(ticket!==generation||creating||!link)return;try{link.send(HELLO);trace("hello-sent");}catch{trace("hello-send-failed");}helloTimer=setTimeout(()=>retryHello(ticket),1000);}
const sendState=()=>{if(role==="host"&&dialogue?.verified)dialogue.send("recorder-state",{state:camera.state,enabled:camera.enabled,seq:++stateSeq}).catch(()=>{});};
const camera=window.MogwaiCameraSession.create({
 capture:constraints=>navigator.mediaDevices.getUserMedia(constraints),
 makeRecorder:stream=>{const type=["video/webm;codecs=vp8,opus","video/webm","video/mp4"].find(t=>MediaRecorder.isTypeSupported(t));return new MediaRecorder(stream,type?{mimeType:type}:{});},
 preview:preview.show,releasePreview:preview.clear,
 save:blob=>{if(downloadUrl)URL.revokeObjectURL(downloadUrl);downloadUrl=URL.createObjectURL(blob);const a=$("remote-camera-download");a.href=downloadUrl;a.download="mogwai_camera_"+new Date().toISOString().replace(/[:.]/g,"-")+(blob.type.includes("mp4")?".mp4":".webm");a.hidden=false;},
 onState:s=>{text("remote-camera-state",s);if(["idle","ready","error","finalizing"].includes(s))$("remote-camera-enable").checked=false;render();sendState();},
 onError:e=>text("remote-camera-state","Error: "+e.message)
});
window.MogwaiRemoteRecorder={busy:()=>!["idle","ready","error"].includes(camera.state)};
function render(){
 const state=camera.state,active=window.MogwaiRemoteRecorder.busy();
 $("remote-camera-arm").disabled=active||preview.screenBusy()||!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder;
 $("remote-camera-disarm").disabled=!["arming","armed","recording","paused"].includes(state);
 $("remote-camera-start").disabled=state!=="armed";$("remote-camera-pause").disabled=state!=="recording";$("remote-camera-resume").disabled=state!=="paused";
 $("remote-camera-enable").disabled=role!=="host"||!verified||!["armed","recording","paused"].includes(state);
 if(active)$("start").disabled=true;else if(!preview.screenBusy()&&navigator.mediaDevices?.getDisplayMedia&&window.MediaRecorder)$("start").disabled=false;
 const allowed={start:remoteState==="armed",pause:remoteState==="recording",resume:remoteState==="paused",stop:["armed","recording","paused"].includes(remoteState),dock:["armed","recording","paused"].includes(remoteState),expand:["armed","recording","paused"].includes(remoteState)};
 controls.forEach(b=>b.disabled=role!=="controller"||!verified||!remotePermission||!allowed[b.dataset.recordControl]);
 $("remote-disconnect").disabled=!role;
 $("remote-scan").disabled=active||preview.screenBusy();
}
function disconnect(message="Not paired"){generation++;clearTimeout(proofTimer);clearTimeout(helloTimer);if(role)trace("disconnected");dialogue?.close();dialogue=creating=null;link?.stop();link=null;verified=false;remoteState="";remotePermission=false;remoteSeq=stateSeq=packetCount=0;reply=null;role=null;transport=null;queue=Promise.resolve();camera.disconnect();$("remote-camera-enable").checked=false;$("remote-request").hidden=$("remote-invite").hidden=true;text("remote-proof",message);text("remote-peer-state","");render();}
function loadPeer(){if(window.Peer)return Promise.resolve();if(!scriptPromise)scriptPromise=new Promise((resolve,reject)=>{const s=document.createElement("script"),timer=setTimeout(()=>{s.remove();reject(Error("Signaling load timeout"));},15000);s.src="https://unpkg.com/peerjs@1.5.0/dist/peerjs.min.js";s.crossOrigin="anonymous";s.onload=()=>{clearTimeout(timer);window.Peer?resolve():reject(Error("PeerJS unavailable"));};s.onerror=()=>{clearTimeout(timer);reject(Error("Signaling load failed"));};document.head.append(s);}).catch(e=>{scriptPromise=null;throw e;});return scriptPromise;}
function publishPermission(){sendState();}
function armProofTimeout(ticket,ms){clearTimeout(proofTimer);proofTimer=setTimeout(()=>{if(ticket===generation&&!verified){trace("proof-timeout");disconnect("Data channel opened, but device verification timed out. Pair again.");}},ms);}
function beginProof(ticket){if(creating||ticket!==generation)return;clearTimeout(helloTimer);armProofTimeout(ticket,30000);trace("proof-start");creating=(async()=>{
 const keyPair=await M.loadOrCreateKey();if(ticket!==generation)throw Error("Connection changed");
 const localFingerprint=M.sdpFingerprint(transport.localDescription?.sdp),remoteFingerprint=M.sdpFingerprint(transport.remoteDescription?.sdp);
 const instance=await D.create({MSIE:M,keyPair,role:inbound?"answerer":"offerer",localFingerprint,remoteFingerprint,mode:"recorder",send:raw=>{if(ticket!==generation||!link)throw Error("Disconnected");link.send(raw);},
 onVerified:fingerprint=>{if(ticket!==generation)return;verified=true;clearTimeout(proofTimer);trace("proof-verified");text("remote-proof","Verified device "+fingerprint);render();sendState();},
 onMessage:async payload=>{if(ticket!==generation)return;
 if(role==="controller"){if(payload.kind==="recorder-state"&&payload.body.seq>remoteSeq){remoteSeq=payload.body.seq;remoteState=payload.body.state;remotePermission=payload.body.enabled;text("remote-peer-state","Recorder: "+remoteState+(remotePermission?" · control enabled":" · control disabled"));}render();return;}
 if(payload.kind!=="recorder-control")return;
 if(camera.enabled&&["dock","expand"].includes(payload.body))preview.dock(payload.body==="dock");else camera.command(payload.body,{remote:true});sendState();}});
 if(ticket!==generation){instance.close();return;}dialogue=instance;instance.start();
 })();creating.catch(e=>{if(ticket===generation){trace("proof-failed");disconnect("Device proof failed: "+e.message);}});}
async function pair(next,target=""){disconnect();traceEvents.length=0;trace("pair-start",next);role=next;const ticket=++generation;render();text("remote-proof","Opening signaling…");try{await loadPeer();if(ticket!==generation)return;
 link=P.create({sessionId:P.random(),channelWaitMs:45000,offerWaitMs:60000,outgoingWaitMs:120000,onTrace:transportTrace,peerFactory:id=>new Peer(id,{debug:1}),
 onReady:id=>{if(next==="host"){const code=Q.recorderCode(id),url=P.invite(location.href,id);$("remote-invite-code").textContent=code;$("remote-invite-link").href=url;$("remote-invite").hidden=false;$("remote-qr").replaceChildren();try{new QRCode($("remote-qr"),{text:code,width:300,height:300,correctLevel:QRCode.CorrectLevel.M});}catch{}text("remote-proof","Scan invitation with your other device.");}},
 onRequest:(_id,r)=>{reply=r;$("remote-request").hidden=false;text("remote-proof","Incoming invitation. Accept only your own device.");},
 onOpen:(_id,isInbound,t)=>{transport=t;inbound=isInbound;$("remote-request").hidden=$("remote-invite").hidden=true;trace("app-channel-open");text("remote-proof",next==="host"?"Data channel open. Confirming controller…":"Data channel open. Waiting for recorder approval…");armProofTimeout(ticket,next==="host"?30000:110000);if(next==="host")retryHello(ticket);},
 onMessage:raw=>{if(ticket!==generation)return;if(next==="controller"&&raw===HELLO){try{link.send(ACK);trace("hello-ack-sent");beginProof(ticket);}catch{trace("hello-ack-failed");}return;}if(next==="host"&&raw===ACK){trace("hello-ack-received");beginProof(ticket);return;}
 if(!D.decode(raw)||!creating)return;if(++packetCount>2050){disconnect("Recorder packet limit reached. Pair again.");return;}queue=queue.then(async()=>{await creating;if(ticket===generation&&dialogue)await dialogue.receive(raw);}).catch(()=>{if(ticket===generation)disconnect("Invalid signed recorder packet. Pair again.");});},
 onClose:message=>{if(ticket===generation){trace("transport-ended");disconnect(message);}},onStatus:m=>{if(!verified)text("remote-proof",m);}
 });link.start(target);}catch(e){if(ticket===generation)disconnect(e.message);}}
$("remote-camera-arm").onclick=()=>camera.arm({audio:$("remote-camera-mic").checked});
$("remote-camera-disarm").onclick=()=>{camera.stop();publishPermission();};
for(const a of ["start","pause","resume"])$("remote-camera-"+a).onclick=()=>camera.command(a);
$("remote-camera-enable").onchange=()=>{camera.setEnabled($("remote-camera-enable").checked&&verified&&role==="host");$("remote-camera-enable").checked=camera.enabled;publishPermission();};
$("remote-host").onclick=()=>{$("remote-join-form").hidden=true;pair("host");};
$("remote-join").onclick=()=>{$("remote-join-form").hidden=false;};
$("remote-connect").onclick=()=>{try{pair("controller",Q.recorderId($("remote-target").value,true)||P.fromInput($("remote-target").value,location.href));}catch(e){text("remote-proof",e.message);}};
$("remote-accept").onclick=()=>{const r=reply;reply=null;$("remote-request").hidden=true;r?.(true);};$("remote-reject").onclick=()=>{const r=reply;reply=null;$("remote-request").hidden=true;r?.(false);};
$("remote-disconnect").onclick=()=>disconnect();
$("remote-trace-download").onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({schema:"mogwai-recorder-debug-v1",events:traceEvents},null,2)+"\n"],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="mogwai-recorder-debug.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
controls.forEach(b=>b.onclick=()=>{if(verified&&remotePermission&&role==="controller")dialogue.send("recorder-control",b.dataset.recordControl).catch(e=>text("remote-proof",e.message));});
window.MogwaiRecorderPairFromQR=id=>{if(window.MogwaiRemoteRecorder.busy()||preview.screenBusy()){text("remote-proof","Stop recording before changing devices.");return;}try{P.id(id);$("remote-join-form").hidden=false;$("remote-target").value=id;pair("controller",id);}catch(e){text("remote-proof",e.message);}};
window.addEventListener("beforeunload",()=>{disconnect();camera.stop();if(downloadUrl)URL.revokeObjectURL(downloadUrl);});
setInterval(render,500);render();try{const target=P.fromLocation(location.href);if(target){$("remote-join-form").hidden=false;$("remote-target").value=target;pair("controller",target);}}catch{}
})();
