const assert=require("node:assert/strict");
const test=require("node:test");
const msie=require("../app/tools/media-notes/msie.js");
const sig=require("../app/tools/media-notes/ssh-signaling.js");
test("signaling requires independently pinned server and binds response to request",async()=>{
  const client=await msie.keyGenerate(),server=await msie.keyGenerate(),attacker=await msie.keyGenerate();
  const pub=await msie.publicHex(server),pin=await msie.fingerprint(pub);
  const request=await sig.createOffer(msie,client,pin,pub,"test offer",123);
  assert.equal(await msie.verifyAttestation(request,pub,sig.OFFER),true);
  assert.deepEqual(JSON.parse(request.payload),{issuedAt:123,offer:"test offer"});
  const clientPub=await msie.publicHex(client);
  const response=await msie.attest(server,clientPub,sig.ANSWER,JSON.stringify({requestId:request.id,answer:"test answer"}));
  assert.equal(await sig.verifyAnswer(msie,client,pin,request,response),"test answer");
  await assert.rejects(sig.createOffer(msie,client,pin,await msie.publicHex(attacker),"test"));
  const stale=await msie.attest(server,clientPub,sig.ANSWER,JSON.stringify({requestId:"00".repeat(32),answer:"test"}));
  await assert.rejects(sig.verifyAnswer(msie,client,pin,request,stale));
  const forged=await msie.attest(attacker,clientPub,sig.ANSWER,response.payload);
  await assert.rejects(sig.verifyAnswer(msie,client,pin,request,forged));
  await assert.rejects(sig.verifyAnswer(msie,client,pin,request,{...response,payload:"{}"}));
});
test("WebCrypto and Python attest exact signed payload bytes", async()=>{
  const {spawnSync}=require("node:child_process");
  const path=require("node:path"),cwd=path.join(__dirname,"..");
  const py=process.env.MOGWAI_TEST_PYTHON||"python";
  const codeStart="import sys,json;from tools import msie;from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey;";
  // Test key is disposable, generated and held in the test process only.
  const first=spawnSync(py,["-c",codeStart+"k=Ed25519PrivateKey.generate();print(json.dumps({'private':k.private_bytes_raw().hex(),'public':k.public_key().public_bytes_raw().hex()}))"],{cwd,encoding:"utf8"});
  assert.equal(first.status,0,first.stderr);
  const server=JSON.parse(first.stdout);
  const client=await msie.keyGenerate(),pin=await msie.fingerprint(server.public);
  const req=await sig.createOffer(msie,client,pin,server.public,"test \u6f22\r\n offer",123);
  const second=spawnSync(py,["-c",codeStart+"o=json.load(sys.stdin);k=Ed25519PrivateKey.from_private_bytes(bytes.fromhex(o['testPrivate']));m=o['request'];assert msie.verify_attestation(m,k.public_key().public_bytes_raw().hex(),'mogwai.webrtc.hostname.offer.v1');print(json.dumps(msie.attest(k,m['publicKey'],'mogwai.webrtc.hostname.answer.v1',json.dumps({'requestId':m['id'],'answer':'test answer'}))))"],{cwd,encoding:"utf8",input:JSON.stringify({testPrivate:server.private,request:req})});
  assert.equal(second.status,0,second.stderr);
  assert.equal(await sig.verifyAnswer(msie,client,pin,req,JSON.parse(second.stdout)),"test answer");
});
test("automatic identity fetch rejects a host pin mismatch and never posts an offer",async()=>{
  let calls=[];
  const fetch=async(url,options)=>{calls.push([url,options]);return {ok:true,headers:{get:()=>"0"},text:async()=>JSON.stringify({schema:"mogwai-webrtc-signaling-v1",publicKey:"00".repeat(32)})}};
  await assert.rejects(sig.serverIdentity(msie,fetch),/does not match/);
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],sig.RIGLER_URL+"/identity");
  assert.equal(calls[0][1].method,"GET");
  assert.equal(calls[0][1].credentials,"omit");
  assert.equal(calls[0][1].redirect,"error");
});
