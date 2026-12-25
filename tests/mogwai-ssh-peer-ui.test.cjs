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
