const assert = require("node:assert/strict");
const test = require("node:test");
const {webcrypto,createHash,createPrivateKey,createPublicKey,sign} = require("node:crypto");
const {readFileSync} = require("node:fs");
const vm = require("node:vm");
const context = vm.createContext({crypto:webcrypto,TextEncoder,URL});
vm.runInContext(readFileSync(require.resolve("../app/ledger-config-records.js"),"utf8"), context);
const api = context.MogwaiLedgerConfigRecords;
function pair(seed) {
  const key = createPrivateKey({key: Buffer.from("302e020100300506032b657004220420"+seed.repeat(32),"hex"),format:"der",type:"pkcs8"});
  return {key,pub:createPublicKey(key).export({format:"der",type:"spki"}).subarray(-32).toString("hex")};
}
const root=pair("01"), other=pair("02"), stream="rigler-demo";
const fp = pub => "msie:v0:"+createHash("sha256").update(Buffer.from(pub,"hex")).digest("hex");
const hash = wire => createHash("sha256").update(wire).digest("hex");
const genesis = {root:root.pub,stream,sequence:0,digest:api.ZERO};
function make(seq,prev,kind,payload,key=root,s=stream) {
  const record=[api.DOMAIN,fp(key.pub),key.pub,seq,prev,kind,payload,s];
  return JSON.stringify([record,sign(null,Buffer.from(JSON.stringify(record)),key.key).toString("hex")]);
}
const first=make(1,api.ZERO,"endpoint",["home","https://example.invalid/"]);
const second=make(2,hash(first),"service",["viewer","media"]);
const run=(wires,anchor=genesis)=>api.resolve(wires,{trustedRoot:root.pub,stream,anchor});
test("deterministic offline root chain verifies independent Node signatures in browser-style Web Crypto",async()=>{
  assert.equal(await api.identity(root.pub),fp(root.pub));
  assert.equal(hash(first),"229db2f069332e2e683012059e7c778cced3502c1540921d5fdecbf35e7216af");
  assert.equal((await api.verify(first,root.pub,stream)).digest,hash(first));
  const result=await run([second,first]);
  assert.equal(result.status,"preview-only");
  assert.equal(result.events.length,2);
  assert.equal(result.candidateAnchor.sequence,2);
  assert.equal(result.candidateAnchor.digest,hash(second));
  assert.equal(genesis.sequence,0);
  const next=make(3,hash(second),"identity",["own",fp(root.pub)]);
  assert.equal((await run([next],result.candidateAnchor)).candidateAnchor.sequence,3);
});
test("fails closed on forks, duplicates, replay, gaps, invalid predecessor and invalid local anchor",async()=>{
  const fork=make(2,hash(first),"endpoint",["home","https://other.invalid/"]);
  for(const wires of [[first,second,fork],[first,first],[second],[first,make(2,"f".repeat(64),"service",["viewer","media"])]])
    await assert.rejects(run(wires));
  const prior=(await run([first])).candidateAnchor;
  await assert.rejects(run([first],prior),/Replay/);
  await assert.rejects(run([second],{...prior,root:other.pub}),/anchor/);
});
test("rejects malformed, tampered, different stream or untrusted signed records",async()=>{
  const altered=first.replace("example.invalid","altered.invalid");
  const bad=[altered," "+first,first+" ",make(1,api.ZERO,"endpoint",["home","https://evil.invalid/"],other),make(1,api.ZERO,"endpoint",["home","https://example.invalid/"],root,"other"),make(1,api.ZERO,"endpoint",["home","https://user:pass@example.invalid/"]),make(1,api.ZERO,"endpoint",["home","https://example.invalid/?key=secret"]),make(1,api.ZERO,"execute",["code","no"]),make(1,api.ZERO,"content",["name","garbage"]),make(1,api.ZERO,"identity",["name",fp(other.pub)])];
  for(const wire of bad) await assert.rejects(run([wire]));
  await assert.rejects(run(Array(129).fill(first)),/batch/);
});
test("delegation and revocation are inert preview events, not automatic signing authority",async()=>{
  const grant=make(1,api.ZERO,"delegation",["device",fp(other.pub)]);
  const revoke=make(2,hash(grant),"revocation",["device",fp(other.pub)]);
  assert.equal((await run([grant,revoke])).events.length,2);
  const foreign=make(2,hash(grant),"service",["shell","shell"],other);
  await assert.rejects(run([grant,foreign]),/Untrusted/);
});
