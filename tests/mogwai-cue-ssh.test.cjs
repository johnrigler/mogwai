const test=require("node:test"),assert=require("node:assert/strict");
const C=require("../app/tools/cue-receiver/receiver.js");
const good={schema:"mogwai.cue.probe.result.v1",transport:"ssh",phase:"acknowledgment",signaling:true,channelOpen:true,textSent:true,ackReceived:true};
test("requires exact SSH result and consistent states",()=>{
 assert(C.valid(good));assert(!C.valid({...good,transport:"https"}));assert(!C.valid({...good,channelOpen:false}));
});
test("signs fresh exact Cue locator and only its scoped context",async()=>{
 const key={},server="s",id="a".repeat(32);let args;
 const msie={attest:(...a)=>{args=a;return "signed";}};
 assert.equal(await C.signed(msie,key,server,id,1),"signed");
 assert.deepEqual(args,[key,server,"mogwai.cue.probe.v1",JSON.stringify({issuedAt:1,sessionId:id})]);
 await assert.rejects(C.signed(msie,key,server,"https://example.test",1));
});
test("one signed POST, explicit server pin lookup, result check",async()=>{
 const id="a".repeat(32),ctrl=new AbortController();
 const msie={loadOrCreateKey:async()=>"key",attest:async()=>({signature:"synthetic"})};
 const signaling={serverIdentity:async()=> "server"};
 let posts=0;const fetcher=async(url,opts)=>{posts++;assert.match(url,/rigler.org\/fileproxy\/v1\/mogwai-remote\/cue\/probe$/);assert.equal(opts.method,"POST");assert.deepEqual(JSON.parse(opts.body),{signature:"synthetic"});return {ok:true,text:async()=>JSON.stringify(good)};};
 assert.deepEqual(await C.request({MSIE:msie,signaling,fetcher,controller:ctrl,id}),good);
 assert.equal(posts,1);
});
test("receiver waits for explicit tap, acknowledges exact fixed text, reports full pass",async()=>{
 const nodes=new Map();const doc={getElementById:id=>{if(!nodes.has(id))nodes.set(id,{textContent:"",disabled:false});return nodes.get(id);}};
 let cfg,started=0,sent=[];let finish;
 const result=new Promise(res=>finish=res);
 const id="a".repeat(32),peer={random:()=>id,createCueTest:o=>{cfg=o;return {start(){started++;cfg.onReady(id);},stop(){},send(x){sent.push(x);}};}};
 C.bind({document:doc,window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>1,attest:async()=>({signed:true})},signaling:{serverIdentity:async()=>1},fetcher:async()=>result,Peer:function(){},peer});
 assert.equal(started,0);
 doc.getElementById("cue-start").onclick();await new Promise(r=>setImmediate(r));assert.equal(started,1);
 let accepted;cfg.onRequest("peer",v=>accepted=v);assert.equal(accepted,true);
 cfg.onOpen();cfg.onMessage("Go");cfg.onMessage(C.PING);cfg.onMessage(C.PING);assert.deepEqual(sent,[C.ACK]);
 finish({ok:true,text:async()=>JSON.stringify(good)});await new Promise(r=>setImmediate(r));
 assert.match(doc.getElementById("cue-status").textContent,/PASS/);
});
