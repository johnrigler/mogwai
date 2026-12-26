"use strict";
const assert=require("node:assert/strict"),test=require("node:test");
const MSIE=require("../app/tools/media-notes/msie.js");
const RV=require("../app/tools/media-notes/rendezvous.js");
const pub=key=>MSIE.publicHex(key);
const SDP=n=>"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 "+Array(32).fill(n).join(":")+"\r\n";
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f,ms=1500){let stop=Date.now()+ms;while(!f()){if(Date.now()>stop)throw Error("Timed out");await wait(5);}}
function fakePeers(){
  let a,b,ac,bc;
  const channel=()=>({label:RV.SCHEMA,readyState:"connecting",close(){this.readyState="closed";queueMicrotask(()=>this.onclose?.());},
    send(raw){const other=this===ac?bc:ac;queueMicrotask(()=>{if(other.readyState==="open")other.onmessage?.({data:raw});});}});
  function factory(){
    const pc={iceGatheringState:"complete",iceConnectionState:"connected",connectionState:"connected",
      createDataChannel(){a=this;ac=channel();return ac;},
      async createOffer(){return {type:"offer",sdp:SDP("11")};},
      async createAnswer(){return {type:"answer",sdp:SDP("22")};},
      async setLocalDescription(d){this.localDescription=d;},
      async setRemoteDescription(d){
        this.remoteDescription=d;
        if(d.type==="offer"){b=this;bc=channel();this.ondatachannel({channel:bc});}
        else{
          ac.readyState=bc.readyState="open";
          queueMicrotask(()=>{ac.onopen?.();bc.onopen?.();});
        }
      },
      close(){const own=this===a?ac:bc,other=this===a?bc:ac;for(let c of [own,other])if(c&&c.readyState!=="closed")c.close();}
    };return pc;
  }
  return factory;
}
async function broker({rotatePeerId=false}={}){
  const host=await MSIE.keyGenerate(),hostPub=await pub(host),pin=await MSIE.fingerprint(hostPub),joins=new Map(),signals=new Map();
  let online=true,requests=0,pair="e".repeat(64),rotated=false;
  const fetcher=async(_url,opt)=>{
    if(!online)throw Error("Broker gone");
    requests++;
    const msg=JSON.parse(opt.body);assert(await MSIE.verifyAttestation(msg,hostPub,RV.REQUEST));
    const p=JSON.parse(msg.payload),client=msg.publicKey;
    if(p.op==="join")joins.set(client,p.join);
    else assert.equal(joins.get(client),p.join);
    const result={requestId:msg.id,join:p.join};
    if(p.op==="leave"){joins.delete(client);signals.clear();result.state="left";}
    else if(joins.size===1)result.state="waiting";
    else{
      const peer=[...joins.keys()].find(x=>x!==client);
      if(["offer","answer","peerjs-id"].includes(p.op)){
        assert.equal(p.peer,peer);
        if(p.pair!==pair)return {ok:false,status:403};
        if(p.op==="peerjs-id"&&rotatePeerId&&!rotated){rotated=true;pair="f".repeat(64);signals.clear();}
        else signals.set(client,msg);
      }
      Object.assign(result,{state:"paired",pair,peerPublicKey:peer,role:client<peer?"offerer":"answerer",signal:signals.get(peer)||null});
    }
    const signed=await MSIE.attest(host,client,RV.REPLY,JSON.stringify(result));
    return {ok:true,text:async()=>JSON.stringify(signed)};
  };
  return {fetcher,signaling:{RIGLER_URL:"https://test.invalid",RIGLER_PIN:pin,serverIdentity:async()=>hostPub},hostPub,
    stopBroker(){online=false;},count(){return requests;},rotated(){return rotated;}};
}
test("actual signed introduction and both roles produce independent peer heartbeats",async()=>{
  const b=await broker(),keys=await Promise.all([MSIE.keyGenerate(),MSIE.keyGenerate()]),factory=fakePeers();
  const received=[[],[]],peers=[],statuses=[[],[]],configs=[],routes=[[],[]];
  try{
    for(let i=0;i<2;i++){
      let c=RV.create({msie:{...MSIE,loadOrCreateKey:async()=>keys[i]},signaling:b.signaling,fetcher:b.fetcher,peerFactory:config=>{configs.push(config);const p=factory();p.getStats=async()=>new Map([
          ["t",{type:"transport",selectedCandidatePairId:"p"}],
          ["p",{type:"candidate-pair",state:"succeeded",localCandidateId:"l",remoteCandidateId:"r",bytesSent:12,bytesReceived:12}],
          ["l",{type:"local-candidate",candidateType:i===0?"relay":"host"}],
          ["r",{type:"remote-candidate",candidateType:"host"}]
        ]);return p;},onTransport:v=>routes[i].push(v),
       pollInterval:8,beatInterval:20,beatTimeout:1000,onHeartbeat:v=>received[i].push(v),onStatus:(m,s)=>statuses[i].push([m,s])});peers.push(c);
    }
    await Promise.all(peers.map(x=>x.start()));
    await until(()=>received.every(x=>x.length>=3));
    assert.deepEqual(configs,[RV.peerJsIceConfig(),RV.peerJsIceConfig()]);assert.deepEqual(routes,[["relay"],["direct"]]);
    const n=b.count(),before=received.map(x=>x.length);b.stopBroker();
    await until(()=>received.every((x,i)=>x.length>before[i]));
    assert.equal(b.count(),n);
    for(let rows of received){assert.equal(rows[0].sequence,1);assert(rows.every((x,i)=>RV.validateBeat(x,i)));}
    peers[0].stop("Stopped.");
    await until(()=>peers[1].phase==="closed");
    assert(statuses.every(x=>x.some(v=>v[1]==="connected")));
  }finally{peers.forEach(x=>x.stop());}
});
test("reject wrong signed introduction, recipient and session",async()=>{
  const b=await broker(),a=await MSIE.keyGenerate(),c=await MSIE.keyGenerate(),pa=await pub(a),pc=await pub(c),pair="d".repeat(64);
  const payload=(fields)=>JSON.stringify({op:"offer",at:Math.floor(Date.now()/1000),join:"1".repeat(64),pair,peer:pa,sdp:SDP("11"),...fields});
  const msg=await MSIE.attest(c,b.hostPub,RV.REQUEST,payload({}));
  assert.equal(await RV.verifyPeerSignal(MSIE,b.hostPub,pa,pair,pc,msg,"offer"),SDP("11"));
  for(const fields of [{peer:"0".repeat(64)},{pair:"f".repeat(64)},{op:"answer"},{sdp:SDP("11")+"m=audio 9 test\r\n"}]){
    const bad=await MSIE.attest(c,b.hostPub,RV.REQUEST,payload(fields));
    await assert.rejects(RV.verifyPeerSignal(MSIE,b.hostPub,pa,pair,pc,bad,"offer"));
  }
  await assert.rejects(RV.verifyPeerSignal(MSIE,b.hostPub,pa,pair,"0".repeat(64),msg,"offer"));
});

test("backgrounded direct panel is never LIVE on an old heartbeat and needs explicit rejoin",t=>{
  const {bind}=require("../app/tools/media-notes/rendezvous-ui.js");
  const elements=Object.fromEntries(["join","stop","box","badge","result","status","meta","peer"].map(k=>["direct-"+k,{dataset:{},textContent:"",disabled:false}]));
  let fakeNow=1000,options,stops=0; t.mock.method(Date,"now",()=>fakeNow);
  const events={};const doc={visibilityState:"visible",getElementById:id=>elements[id],addEventListener:(k,cb)=>events[k]=cb};
  bind({document:doc,window:{addEventListener(){}},msie:{},signaling:{},fetcher:()=>{},rendezvous:{
    createPeerJS:o=>{options=o;return {start(){},stop(){stops++;}};}
  }});
  elements["direct-join"].onclick();
  options.onHeartbeat({value:123,sequence:1,generatedAt:1});
  assert.equal(elements["direct-badge"].textContent,"LIVE · WEBRTC");
  options.onTransport("direct");assert.equal(elements["direct-badge"].textContent,"LIVE · DIRECT");
  options.onTransport("relay");assert.equal(elements["direct-badge"].textContent,"LIVE · RELAYED");
  doc.visibilityState="hidden";events.visibilitychange();
  assert.equal(elements["direct-badge"].textContent,"WAITING · BACKGROUND");
  options.onHeartbeat({value:456,sequence:2,generatedAt:2});
  assert.equal(elements["direct-result"].textContent,"000123");
  fakeNow+=13000;doc.visibilityState="visible";events.visibilitychange();
  assert.equal(elements["direct-badge"].textContent,"NOT LIVE");
  assert.equal(elements["direct-join"].disabled,false);
  assert.equal(stops,1);
});

test("candidate summaries contain counts only, not addresses or credentials",()=>{
 const s="a=candidate:1 1 udp 99 192.0.2.5 49152 typ host\r\n"+
         "a=candidate:2 1 tcp 12 random.local 9 typ host\r\n"+
         "a=candidate:3 1 udp 11 203.0.113.9 1000 typ srflx raddr 192.0.2.5\r\n";
 assert.deepEqual(RV.candidateCounts(s),[2,1,0,0,1,2,1,0]);
 assert.equal(RV.failureCode("WebRTC network path failed with PeerJS ICE servers."),"network");
});

test("exact PeerJS 1.5.0 default ICE servers and public TURN fallback",()=>{
 const c=RV.peerJsIceConfig();
 assert.deepEqual(c,{iceServers:[{urls:"stun:stun.l.google.com:19302"},
 {urls:["turn:eu-0.turn.peerjs.com:3478","turn:us-0.turn.peerjs.com:3478"],username:"peerjs",credential:"peerjsp"}],sdpSemantics:"unified-plan"});
 c.iceServers.length=0;
 assert.equal(RV.peerJsIceConfig().iceServers.length,2);
});

test("native PeerJS signed IDs recover when the other device restarts the pair",async()=>{
 const {EventEmitter}=require("node:events");
 const b=await broker({rotatePeerId:true}),keys=await Promise.all([MSIE.keyGenerate(),MSIE.keyGenerate()]),receipts=[[],[]],peers=[],registered=new Map(),opts=[];
 const makePC=(a,b)=>({localDescription:{sdp:SDP(a)},remoteDescription:{sdp:SDP(b)},iceConnectionState:"connected",connectionState:"connected",iceGatheringState:"complete",signalingState:"stable",addEventListener(){},
   async getStats(){return new Map([["t",{type:"transport",selectedCandidatePairId:"p"}],["p",{type:"candidate-pair",state:"succeeded",localCandidateId:"l",remoteCandidateId:"r"}],["l",{candidateType:"host"}],["r",{candidateType:"relay"}]])}});
 class FakePeer extends EventEmitter{
  constructor(id,options){super();assert.equal(id,null);assert.deepEqual(options,{debug:2});this.id="12345678-1234-4abc-8def-"+String(registered.size+1).padStart(12,"0");opts.push(options);registered.set(this.id,this);setTimeout(()=>this.emit("open",this.id),1);}
  connect(target,options){
   const other=registered.get(target);assert.ok(other);assert.deepEqual(options,{reliable:true});
   const a=new EventEmitter(),c=new EventEmitter();
   Object.assign(a,{peer:target,label:"dc_original_default",open:false,peerConnection:makePC("11","22")});
   Object.assign(c,{peer:this.id,label:"dc_original_default",open:false,peerConnection:makePC("22","11")});
   for(const [x,y] of [[a,c],[c,a]]){
    x.send=raw=>{assert.equal(x.open,true,"proof only after real data channel open");queueMicrotask(()=>{if(y.open)y.emit("data",raw);});};
    x.close=()=>{for(const z of [x,y]){if(z.open){z.open=false;queueMicrotask(()=>z.emit("close"));}}};
   }
   this.c=a;other.c=c;
   queueMicrotask(()=>{other.emit("connection",c);a.open=c.open=true;a.emit("open");c.emit("open");});
   return a;
  }
  destroy(){this.c?.close();registered.delete(this.id);}
 }
 const routes=[[],[]],invites=[];
 try{
  for(let i=0;i<2;i++){
   const c=RV.createPeerJS({msie:{...MSIE,loadOrCreateKey:async()=>keys[i]},signaling:b.signaling,fetcher:b.fetcher,loadPeer:async()=>FakePeer,
     pollInterval:8,beatInterval:20,beatTimeout:1000,onInvitation:id=>invites[i]=id,onHeartbeat:v=>receipts[i].push(v),onTransport:v=>routes[i].push(v)});
   peers.push(c);
  }
  await Promise.all(peers.map(p=>p.start()));await until(()=>receipts.every(x=>x.length>=3));
  assert.equal(b.rotated(),true);assert.equal(invites.length,2);assert(invites.every(x=>RV.peerId(x)));assert.notEqual(invites[0],invites[1]);assert.equal(peers[1].expect(invites[0]),true);assert.equal(peers[1].expect(invites[1]),false);
  assert.equal(opts.length,2);assert(opts.every(x=>JSON.stringify(x)===JSON.stringify({debug:2})));
  assert(routes.every(x=>x.includes("relay")));
  const n=b.count();b.stopBroker();await until(()=>receipts.every(x=>x.length>=4));assert.equal(b.count(),n);
  peers[0].stop("Stopped.");await until(()=>peers[1].phase==="closed");
 }finally{peers.forEach(x=>x.stop());}
});
test("PeerJS IDs must be signed by the introduced identity and bound to recipient",async()=>{
 const b=await broker(),a=await MSIE.keyGenerate(),c=await MSIE.keyGenerate(),pa=await pub(a),pc=await pub(c),pair="d".repeat(64);
 const fields={op:"peerjs-id",at:Math.floor(Date.now()/1000),join:"1".repeat(64),pair,peer:pa,sessionId:"2".repeat(32)};
 const msg=await MSIE.attest(c,b.hostPub,RV.REQUEST,JSON.stringify(fields));
 assert.equal(await RV.verifyPeerIdSignal(MSIE,b.hostPub,pa,pair,pc,msg),fields.sessionId);
 const uuid="12345678-1234-4abc-8def-000000000001";
 const signedUUID=await MSIE.attest(c,b.hostPub,RV.REQUEST,JSON.stringify({...fields,sessionId:uuid}));
 assert.equal(await RV.verifyPeerIdSignal(MSIE,b.hostPub,pa,pair,pc,signedUUID),uuid);
 for(const bad of [{peer:"0".repeat(64)},{sessionId:"https://example.invalid"},{sessionId:"12345678-1234-4ABC-8DEF-000000000001"},{sessionId:"12345678-1234-4abc-8def-00000000001"},{pair:"0".repeat(64)}]){
  const m=await MSIE.attest(c,b.hostPub,RV.REQUEST,JSON.stringify({...fields,...bad}));
  await assert.rejects(RV.verifyPeerIdSignal(MSIE,b.hostPub,pa,pair,pc,m));
 }
});

test("Join remains available and immediately replaces a waiting local attempt",()=>{
 const {bind}=require("../app/tools/media-notes/rendezvous-ui.js");
 const elements=Object.fromEntries(["join","stop","box","badge","result","status","meta","peer"].map(k=>["direct-"+k,{dataset:{},textContent:"",disabled:false}]));
 const instances=[];let stops=0;
 const win={addEventListener(){}},doc={visibilityState:"visible",getElementById:id=>elements[id],addEventListener(){}};
 bind({document:doc,window:win,msie:{},signaling:{},fetcher:()=>{},rendezvous:{createPeerJS:o=>{const s={start(){},stop(){stops++;}};instances.push(s);return s;}}});
 elements["direct-join"].onclick();assert.equal(elements["direct-join"].disabled,false);
 assert.equal(elements["direct-join"].textContent,"Restart Join");
 elements["direct-join"].onclick();assert.equal(instances.length,2);assert.equal(stops,1);
 assert.equal(elements["direct-join"].disabled,false);
});

test("canonical PeerJS IDs only; direct QR accepts UUID without widening legacy scans",()=>{
 const qr=require("../app/qr-scan.js"),base="https://johnrigler.github.io/mogwai/app/";
 const uuid="4b128391-9f63-4b8a-a2d5-f2c464efd1c1",legacy="2".repeat(32);
 for(const id of [uuid,legacy]){
  assert.equal(RV.peerId(id),true);
  const link=base+"tools/media-notes/#direct-peer="+id;
  assert.equal(qr.route(link,base).kind,"direct-pair");assert.equal(qr.route(link,base).id,id);
  assert.equal(qr.route(id,base,"direct").kind,"direct-pair");
 }
 assert.equal(qr.route(uuid,base).kind,"text");assert.equal(qr.route(legacy,base).kind,"pair");
 for(const id of [uuid.toUpperCase(),uuid+"x",uuid+"\n","https://example.invalid","a-b-c-d",legacy+"0"]){
  assert.equal(RV.peerId(id),false);
  const link=base+"tools/media-notes/#direct-peer="+encodeURIComponent(id);
  assert.equal(qr.route(link,base).kind,"blocked");
 }
 assert.equal(qr.route(base+"recorder/#connect="+uuid,base).kind,"blocked");
 assert.equal(qr.route(base+"tools/media-notes/#direct-peer="+uuid+"&direct-peer="+legacy,base).kind,"blocked");
});

function retryHarness(){
 const {bind}=require("../app/tools/media-notes/rendezvous-ui.js");
 const elements=Object.fromEntries(["join","stop","box","badge","result","status","meta","peer"].map(k=>["direct-"+k,{dataset:{},textContent:"",disabled:false}]));
 const instances=[],timers=new Map(),events={},windowEvents={};let clock=0;
 const win={addEventListener:(k,cb)=>windowEvents[k]=cb};
 const doc={visibilityState:"visible",getElementById:id=>elements[id],addEventListener:(k,cb)=>events[k]=cb};
 bind({document:doc,window:win,msie:{},signaling:{},fetcher:()=>{},retryDelays:[4,8,16],
   schedule:(fn,delay)=>{const id=++clock;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id),
   rendezvous:{createPeerJS:o=>{const s={options:o,start(){},stop(){},expect:()=>true};instances.push(s);return s;}}});
 return {elements,instances,timers,events,doc,win,windowEvents,
   next(){const item=timers.entries().next().value;assert.ok(item);timers.delete(item[0]);item[1].fn();return item[1].delay;},
   current(){return instances.at(-1).options;}};
}
test("one Join retries pre-open network failures three times with increasing delay, no stale callbacks",()=>{
 const h=retryHarness(),e=h.elements;e["direct-join"].onclick();
 let first=h.current();first.onPeer("pin");first.onStatus("PeerJS network connection failed.","closed");
 assert.equal(e["direct-badge"].textContent,"RETRYING");assert.equal(e["direct-stop"].disabled,false);
 assert.equal(h.next(),4);assert.equal(h.instances.length,2);
 first.onStatus("PeerJS network connection failed.","closed");assert.equal(h.timers.size,0);
 h.current().onStatus("Other device disconnected.","closed");assert.equal(h.next(),8);
 h.current().onStatus("PeerJS ICE network failed.","closed");assert.equal(h.next(),16);
 h.current().onStatus("PeerJS network connection failed.","closed");
 assert.equal(h.instances.length,4);assert.equal(h.timers.size,0);assert.equal(e["direct-badge"].textContent,"NOT LIVE");
 assert.match(e["direct-status"].textContent,/after 3 retries/);
});
test("Stop and background visibility cancel or pause a queued retry; Restart Join resets it",()=>{
 const h=retryHarness(),e=h.elements;e["direct-join"].onclick();h.current().onStatus("PeerJS network connection failed.","closed");
 h.doc.visibilityState="hidden";h.events.visibilitychange();assert.equal(h.timers.size,0);
 h.doc.visibilityState="visible";h.events.visibilitychange();assert.equal(h.timers.size,1);
 e["direct-stop"].onclick();assert.equal(h.timers.size,0);assert.equal(e["direct-badge"].textContent,"NOT LIVE");assert.equal(h.instances.length,1);
 e["direct-join"].onclick();h.current().onStatus("Other device disconnected.","closed");assert.equal(h.timers.size,1);
 e["direct-join"].onclick();assert.equal(h.timers.size,0);assert.equal(h.instances.length,3);
 h.current().onStatus("PeerJS network connection failed.","closed");assert.equal(h.next(),4);
});
test("no automatic retry after an opened peer, rejected proof or explicit QR pin",()=>{
 for(const mode of ["opened","proof-error","qr"]){
   const h=retryHarness(),e=h.elements;e["direct-join"].onclick();
   if(mode==="opened")h.current().onStatus("Verifying peer…","proof");
   if(mode==="qr")assert.equal(h.win.MogwaiDirectPairFromQR("4b128391-9f63-4b8a-a2d5-f2c464efd1c1"),true);
   h.current().onStatus(mode==="proof-error"?"Direct peer proof or heartbeat failed.":"PeerJS network connection failed.","closed");
   assert.equal(h.timers.size,0);assert.equal(e["direct-badge"].textContent,"NOT LIVE");
 }
});

test("two joined devices recover from a failed pre-open PeerJS handshake without another button",async()=>{
 const {EventEmitter}=require("node:events"),{bind}=require("../app/tools/media-notes/rendezvous-ui.js");
 const host=await MSIE.keyGenerate(),hostPub=await pub(host),pin=await MSIE.fingerprint(hostPub),keys=await Promise.all([MSIE.keyGenerate(),MSIE.keyGenerate()]);
 const entries=new Map(),registered=new Map();let counter=0,connectionAttempts=0,pairEpoch=0,pair;
 const rotate=()=>{pairEpoch++;pair=pairEpoch.toString(16).padStart(64,"0");for(const x of entries.values())x.signal=null;};
 const fetcher=async(_url,opt)=>{
  const m=JSON.parse(opt.body);assert(await MSIE.verifyAttestation(m,hostPub,RV.REQUEST));const p=JSON.parse(m.payload),client=m.publicKey;
  const bad=()=>({ok:false,status:403});
  if(p.op==="join"){entries.set(client,{join:p.join,signal:null});rotate();}
  else if(entries.get(client)?.join!==p.join)return bad();
  const res={requestId:m.id,join:p.join};
  if(p.op==="leave"){entries.delete(client);rotate();res.state="left";}
  else if(entries.size===1)res.state="waiting";
  else{
   const other=[...entries.keys()].find(x=>x!==client);
   if(p.op==="peerjs-id"){
    if(p.pair!==pair||p.peer!==other)return bad();entries.get(client).signal=m;
   }
   Object.assign(res,{state:"paired",pair,peerPublicKey:other,role:client<other?"offerer":"answerer",signal:entries.get(other).signal});
  }
  const signed=await MSIE.attest(host,client,RV.REPLY,JSON.stringify(res));return {ok:true,text:async()=>JSON.stringify(signed)};
 };
 const pc=(a,b)=>({localDescription:{sdp:SDP(a)},remoteDescription:{sdp:SDP(b)},iceConnectionState:"connected",connectionState:"connected",iceGatheringState:"complete",signalingState:"stable",addEventListener(){},
  async getStats(){return new Map([["t",{type:"transport",selectedCandidatePairId:"p"}],["p",{type:"candidate-pair",state:"succeeded",localCandidateId:"l",remoteCandidateId:"r",bytesSent:12,bytesReceived:12}],["l",{candidateType:"host"}],["r",{candidateType:"host"}]])}});
 class Peer extends EventEmitter{
  constructor(id,opts){super();assert.equal(id,null);assert.deepEqual(opts,{debug:2});this.id="12345678-1234-4abc-8def-"+String(++counter).padStart(12,"0");registered.set(this.id,this);setTimeout(()=>this.emit("open",this.id),1);}
  connect(target,opts){assert.deepEqual(opts,{reliable:true});const other=registered.get(target);assert.ok(other);const a=new EventEmitter(),b=new EventEmitter();let closed=false;
   Object.assign(a,{peer:target,open:false,peerConnection:pc("11","22")});Object.assign(b,{peer:this.id,open:false,peerConnection:pc("22","11")});
   for(const [x,y] of [[a,b],[b,a]]){x.send=v=>queueMicrotask(()=>{if(y.open)y.emit("data",v);});x.close=()=>{if(closed)return;closed=true;a.open=b.open=false;queueMicrotask(()=>{a.emit("close");b.emit("close");});};}
   this.c=a;other.c=b;const attempt=++connectionAttempts;
   queueMicrotask(()=>{other.emit("connection",b);if(attempt===1){a.emit("error",Error("network"));b.emit("error",Error("network"));}else if(!closed){a.open=b.open=true;a.emit("open");b.emit("open");}});
   return a;
  }
  destroy(){this.c?.close();registered.delete(this.id);}
 }
 const ui=keys.map(key=>{
  const e=Object.fromEntries(["join","stop","box","badge","result","status","meta","peer"].map(k=>["direct-"+k,{dataset:{},textContent:"",disabled:false}]));
  bind({document:{visibilityState:"visible",getElementById:id=>e[id],addEventListener(){}},window:{addEventListener(){}},
   msie:{...MSIE,loadOrCreateKey:async()=>key},signaling:{RIGLER_URL:"https://test.invalid",RIGLER_PIN:pin,serverIdentity:async()=>hostPub},fetcher,
   retryDelays:[35,70,140],rendezvous:{createPeerJS:o=>RV.createPeerJS({...o,loadPeer:async()=>Peer,pollInterval:8,beatInterval:25,beatTimeout:1000})}});
  return e;
 });
 try{
  ui.forEach(e=>e["direct-join"].onclick());
  await until(()=>ui.every(e=>e["direct-badge"].textContent==="LIVE · DIRECT"),3000);
  assert.equal(connectionAttempts,2);assert.equal(counter,4);
  assert(ui.every(e=>/^\d{6}$/.test(e["direct-result"].textContent)));
 }finally{ui.forEach(e=>e["direct-stop"].onclick());}
});
