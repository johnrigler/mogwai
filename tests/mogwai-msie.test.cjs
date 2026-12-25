const {test}=require("node:test"),assert=require("node:assert/strict");
const M=require("../app/tools/media-notes/msie.js");
const {spawn,spawnSync}=require("node:child_process"),{createInterface}=require("node:readline");
const A="11".repeat(32),B="22".repeat(32);
async function pair(pin=true,wrongFingerprint=false){
  const a=await M.keyGenerate(),b=await M.keyGenerate();
  assert.equal(a.privateKey.extractable,false);
  const x=await M.createSession({keyPair:a,role:"offerer",localFingerprint:A,remoteFingerprint:B,trustedFingerprint:pin?await M.fingerprint(await M.publicHex(b)):null});
  const y=await M.createSession({keyPair:b,role:"answerer",localFingerprint:wrongFingerprint?"33".repeat(32):B,remoteFingerprint:A,trustedFingerprint:await M.fingerprint(await M.publicHex(a))});
  const xc=await x.receiveIdentity(y.identity()),yc=await y.receiveIdentity(x.identity());
  const xp=await x.receiveChallenge(yc),yp=await y.receiveChallenge(xc);
  return {x,y,xp,yp};
}
test("mutual proof requires local trust; replay revokes session",async()=>{
  const {x,y,xp,yp}=await pair();
  assert.equal(x.authorized,false);
  assert.equal(await x.receiveProof(yp),true);assert.equal(await y.receiveProof(xp),true);
  await assert.rejects(x.receiveProof(yp));assert.equal(x.authorized,false);
});
test("untrusted peer proves ownership but cannot authorize commands",async()=>{
  const {x,yp}=await pair(false);assert.equal(await x.receiveProof(yp),false);assert.equal(x.verified,true);assert.equal(x.authorized,false);
});
test("mismatched negotiated fingerprint, role or modified signature fail closed",async()=>{
  const p=await pair(true,true);await assert.rejects(p.x.receiveProof(p.yp));
  const q=await pair();await assert.rejects(q.x.receiveProof({...q.yp,role:"offerer"}));
  const r=await pair();await assert.rejects(r.x.receiveProof({...r.yp,signature:"00".repeat(64)}));
});
test("prior session proof cannot authenticate a fresh connection",async()=>{
  const p=await pair(),q=await pair();await assert.rejects(q.x.receiveProof(p.yp));assert.equal(q.x.authorized,false);
});
test("attestation recipient/context and text are bound",async()=>{
  const a=await M.keyGenerate(),b=await M.keyGenerate(),recipient=await M.publicHex(b);
  const m=await M.attest(a,recipient,"note","水🦅");
  assert.equal(await M.verifyAttestation(m,recipient,"note"),true);
  assert.equal(await M.verifyAttestation({...m,payload:"山"},recipient,"note"),false);
  assert.equal(await M.verifyAttestation(m,recipient,"command"),false);
  assert.equal(await M.verifyAttestation(m,"00".repeat(32),"note"),false);
});
test("SDP allows repeated same SHA-256 but rejects ambiguity",()=>{
  const line=v=>"a=fingerprint:sha-256 "+v.match(/../g).join(":").toUpperCase();
  assert.equal(M.sdpFingerprint(line(A)+"\r\n"+line(A)),A);
  assert.throws(()=>M.sdpFingerprint(line(A)+"\r\n"+line(B)));
  assert.throws(()=>M.sdpFingerprint(""));
});
test("browser Web Crypto interoperates with actual Python Ed25519",{skip:spawnSync("python",["-c","import cryptography"]).status!==0},async()=>{
 const a=await M.keyGenerate(),pub=await M.publicHex(a);
 const proc=spawn("python",["-u","-c",`
import json,sys
from tools.msie import Session,Ed25519PrivateKey,fingerprint,attest,verify_attestation
key=Ed25519PrivateKey.generate()
pub=key.public_key().public_bytes_raw().hex()
s=Session(key,"answerer","22"*32,"11"*32,fingerprint(sys.argv[1]))
def receive():return json.loads(sys.stdin.readline())
def send(m):print(json.dumps(m),flush=True)
send(s.identity())
send(s.receive_identity(receive()))
send(s.receive_challenge(receive()))
send(s.receive_proof(receive()))
send(attest(key,sys.argv[1],"note","水🦅"))
send(verify_attestation(receive(),pub,"note"))
`,pub],{cwd:require("node:path").resolve(__dirname,".."),stdio:["pipe","pipe","inherit"]});
 const lines=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
 const recv=async()=>JSON.parse((await lines.next()).value),send=m=>proc.stdin.write(JSON.stringify(m)+"\n");
 try{
   const identity=await recv();
   const x=await M.createSession({keyPair:a,role:"offerer",localFingerprint:A,remoteFingerprint:B,trustedFingerprint:await M.fingerprint(identity.publicKey)});
   send(x.identity());const xc=await x.receiveIdentity(identity),yc=await recv();
   send(xc);const xp=await x.receiveChallenge(yc),yp=await recv();
   send(xp);assert.equal(await x.receiveProof(yp),true);assert.equal(await recv(),true);
   assert.equal(await M.verifyAttestation(await recv(),pub,"note"),true);
   send(await M.attest(a,identity.publicKey,"note","水🦅"));assert.equal(await recv(),true);
 }finally{proc.stdin.end();proc.kill();}
});
test("published synthetic public attestation vector",async()=>{
  const publicKey="d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",recipient="00".repeat(32);
  const m={v:0,type:"ATTEST",publicKey,recipient,context:"note",id:"11".repeat(32),payload:"水🦅",signature:"704c6c7b370320018cdd0d641a0dcce76c34870e74c8bdae3308320570cce2fa6eeb8ccd64bf41fe1879d9a15b35b2f2073f2b22187b68cb53b548842c0fe80a"};
  assert.equal(await M.fingerprint(publicKey),"msie:v0:21fe31dfa154a261626bf854046fd2271b7bed4b6abe45aa58877ef47f9721b9");
  assert.equal(await M.verifyAttestation(m,recipient,"note"),true);
});
