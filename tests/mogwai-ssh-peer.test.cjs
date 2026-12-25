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
