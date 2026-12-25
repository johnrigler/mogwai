const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const {bind}=require("../app/tools/media-notes/peer-identity-ui.js");
test("identity is explicit, public fingerprint only, no authorization claim",async()=>{
  const ids=["show","fingerprint","copy","status"].map(x=>"peer-identity-"+x);
  const elements=Object.fromEntries(ids.map(x=>[x,{hidden:true,textContent:""}]));
  const fingerprint="msie:v0:"+"a".repeat(64);let creates=0,copied="";
  bind({document:{getElementById:id=>elements[id]},MSIE:{
    loadOrCreateKey:async()=>{creates++;return {privateKey:"NEVER DISPLAY"};},
    publicHex:async()=> "a".repeat(64),fingerprint:async()=>fingerprint
  },clipboard:{writeText:async x=>{copied=x;}}});
  assert.equal(creates,0);
  await elements[ids[0]].onclick();
  assert.equal(creates,1);assert.equal(elements[ids[1]].textContent,fingerprint);assert.equal(elements[ids[2]].hidden,false);
  assert.match(elements[ids[3]].textContent,/has not gained MSIE authorization/);
  await elements[ids[2]].onclick();assert.equal(copied,fingerprint);
});
test("storage failure remains unavailable",async()=>{
  const keys=["show","fingerprint","copy","status"].map(x=>"peer-identity-"+x);
  const el=Object.fromEntries(keys.map(x=>[x,{}]));
  bind({document:{getElementById:id=>el[id]},MSIE:{loadOrCreateKey:async()=>{throw Error("test");}}});
  await el[keys[0]].onclick();assert.equal(el[keys[2]].hidden,true);
  assert.match(el[keys[3]].textContent,/No fallback private key/);assert.equal(el[keys[1]].textContent,"");
});
test("identity viewer in Connections and shipped in Pages offline assets",()=>{
  const read=p=>fs.readFileSync(p,"utf8");
  assert.match(read("app/tools/media-notes/index.html"),/Connections · WebRTC[\s\S]*?id="peer-identity"/);
  for(const p of ["app/sw.js",".github/workflows/mogwai-pages.yml"]){assert.match(read(p),/peer-identity-ui\.js/);assert.match(read(p),/msie\.js/);}
});
