const test=require("node:test"),assert=require("node:assert/strict");
const {bind}=require("../app/tools/media-notes/ssh-peer-ui.js");
test("only explicit pinned offer, verified result, and cancellation",async()=>{
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result"].map(id=>["headless-"+id,{value:"",textContent:""}]));
 let created=0,stopped=0,callbacks=null,answer="";
 bind({document:{getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>{created++;return "key";}},
  peer:{create:opts=>{callbacks=opts;assert.equal(opts.identity.trustedFingerprint,fields["headless-pin"].value);return {offer:async()=>"offer",answer:async raw=>{answer=raw;},stop:()=>{stopped++;}};}}});
 assert.equal(created,0);
 await fields["headless-start"].onclick();assert.equal(created,0);
 fields["headless-pin"].value="msie:v0:"+"c".repeat(64);
 await fields["headless-start"].onclick();assert.equal(created,1);assert.equal(fields["headless-offer"].value,"offer");
 fields["headless-answer"].value=" answer ";await fields["headless-connect"].onclick();assert.equal(answer,"answer");
 callbacks.onHostname("synthetic-host");assert.equal(fields["headless-result"].textContent,"synthetic-host");
 fields["headless-stop"].onclick();assert.equal(stopped,1);assert.equal(fields["headless-offer"].value,"");
 callbacks.onHostname("stale");assert.equal(fields["headless-result"].textContent,"synthetic-host");
});
test("one tap performs automatic exchange, then closes after verified hostname",async()=>{
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result","auto"].map(id=>["headless-"+id,{value:"",textContent:""}]));
 let calls=[],callbacks,stop=0;
 bind({document:{getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>{calls.push("key");return "key";}},
  signaling:{RIGLER_PIN:"pinned",serverIdentity:async()=>{calls.push("identity");return "server";},
    exchange:async(msie,fetch,key,pub,offer,signal)=>{assert.deepEqual([key,pub,offer],["key","server","offer"]);assert.equal(signal.aborted,false);calls.push("signed exchange");return "answer";}},
  peer:{create:opts=>{callbacks=opts;assert.equal(opts.identity.trustedFingerprint,"pinned");return {offer:async()=>{calls.push("offer");return "offer";},
    answer:async raw=>{assert.equal(raw,"answer");calls.push("answer");},stop:()=>{stop++;}};}}});
 assert.deepEqual(calls,[]);
 await fields["headless-auto"].onclick();
 assert.deepEqual(calls,["key","identity","offer","signed exchange","answer"]);
 assert.equal(fields["headless-offer"].value,"");assert.equal(fields["headless-answer"].value,"");
 callbacks.onHostname("rigler");
 assert.equal(fields["headless-result"].textContent,"rigler");
 assert.match(fields["headless-status"].textContent,/Verified rigler.org/);
 assert.equal(stop,1);assert.equal(fields["headless-auto"].disabled,false);
});
test("cancel during automatic exchange prevents stale answer application",async()=>{
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result","auto"].map(id=>["headless-"+id,{value:"",textContent:""}]));
 let finish,started,applied=0,signal;
 const wait=new Promise(res=>started=res);
 bind({document:{getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>"key"},
  signaling:{RIGLER_PIN:"pinned",serverIdentity:async()=>"server",
    exchange:async(msie,fetch,key,pub,offer,s)=>{signal=s;started();return new Promise(res=>finish=res);}},
  peer:{create:()=>({offer:async()=>"offer",answer:async()=>{applied++;},stop(){}})}});
 const task=fields["headless-auto"].onclick();await wait;
 fields["headless-stop"].onclick();assert.equal(signal.aborted,true);
 finish("stale answer");await task;
 assert.equal(applied,0);assert.equal(fields["headless-auto"].disabled,false);
});

test("live heartbeat keeps the channel open, displays server values and stops explicitly",async()=>{
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result","auto","heartbeat","heartbeat-meta"].map(id=>["headless-"+id,{value:"",textContent:""}]));
 let callbacks,stopped=0;
 bind({document:{getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>"key"},
  signaling:{RIGLER_PIN:"pinned",serverIdentity:async()=>"server",exchange:async()=>"answer"},
  peer:{create:o=>{callbacks=o;assert.equal(o.heartbeat,true);return {offer:async()=>"offer",answer:async()=>{},stop(){stopped++;}};}}});
 await fields["headless-heartbeat"].onclick();assert.equal(fields["headless-heartbeat"].disabled,true);
 callbacks.onHeartbeat({value:42,sequence:1,generatedAt:1234567890});assert.equal(fields["headless-result"].textContent,"000042");
 callbacks.onHeartbeat({value:654321,sequence:2,generatedAt:1234567893});assert.equal(fields["headless-result"].textContent,"654321");assert.match(fields["headless-heartbeat-meta"].textContent,/#2/);assert.equal(stopped,0);
 fields["headless-stop"].onclick();assert.equal(stopped,1);callbacks.onHeartbeat({value:7,sequence:3,generatedAt:1234567896});assert.equal(fields["headless-result"].textContent,"654321");
});
