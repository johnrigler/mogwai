const test=require("node:test"),assert=require("node:assert/strict");
const {readFileSync}=require("node:fs"),{EventEmitter}=require("node:events");
const P=require("../app/tools/media-notes/peer-link.js"),C=require("../app/tools/media-notes/pairing-core.js"),M=require("../app/tools/media-notes/media-notes.js");
const A="a".repeat(32),B="b".repeat(32),R="c".repeat(32),S="d".repeat(32),V="3KBjOJaS_6g",base="https://example.org/ipfs/bafy/app/tools/media-notes/?v="+V;
const makeCrypto=byte=>({getRandomValues:buf=>buf.fill(byte)});

test("one QR link contains a random session ID and strips video/query; accepts only same app invitation",()=>{
 const id=P.random(makeCrypto(170));assert.equal(id,A);
 const link=P.invite(base,id);assert.equal(link,"https://example.org/ipfs/bafy/app/tools/media-notes/#connect="+A);
 assert.equal(P.fromLocation(link),A);assert.equal(P.fromInput(link,base),A);assert.equal(P.fromInput(A,base),A);
 assert.throws(()=>P.fromInput("https://evil.example/#connect="+A,base));
 assert.throws(()=>P.fromInput("https://example.org/other/#connect="+A,base));
 assert.throws(()=>P.fromLocation(base+"#connect=abc"));
});
class Conn extends EventEmitter{
 constructor(peer){super();this.peer=peer;this.label="mogwai-watch-v1";this.open=false;this.sent=[];}
 send(data){this.sent.push(data);}
 close(){this.open=false;this.emit("close");}
}
class Peer extends EventEmitter{
 constructor(id){super();this.id=id;}
 connect(target,opts){this.opts=opts;return this.outgoing=new Conn(target);}
 destroy(){this.emit("close");}
}
test("incoming WebRTC data is blocked until the local host accepts, then two-way messages pass",()=>{
 let peer,reply,opened=0,received=[];
 const channel=P.create({crypto:makeCrypto(170),peerFactory:id=>peer=new Peer(id),onRequest:(id,cb)=>{assert.equal(id,B);reply=cb;},onOpen:()=>opened++,onMessage:x=>received.push(x)});
 assert.equal(channel.start(),A);peer.emit("open",A);
 const incoming=new Conn(B);peer.emit("connection",incoming);incoming.open=true;incoming.emit("open");
 incoming.emit("data","untrusted");assert.deepEqual(received,[]);assert.equal(opened,0);assert.throws(()=>channel.send("no"));
 reply(true);assert.equal(opened,1);incoming.emit("data","hello");channel.send("reply");
 assert.deepEqual(received,["hello"]);assert.deepEqual(incoming.sent,["reply"]);
 channel.stop();incoming.emit("data","late");assert.deepEqual(received,["hello"]);assert.equal(channel.connected,false);
});
test("controller initiates connection to one QR peer and rejects unrelated incoming peers",()=>{
 let peer,opened=0;
 const channel=P.create({crypto:makeCrypto(187),peerFactory:id=>peer=new Peer(id),onOpen:()=>opened++});
 channel.start(A);peer.emit("open",B);assert.equal(peer.outgoing.peer,A);assert.equal(peer.opts.reliable,true);
 const intruder=new Conn(R);intruder.open=true;peer.emit("connection",intruder);assert.equal(intruder.open,false);
 peer.outgoing.open=true;peer.outgoing.emit("open");assert.equal(opened,1);
 channel.send("hi");assert.deepEqual(peer.outgoing.sent,["hi"]);
});
test("typed messages reject invented timestamps, malformed IDs, and other commands",()=>{
 assert.equal(C.decode(C.encode("react",{id:R,videoId:V,reaction:"?"})).reaction,"?");
 assert.equal(C.decode(JSON.stringify({v:1,type:"react",id:R,videoId:V,reaction:"?",seconds:50})),null);
 assert.equal(C.decode(JSON.stringify({v:1,type:"exec",code:"foo"})),null);
 assert.equal(C.decode(JSON.stringify({v:1,type:"chat",text:"x".repeat(501)})),null);
 assert.equal(C.decode(C.encode("state",{videoId:null,seconds:null,playerState:null})).videoId,null);
});
test("phone taps append the same Fiona entries, stamped by host playback; retry is idempotent",()=>{
 let sec=95,lines=[],persisted=true;
 const media={snapshot:()=>({videoId:V,seconds:sec,playerState:1}),capture:(reaction,id,start)=>{
   lines.push(M.timed(id,sec,reaction,start));return {videoId:id,seconds:sec,start,saved:persisted};
 }};
 const host=C.host(media);
 const mark={v:1,type:"react",id:R,videoId:V,reaction:"?"};
 const first=host.reply(mark);assert.deepEqual(first,{type:"ack",id:R,videoId:V,seconds:95,start:null,reaction:"?",saved:true});
 sec=111;assert.deepEqual(host.reply(mark),first);assert.deepEqual(lines,["Y:"+V+":95::?"]);
 const range=host.reply({type:"range",id:S,videoId:V});assert.equal(range.seconds,111);
 sec=132;persisted=false;const second=host.reply({type:"react",id:A,videoId:V,reaction:"!"});
 assert.equal(second.saved,false);assert.equal(second.start,111);assert.equal(second.seconds,132);assert.equal(lines[1],"Y:"+V+":111:132:!");
 assert.match(M.format("2026-W52",lines),/111:132:!/);
 assert.equal(host.reply({type:"react",id:B,videoId:"12345678901",reaction:"+"}).type,"reject");
});
test("actual Media Notes app uses local draft bridge and caches all new pairing assets",()=>{
 const read=path=>readFileSync(require("node:path").join(__dirname,"..",path),"utf8");
 const html=read("app/tools/media-notes/index.html"),source=read("app/tools/media-notes/media-notes.js"),pair=read("app/tools/media-notes/pairing.js"),sw=read("app/sw.js"),pages=read(".github/workflows/mogwai-pages.yml");
 assert.match(html,/id="pair-start"/);assert.match(html,/id="media-controller" hidden/);
 assert.equal((html.match(/data-remote-reaction=/g)||[]).length,3);
 assert.match(source,/MogwaiMediaNotes = Object.freeze\(\{snapshot,capture/);
 assert.match(source,/const saved = add\(\[line\]/);
 assert.match(pair,/host=C.host\(media\)/);
 for(const path of ["peer-link.js","pairing-core.js","pairing.js","pairing.css","qrcode.min.js"]){
   assert.match(sw,new RegExp("tools/media-notes/"+path.replace(".","\\.")));
   assert.ok(pages.includes("app/tools/media-notes/"+path));
 }
});
test("an accepted invitation is not paired until the data channel opens; timeout clears the stalled connection",()=>{
 let peer,reply,opened=0,reason="",status=[],timers=new Map(),n=0;
 const channel=P.create({crypto:makeCrypto(170),peerFactory:id=>peer=new Peer(id),
   setTimer:(fn,ms)=>{const key=++n;timers.set(key,{fn,ms});return key;},clearTimer:key=>timers.delete(key),
   onRequest:(_id,cb)=>reply=cb,onOpen:()=>opened++,onClose:m=>reason=m,onStatus:m=>status.push(m)});
 channel.start();peer.emit("open",A);const incoming=new Conn(B);peer.emit("connection",incoming);
 assert.equal([...timers.values()][0].ms,60000);
 reply(true);assert.equal(opened,0);assert.equal(channel.connected,false);
 assert.match(status.at(-1),/Accepted.*data channel/);
 const timer=[...timers.values()][0];assert.equal(timer.ms,25000);
 assert.throws(()=>channel.send("not yet"));
 timer.fn();assert.match(reason,/did not open/);assert.equal(channel.connected,false);
 incoming.open=true;incoming.emit("open");assert.equal(opened,0);
});
test("approved incoming handshake can complete after asynchronous open; hello acknowledgement is typed",()=>{
 let peer,reply,opened=0,timers=new Map(),n=0;
 const channel=P.create({crypto:makeCrypto(170),peerFactory:id=>peer=new Peer(id),
   setTimer:(fn,ms)=>{const k=++n;timers.set(k,{fn,ms});return k;},clearTimer:k=>timers.delete(k),
   onRequest:(_id,cb)=>reply=cb,onOpen:()=>opened++});
 channel.start();peer.emit("open",A);const incoming=new Conn(B);peer.emit("connection",incoming);
 reply(true);incoming.open=true;incoming.emit("open");assert.equal(opened,1);assert.equal(timers.size,0);
 assert.equal(C.decode(C.encode("hello-ack")).type,"hello-ack");
 assert.equal(C.decode('{"v":1,"type":"hello-ack","extra":1}'),null);
 channel.stop();
});

test("Recorder controller waits through host approval and transport setup without shortening the ordinary Media Notes timeout",()=>{
 let peer,opened=0,timers=new Map(),n=0;
 const channel=P.create({crypto:makeCrypto(187),peerFactory:id=>peer=new Peer(id),channelWaitMs:45000,offerWaitMs:60000,outgoingWaitMs:120000,
  setTimer:(fn,ms)=>{const k=++n;timers.set(k,{fn,ms});return k;},clearTimer:k=>timers.delete(k),onOpen:()=>opened++});
 channel.start(A);peer.emit("open",B);
 assert.equal([...timers.values()][0].ms,120000);
 peer.outgoing.open=true;peer.outgoing.emit("open");
 assert.equal(opened,1);assert.equal(timers.size,0);channel.stop();
 let incomingReply;
 const inbound=P.create({crypto:makeCrypto(170),peerFactory:id=>peer=new Peer(id),channelWaitMs:45000,offerWaitMs:60000,outgoingWaitMs:120000,
  setTimer:(fn,ms)=>{const k=++n;timers.set(k,{fn,ms});return k;},clearTimer:k=>timers.delete(k),onRequest:(_,cb)=>incomingReply=cb});
 inbound.start();peer.emit("open",A);peer.emit("connection",new Conn(B));assert.equal([...timers.values()][0].ms,60000);
 incomingReply(true);assert.equal([...timers.values()][0].ms,45000);inbound.stop();
});

test("aggregate network failure ends a stalled pairing even when ICE is only disconnected",()=>{
 let peer,reply,opened=0,reason="",trace=[],timers=new Map(),n=0;
 const ch=P.create({crypto:makeCrypto(170),peerFactory:id=>peer=new Peer(id),
  setTimer:(fn,ms)=>{const k=++n;timers.set(k,{fn,ms});return k;},clearTimer:k=>timers.delete(k),
  onRequest:(_,cb)=>reply=cb,onOpen:()=>opened++,onClose:m=>reason=m,onTrace:(...x)=>trace.push(x)});
 ch.start();peer.emit("open",A);
 const incoming=new Conn(B),pc=Object.assign(new EventTarget(),{iceConnectionState:"new",iceGatheringState:"gathering",connectionState:"new"});
 incoming.peerConnection=pc;peer.emit("connection",incoming);reply(true);
 const event=(type,fields)=>pc.dispatchEvent(Object.assign(new Event(type),fields));
 event("icecandidate",{candidate:{type:"host",candidate:"sensitive candidate"}});
 event("icecandidate",{candidate:{type:"host",candidate:"different sensitive candidate"}});
 event("icecandidate",{candidate:{type:"relay",candidate:"secret relay address"}});
 event("icecandidateerror",{errorCode:701,url:"private URL",address:"private IP"});
 event("icecandidateerror",{errorCode:"evil",url:"secret"});
 event("icecandidate",{candidate:null});
 pc.iceConnectionState="disconnected";event("iceconnectionstatechange",{});
 pc.connectionState="failed";event("connectionstatechange",{});
 assert.match(reason,/network negotiation failed/);assert.equal(ch.connected,false);assert.equal(timers.size,0);
 assert.equal(opened,0);assert.deepEqual(trace.filter(x=>x[0].startsWith("ice-candidate")),[
  ["ice-candidate-type","host"],["ice-candidate-type","relay"],["ice-candidate-error","701"],["ice-candidate-type","complete"]
 ]);
 assert.doesNotMatch(JSON.stringify(trace),/sensitive|secret|private|evil/);
 incoming.open=true;incoming.emit("open");assert.equal(opened,0);ch.stop();
});

test("Cue compatibility runs only inside the explicitly separate transport; signed channels reject unsigned Cue labels",()=>{
 let peer,reply,opened=0,received=[];
 const make=(factory,opts={})=>factory({crypto:makeCrypto(170),peerFactory:id=>peer=new Peer(id),onRequest:(_,cb)=>reply=cb,onOpen:()=>opened++,onMessage:m=>received.push(m),...opts});
 let ch=make(P.create);
 ch.start();peer.emit("open",A);
 const legacy=new Conn(B);legacy.label="dc_z93b-A_B";peer.emit("connection",legacy);
 const diagnostic=new Conn(R);diagnostic.label="mogwai-cue-test-v1";peer.emit("connection",diagnostic);
 assert.equal(reply,undefined);assert.equal(opened,0);ch.stop();
 ch=make(P.createCueTest);ch.start();peer.emit("open",A);
 const ordinary=new Conn(R);peer.emit("connection",ordinary);assert.equal(reply,undefined);
 const incoming=new Conn(B);incoming.label="dc_z93b-A_B";peer.emit("connection",incoming);
 incoming.open=true;incoming.emit("open");incoming.emit("data","Go");assert.equal(opened,0);assert.deepEqual(received,[]);
 reply(true);assert.equal(opened,1);incoming.emit("data","Go");ch.send("hello");assert.deepEqual(received,["Go"]);assert.deepEqual(incoming.sent,["hello"]);ch.stop();
 // A Cue client accepts the explicit label and uses bare strings.
 ch=make(P.createCueTest);ch.start(B);peer.emit("open",A);assert.equal(peer.opts.label,"mogwai-cue-test-v1");assert.equal(peer.opts.reliable,true);
 // The mock Conn starts with ordinary label; represent actual PeerJS matching outgoing option.
 ch.stop();
 const realish=make(P.createCueTest,{peerFactory:id=>{peer=new Peer(id);peer.connect=(target,opts)=>{peer.opts=opts;const c=new Conn(target);c.label=opts.label;return peer.outgoing=c;};return peer;}});
 realish.start(B);peer.emit("open",A);peer.outgoing.open=true;peer.outgoing.emit("open");realish.send("Reset");assert.deepEqual(peer.outgoing.sent,["Reset"]);realish.stop();
});

test("Cue invitation parser accepts the published fork only; string protocol and deployment are bounded",()=>{
 const T=require("../app/tools/media-notes/cue-test.js"),url=T.invitation(A,P);
 assert.equal(url,"https://johnrigler.github.io/Peer-to-Peer-Cue-System/peer.html?connect="+A);
 assert.equal(T.target(url,P),A);assert.equal(T.target(A,P),A);
 for(const bad of ["https://evil.example/Peer-to-Peer-Cue-System/peer.html?connect="+A,url+"&connect="+B,url+"#x","javascript:alert(1)"])assert.throws(()=>T.target(bad,P));
 assert.deepEqual(T.decode("Go"),{kind:"cue",value:"Go"});assert.deepEqual(T.decode("hello"),{kind:"text",value:"hello"});assert.equal(T.decode({type:"execute"}),null);assert.equal(T.decode("a".repeat(501)),null);
 const read=p=>readFileSync(require("node:path").join(__dirname,"..",p),"utf8");
 for(const p of ["app/sw.js",".github/workflows/mogwai-pages.yml","app/tools/media-notes/index.html"])assert.match(read(p),/cue-test\.js/);
 assert.match(read("app/tools/media-notes/index.html"),/id="cue-transport-test"/);
 assert.doesNotMatch(read("app/tools/media-notes/cue-test.js"),/MogwaiDialogue|MogwaiMSIE|MogwaiCameraSession|MogwaiMediaNotes|FileProxy|localStorage/);
});
