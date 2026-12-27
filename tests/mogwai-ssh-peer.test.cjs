const test=require("node:test");
const assert=require("node:assert/strict");
const peer=require("../app/tools/media-notes/ssh-peer.js");
const answer=JSON.stringify({schema:peer.schema,type:"answer",sdp:"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"});
test("only bounded data-channel answers",()=>{
  assert.equal(peer.parseAnswer(answer).type,"answer");
  assert.throws(()=>peer.parseAnswer(answer.replace("m=application","m=video")));
  assert.throws(()=>peer.parseAnswer(answer.replace("answer","offer")));
  assert.throws(()=>peer.parseAnswer(answer+" ".repeat(65536)));
});
test("explicit offer/answer and fixed synthetic response, not identity",async()=>{
  const sent=[],statuses=[];
  const dc={send:v=>sent.push(JSON.parse(v)),close(){}};
  const pc={createDataChannel:()=>dc,createOffer:async()=>({type:"offer",sdp:"test"}),
     setLocalDescription:async v=>pc.localDescription=v,iceGatheringState:"complete",
     setRemoteDescription:async v=>{pc.remoteDescription=v},close(){}};
  const p=peer.create({peerFactory:()=>pc,onStatus:s=>statuses.push(s)});
  assert.equal(JSON.parse(await p.offer()).type,"offer");
  await p.answer(answer);dc.onopen();await new Promise(setImmediate);
  assert.deepEqual(sent,[{schema:peer.schema,type:"transport-test"}]);
  dc.onmessage({data:JSON.stringify({schema:peer.schema,type:"transport-ok"})});await new Promise(setImmediate);
  assert.equal(p.phase,"ok");assert.match(statuses.at(-1),/not an authenticated identity/);
  p.stop();
});
test("MSIE answer selects the SHA-256 DTLS alternative before browser normalization",()=>{
  const msie=require("../app/tools/media-notes/msie.js");
  const line=(bits,byte)=>"a=fingerprint:sha-"+bits+" "+Array(bits/8).fill(byte).join(":");
  const sha256=line(256,"AB"),sha384=line(384,"CD"),sha512=line(512,"EF");
  const sdp=["v=0","m=application 9 UDP/DTLS/SCTP webrtc-datachannel",sha256,sha384,sha512,"a=setup:active",""].join("\r\n");
  const selected=peer.selectSha256Answer(sdp,msie);
  assert.equal(selected,["v=0","m=application 9 UDP/DTLS/SCTP webrtc-datachannel",sha256,"a=setup:active",""].join("\r\n"));
  assert.equal(msie.sdpFingerprint(selected),"ab".repeat(32));
  assert.throws(()=>peer.selectSha256Answer(sdp.replace(sha256,""),msie));
  assert.throws(()=>peer.selectSha256Answer(sdp+line(256,"11")+"\r\n",msie));
  assert.throws(()=>peer.selectSha256Answer(sdp.replace(sha384,"a=fingerprint:md5 AB"),msie));
});
test("browser only sees the SHA-256 transport alternative in MSIE mode",async()=>{
  const msie=require("../app/tools/media-notes/msie.js");
  const line=(bits,byte)=>"a=fingerprint:sha-"+bits+" "+Array(bits/8).fill(byte).join(":");
  const a=line(256,"11"),b=line(256,"22"),extra=line(512,"33");
  const dc={send(){},close(){}},pc={createDataChannel:()=>dc,createOffer:async()=>({type:"offer",sdp:a+"\r\n"}),setLocalDescription:async v=>pc.localDescription=v,iceGatheringState:"complete",setRemoteDescription:async v=>pc.remoteDescription=v,close(){}};
  const key=await msie.keyGenerate();
  const p=peer.create({peerFactory:()=>pc,msie,identity:{keyPair:key,trustedFingerprint:"msie:v0:"+"ab".repeat(32)}});
  try{
    await p.offer();const raw=JSON.stringify({schema:peer.schema,type:"answer",sdp:["v=0","m=application 9 UDP/DTLS/SCTP webrtc-datachannel",b,extra,""].join("\r\n")});
    await p.answer(raw);
    assert.equal(msie.sdpFingerprint(pc.remoteDescription.sdp),"22".repeat(32));
    assert.ok(!pc.remoteDescription.sdp.includes(extra));
    dc.onopen();await new Promise(setImmediate);await new Promise(setImmediate);
    assert.notEqual(p.phase,"closed");
  }finally{p.stop();}
});

test("linked request sends certificate only after pinned MSIE proof and requires returned address",async()=>{
 const msie=require("../app/tools/media-notes/msie.js"),client=await msie.keyGenerate(),server=await msie.keyGenerate();
 const serverPin=await msie.fingerprint(await msie.publicHex(server));
 const line=byte=>"a=fingerprint:sha-256 "+Array(32).fill(byte).join(":")+"\r\n";
 const a=line("11"),b=line("22"),sent=[];let hostnameResult=null;
 const dc={send:v=>sent.push(JSON.parse(v)),close(){}};
 const pc={createDataChannel:()=>dc,createOffer:async()=>({type:"offer",sdp:a}),setLocalDescription:async v=>pc.localDescription=v,iceGatheringState:"complete",setRemoteDescription:async v=>pc.remoteDescription=v,close(){}};
 const certificate={payload:{address:"LVuDpNCSSj6pQ7t9Pv6d6sUkLKoqDEVUnJ"}};
 const p=peer.create({peerFactory:()=>pc,msie,identity:{keyPair:client,trustedFingerprint:serverPin},cryptoIdentity:certificate,onHostname:(host,address)=>{hostnameResult=[host,address];}});
 const waitFor=async n=>{for(let i=0;i<100&&sent.length<n;i++)await new Promise(r=>setTimeout(r,2));assert.equal(sent.length,n);};
 try{
  await p.offer();await p.answer(JSON.stringify({schema:peer.schema,type:"answer",sdp:"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"+b}));dc.onopen();await waitFor(1);
  const remote=await msie.createSession({keyPair:server,role:"answerer",localFingerprint:"22".repeat(32),remoteFingerprint:"11".repeat(32),trustedFingerprint:await msie.fingerprint(await msie.publicHex(client))});
  assert.equal(sent[0].type,"IDENTITY");const challenge=await remote.receiveIdentity(sent[0]);dc.onmessage({data:JSON.stringify(remote.identity())});await waitFor(2);dc.onmessage({data:JSON.stringify(challenge)});await waitFor(3);
  const proof=await remote.receiveChallenge(sent[1]);assert.equal(await remote.receiveProof(sent[2]),true);dc.onmessage({data:JSON.stringify(proof)});await waitFor(4);
  assert.deepEqual(sent[3],{schema:peer.schema,type:"hostname",cryptoIdentity:certificate});
  dc.onmessage({data:JSON.stringify({schema:peer.schema,type:"hostname-result",hostname:"test",cryptoAddress:"wrong"})});await new Promise(setImmediate);assert.equal(p.phase,"closed");assert.equal(hostnameResult,null);
 }finally{p.stop();}
});

test("heartbeat stays on authenticated channel; rejects duplicate and never generates values locally",async()=>{
 const msie=require("../app/tools/media-notes/msie.js"),client=await msie.keyGenerate(),server=await msie.keyGenerate();
 const serverPin=await msie.fingerprint(await msie.publicHex(server));
 const line=byte=>"a=fingerprint:sha-256 "+Array(32).fill(byte).join(":")+"\r\n";
 const a=line("11"),b=line("22"),sent=[],beats=[];let visible=true;
 const dc={send:v=>sent.push(JSON.parse(v)),close(){}};
 const pc={createDataChannel:()=>dc,createOffer:async()=>({type:"offer",sdp:a}),setLocalDescription:async v=>pc.localDescription=v,iceGatheringState:"complete",setRemoteDescription:async v=>pc.remoteDescription=v,close(){}};
 assert.throws(()=>peer.create({peerFactory:()=>pc,heartbeat:true}));
 const p=peer.create({peerFactory:()=>pc,msie,identity:{keyPair:client,trustedFingerprint:serverPin},heartbeat:true,heartbeatTimeoutMs:200,heartbeatVisible:()=>visible,onHeartbeat:beat=>beats.push(beat)});
 const waitFor=async n=>{for(let i=0;i<100&&sent.length<n;i++)await new Promise(r=>setTimeout(r,2));assert.equal(sent.length,n);};
 try{
  await p.offer();await p.answer(JSON.stringify({schema:peer.schema,type:"answer",sdp:"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"+b}));dc.onopen();await waitFor(1);
  const remote=await msie.createSession({keyPair:server,role:"answerer",localFingerprint:"22".repeat(32),remoteFingerprint:"11".repeat(32),trustedFingerprint:await msie.fingerprint(await msie.publicHex(client))});
  const challenge=await remote.receiveIdentity(sent[0]);dc.onmessage({data:JSON.stringify(remote.identity())});await waitFor(2);dc.onmessage({data:JSON.stringify(challenge)});await waitFor(3);
  const proof=await remote.receiveChallenge(sent[1]);assert.equal(await remote.receiveProof(sent[2]),true);dc.onmessage({data:JSON.stringify(proof)});await waitFor(4);
  assert.deepEqual(sent[3],{schema:peer.schema,type:"heartbeat-live"});
  assert.deepEqual(beats,[]);
  const frame=(sequence,value)=>({schema:peer.schema,type:"heartbeat-result",sequence,value,generatedAt:1234567890});
  for(const [n,v] of [[1,123456],[2,7],[3,999999]]){dc.onmessage({data:JSON.stringify(frame(n,v))});await new Promise(setImmediate);}
  assert.deepEqual(beats.map(b=>b.value),[123456,7,999999]);assert.equal(p.phase,"heartbeat");assert.equal(sent.length,7);assert.deepEqual(sent.slice(4),[1,2,3].map(sequence=>({schema:peer.schema,type:"heartbeat-ack",sequence})));
  visible=false;p.refreshHeartbeatDeadline();await new Promise(r=>setTimeout(r,250));assert.equal(p.phase,"heartbeat");
  visible=true;p.refreshHeartbeatDeadline();assert(peer.validateHeartbeat(frame(61,42),60));
  dc.onmessage({data:JSON.stringify(frame(3,2))});await new Promise(setImmediate);assert.equal(p.phase,"closed");assert.equal(beats.length,3);
 }finally{p.stop();}
});

test("diagnostics require the negotiated authenticated heartbeat channel",async()=>{
 const msie=require("../app/tools/media-notes/msie.js"),client=await msie.keyGenerate(),server=await msie.keyGenerate();
 const serverPin=await msie.fingerprint(await msie.publicHex(server));
 const line=byte=>"a=fingerprint:sha-256 "+Array(32).fill(byte).join(":")+"\r\n";
 const a=line("11"),b=line("22"),sent=[],beats=[];let visible=true,ready=0,acks=[];
 const dc={readyState:"open",bufferedAmount:0,send:v=>sent.push(JSON.parse(v)),close(){}};
 const pc={createDataChannel:()=>dc,createOffer:async()=>({type:"offer",sdp:a}),setLocalDescription:async v=>pc.localDescription=v,iceGatheringState:"complete",setRemoteDescription:async v=>pc.remoteDescription=v,close(){}};
 assert.throws(()=>peer.create({peerFactory:()=>pc,heartbeat:true}));
 const p=peer.create({peerFactory:()=>pc,msie,identity:{keyPair:client,trustedFingerprint:serverPin},heartbeat:true,diagnostics:true,onDiagnosticReady:()=>ready++,onDiagnosticResult:v=>acks.push(v),heartbeatTimeoutMs:200,heartbeatVisible:()=>visible,onHeartbeat:beat=>beats.push(beat)});
 const waitFor=async n=>{for(let i=0;i<100&&sent.length<n;i++)await new Promise(r=>setTimeout(r,2));assert.equal(sent.length,n);};
 try{
  await p.offer();await p.answer(JSON.stringify({schema:peer.schema,type:"answer",sdp:"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"+b}));dc.onopen();await waitFor(1);
  const remote=await msie.createSession({keyPair:server,role:"answerer",localFingerprint:"22".repeat(32),remoteFingerprint:"11".repeat(32),trustedFingerprint:await msie.fingerprint(await msie.publicHex(client))});
  const challenge=await remote.receiveIdentity(sent[0]);dc.onmessage({data:JSON.stringify(remote.identity())});await waitFor(2);dc.onmessage({data:JSON.stringify(challenge)});await waitFor(3);
  const proof=await remote.receiveChallenge(sent[1]);assert.equal(await remote.receiveProof(sent[2]),true);dc.onmessage({data:JSON.stringify(proof)});await waitFor(4);
  assert.deepEqual(sent[3],{schema:peer.schema,type:"heartbeat-live-diagnostic"});
  const event={sequence:1,attempt:"1".repeat(32),pair:"2".repeat(16),role:"offerer",event:"ice",state:"failed",counts:Array(8).fill(0)};
  assert.equal(p.reportDiagnostic(event),false);
  dc.onmessage({data:JSON.stringify({schema:peer.schema,type:"diagnostic-ready"})});await new Promise(setImmediate);
  assert.equal(ready,1);assert.equal(p.reportDiagnostic(event),true);
  assert.deepEqual(sent.at(-1),{schema:peer.schema,type:"direct-diagnostic",...event});
  dc.onmessage({data:JSON.stringify({schema:peer.schema,type:"diagnostic-result",sequence:1,stored:true})});await new Promise(setImmediate);
  assert.equal(acks[0].stored,true);
  dc.onmessage({data:JSON.stringify({schema:peer.schema,type:"heartbeat-result",sequence:1,value:22,generatedAt:1234567890})});await new Promise(setImmediate);
  assert.equal(beats[0].value,22);assert.deepEqual(sent.at(-1),{schema:peer.schema,type:"heartbeat-ack",sequence:1});
 }finally{p.stop();}
});

test("join notice extension is exact, opt-in, short-lived and contains no remote IDs",()=>{
 const base={schema:peer.schema,type:"heartbeat-result",sequence:1,value:42,generatedAt:100};
 assert.equal(peer.validateHeartbeat(base,0),true);
 assert.equal(peer.validateHeartbeat(base,0,true),false);
 for(const until of [null,101,108]){
   const frame={...base,pendingJoinUntil:until};
   assert.equal(peer.validateHeartbeat(frame,0,false),false);
   assert.equal(peer.validateHeartbeat(frame,0,true),true);
 }
 for(const bad of [100,99,109,"108",true,{id:"secret"}]){
   assert.equal(peer.validateHeartbeat({...base,pendingJoinUntil:bad},0,true),false);
 }
 assert.equal(peer.validateHeartbeat({...base,pendingJoinUntil:108,peerId:"secret"},0,true),false);
});
test("notice feature negotiates only after pinned verification and ACKs normal sequence",async()=>{
 const msie=require("../app/tools/media-notes/msie.js"),client=await msie.keyGenerate(),server=await msie.keyGenerate();
 const serverPin=await msie.fingerprint(await msie.publicHex(server));
 const line=byte=>"a=fingerprint:sha-256 "+Array(32).fill(byte).join(":")+"\r\n";
 const a=line("11"),b=line("22"),sent=[],beats=[];
 const dc={send:v=>sent.push(JSON.parse(v)),close(){}};
 const pc={createDataChannel:()=>dc,createOffer:async()=>({type:"offer",sdp:a}),setLocalDescription:async v=>pc.localDescription=v,iceGatheringState:"complete",setRemoteDescription:async v=>pc.remoteDescription=v,close(){}};
 const p=peer.create({peerFactory:()=>pc,msie,identity:{keyPair:client,trustedFingerprint:serverPin},heartbeat:true,diagnostics:true,notices:true,onHeartbeat:v=>beats.push(v)});
 const waitFor=async n=>{for(let i=0;i<100&&sent.length<n;i++)await new Promise(r=>setTimeout(r,2));assert.equal(sent.length,n);};
 try{
  await p.offer();await p.answer(JSON.stringify({schema:peer.schema,type:"answer",sdp:"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"+b}));dc.onopen();await waitFor(1);
  const remote=await msie.createSession({keyPair:server,role:"answerer",localFingerprint:"22".repeat(32),remoteFingerprint:"11".repeat(32),trustedFingerprint:await msie.fingerprint(await msie.publicHex(client))});
  const challenge=await remote.receiveIdentity(sent[0]);dc.onmessage({data:JSON.stringify(remote.identity())});await waitFor(2);dc.onmessage({data:JSON.stringify(challenge)});await waitFor(3);
  assert(!sent.some(m=>m.type==="heartbeat-live-diagnostic-notice"));
  const proof=await remote.receiveChallenge(sent[1]);assert.equal(await remote.receiveProof(sent[2]),true);dc.onmessage({data:JSON.stringify(proof)});await waitFor(4);
  assert.deepEqual(sent[3],{schema:peer.schema,type:"heartbeat-live-diagnostic-notice"});
  const frame=(sequence,pendingJoinUntil)=>({schema:peer.schema,type:"heartbeat-result",sequence,value:7,generatedAt:100,pendingJoinUntil});
  for(const [n,until] of [[1,108],[2,null]]){dc.onmessage({data:JSON.stringify(frame(n,until))});await new Promise(setImmediate);}
  assert.deepEqual(beats.map(v=>v.pendingJoinUntil),[108,null]);
  assert.deepEqual(sent.slice(4),[1,2].map(sequence=>({schema:peer.schema,type:"heartbeat-ack",sequence})));
  dc.onmessage({data:JSON.stringify(frame(3,200))});await new Promise(setImmediate);assert.equal(p.phase,"closed");assert.equal(beats.length,2);
 }finally{p.stop();}
});
for(const [layout,media] of [[false,false],[true,false],[true,true]])test("authenticated cue, layout, and playback frames (layout="+layout+",media="+media+")", async()=>{
 const msie=require("../app/tools/media-notes/msie.js"),client=await msie.keyGenerate(),server=await msie.keyGenerate();
 const serverPin=await msie.fingerprint(await msie.publicHex(server));
 const line=byte=>"a=fingerprint:sha-256 "+Array(32).fill(byte).join(":")+"\r\n";
 const a=line("11"),b=line("22"),sent=[],states=[];
 const dc={readyState:"open",send:v=>sent.push(JSON.parse(v)),close(){}};
 const pc={createDataChannel:()=>dc,createOffer:async()=>({type:"offer",sdp:a}),setLocalDescription:async v=>pc.localDescription=v,iceGatheringState:"complete",setRemoteDescription:async v=>pc.remoteDescription=v,close(){}};
 const p=peer.create({peerFactory:()=>pc,msie,identity:{keyPair:client,trustedFingerprint:serverPin},heartbeat:true,cue:true,layout,media,onCue:v=>states.push(v)});
 const waitFor=async n=>{for(let i=0;i<100&&sent.length<n;i++)await new Promise(r=>setTimeout(r,2));assert.equal(sent.length,n);};
 try{
  assert.equal(p.sendCue("go"),false);assert.equal(p.sendLayout("full"),false);assert.equal(p.sendPlayback("pause","a".repeat(32)),false);
  await p.offer();await p.answer(JSON.stringify({schema:peer.schema,type:"answer",sdp:"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"+b}));dc.onopen();await waitFor(1);
  const remote=await msie.createSession({keyPair:server,role:"answerer",localFingerprint:"22".repeat(32),remoteFingerprint:"11".repeat(32),trustedFingerprint:await msie.fingerprint(await msie.publicHex(client))});
  const challenge=await remote.receiveIdentity(sent[0]);dc.onmessage({data:JSON.stringify(remote.identity())});await waitFor(2);dc.onmessage({data:JSON.stringify(challenge)});await waitFor(3);
  const proof=await remote.receiveChallenge(sent[1]);assert.equal(await remote.receiveProof(sent[2]),true);dc.onmessage({data:JSON.stringify(proof)});await waitFor(4);
  assert.deepEqual(sent[3],{schema:peer.schema,type:media?"heartbeat-live-media":layout?"heartbeat-live-cue-layout":"heartbeat-live-cue"});assert.equal(p.sendCue("go"),false);
  const state={schema:peer.schema,type:"cue-state",paired:true,cue:"standby",...(layout?{pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0}:{}),...(media?{mediaRole:"controller",mediaEpoch:"b".repeat(32),mediaReady:true,playbackState:"playing",playbackSequence:0,playbackCommand:null}:{})};
  dc.onmessage({data:JSON.stringify(state)});await new Promise(setImmediate);assert.deepEqual(states,[state]);
  assert.equal(p.sendCue("record"),false);assert.equal(p.sendCue("go"),true);
  assert.deepEqual(sent.at(-1),{schema:peer.schema,type:"cue-set",cue:"go"});
  assert.equal(p.sendLayout("arbitrary"),false);assert.equal(p.sendLayout("full"),layout);if(layout)assert.deepEqual(sent.at(-1),{schema:peer.schema,type:"cue-layout",layout:"full"});
  assert.equal(p.sendPlayback("pause","b".repeat(32)),media);if(media)assert.deepEqual(sent.at(-1),{schema:peer.schema,type:"media-command",epoch:"b".repeat(32),command:"pause"});
  assert.equal(p.reportPlayback("invalid",null),false);assert.equal(p.sendPlayback("play","invalid"),false);
  dc.onmessage({data:JSON.stringify({...state,paired:false,...(layout?{pairEpoch:null}:{}),...(media?{mediaRole:"none",mediaEpoch:null,mediaReady:false,playbackState:"unavailable"}:{})})});await new Promise(setImmediate);assert.equal(p.sendCue("go"),false);assert.equal(p.sendLayout("full"),false);
  dc.onmessage({data:JSON.stringify({...state,extra:"x"})});await new Promise(setImmediate);assert.equal(p.phase,"closed");
 }finally{p.stop();}
});
