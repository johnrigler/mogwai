const test=require("node:test"),assert=require("node:assert/strict");
const {webcrypto}=require("node:crypto");
globalThis.crypto=webcrypto;
const msie=require("../app/tools/media-notes/msie.js");
const auth=require("../app/share-auth.js");
test("auth signs exact UTF8 body digest and separates receipt/status contexts",async()=>{
  const pair=await msie.keyGenerate(), host=await msie.keyGenerate(),pub=await msie.publicHex(host);
  const body=JSON.stringify({text:"你好 🎵"}),h=await auth.signHeader(msie,pair,pub,"submit",body,100);
  assert.ok(h.startsWith("MSIE "));
  const signed=JSON.parse(h.slice(5)),p=JSON.parse(signed.payload);
  assert.equal(p.sha256,require("node:crypto").createHash("sha256").update(body).digest("hex"));
  assert.equal(p.issuedAt,100);
  assert.equal(await msie.verifyAttestation(signed,pub,"mogwai.daisy.share.submit.v1"),true);
  assert.equal(await msie.verifyAttestation(signed,pub,"mogwai.daisy.share.status.v1"),false);
  const changed={...signed,payload:JSON.stringify({...p,sha256:"00".repeat(32)})};
  assert.equal(await msie.verifyAttestation(changed,pub,"mogwai.daisy.share.submit.v1"),false);
  await assert.rejects(auth.authorization("https://elsewhere.test/fileproxy","submit",body),/restricted/);
});

test("Pages and service worker include signed share and the pre-existing signaling helper",()=>{
  const fs=require("node:fs");
  const pages=fs.readFileSync(".github/workflows/mogwai-pages.yml","utf8"),sw=fs.readFileSync("app/sw.js","utf8");
  for(const file of ["share-auth.js","tools/media-notes/ssh-signaling.js","tools/media-notes/msie.js"]){
    assert.ok(pages.includes("app/"+file),file);
    assert.ok(sw.includes('"'+file+'"'),file);
  }
});
