const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const remote=require('../app/tools/remote-services/remote-services.js');
const token='fixture_dedicated_remote_token_123456789';
const item={schema:'mogwai-share-v1',id:'12345678-1234-4321-8abc-0123456789ab',receivedAt:'2026-12-24T00:00:00.000Z',fields:{share_url:'https://github.com/johnrigler/mogwai'}};
test('remote hostname uses exact HTTPS origin, fixed body, and no local fallback',async()=>{
  let calls=0;
  const result=await remote.hostname(token,async(url,opts)=>{
    ++calls;
    assert.equal(url,'https://rigler.org/fileproxy/v1/mogwai-remote/hostname');
    assert.equal(opts.method,'POST');
    assert.equal(opts.body,'{}');
    assert.equal(opts.headers.Authorization,'Bearer '+token);
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    return {ok:true,status:200,json:async()=>({ok:true,hostname:'rigler',operation:'hostname',transport:'https'})};
  });
  assert.deepEqual(result,{hostname:'rigler',transport:'https'});assert.equal(calls,1);
});
test('invalid credentials, missing deployment, refused token and unexpected response fail closed',async()=>{
  await assert.rejects(()=>remote.hostname('bad',()=>assert.fail('network')),/dedicated/);
  for(const [status,msg] of [[404,/not deployed/],[403,/rejected/],[503,/unavailable/]]) {
    await assert.rejects(()=>remote.hostname(token,async()=>({ok:false,status})),msg);
  }
  await assert.rejects(()=>remote.hostname(token,async()=>({ok:true,status:200,json:async()=>({ok:true,hostname:'<script>',operation:'hostname',transport:'https'})})),/Unexpected/);
  await assert.rejects(()=>remote.hostname(token,async()=>{throw TypeError('offline')}),/No localhost/);
});
test('remote inbox uses same private queue and original Bada-style fields',async()=>{
  let count=0;
  const result=await remote.queue(item,token,{writeFileProxy:async(row,base,supplied,daisy,privateOnly)=>{
    count++;
    assert.deepEqual(row,item);
    assert.equal(base,'https://rigler.org/fileproxy');
    assert.equal(supplied,token);
    assert.equal(privateOnly,true);
    return {state:'queued',target:'daisy_2026/52/mogwai/inbox/example.json'};
  }},{});
  assert.equal(result.state,'queued');assert.equal(count,1);
  await assert.rejects(()=>remote.queue(item,token,{writeFileProxy:async()=>({state:'local'})},{}),/not confirmed/);
});
test('remembered token reused only for exact rigler base',()=>{
  const storage={};const inbox={rememberedToken:(s,b)=>{assert.equal(s,storage);assert.equal(b,remote.BASE);return token}};
  assert.equal(remote.credential('',storage,inbox),token);
  assert.equal(remote.credential(token,storage,inbox),token);
});
test('main menu, distinct mode, explicit Pages staging and offline shell',()=>{
  const read=p=>fs.readFileSync(p,'utf8');
  assert.match(read('app/index.html'),/href="\.\/tools\/remote-services\/">Remote Services/);
  const html=read('app/tools/remote-services/index.html');
  assert.match(html,/option value="remote"/);assert.match(html,/option value="local"/);
  assert.match(html,/id="local-panel" class="panel" hidden/);
  assert.match(html,/id="hostname"/);assert.match(html,/id="queue"/);
  assert.match(read('.github/workflows/mogwai-pages.yml'),/cp app\/tools\/remote-services\/index.html app\/tools\/remote-services\/remote-services.js/);
  assert.match(read('app/sw.js'),/tools\/remote-services\/remote-services.js/);
});

test("enrolled device can queue from Remote Services without bearer token",async()=>{
  globalThis.MogwaiShareAuth={authorization(){}};
  try{
    assert.equal(remote.credential("",{}, {rememberedToken:()=>""},true),"");
    const result=await remote.queue(item,"",{writeFileProxy:async(row,base,credential,daisy,privateOnly)=>{
      assert.deepEqual(row,item);assert.equal(credential,"");assert.equal(base,remote.BASE);assert.equal(privateOnly,true);
      return {state:"queued"};
    }},{});
    assert.equal(result.state,"queued");
  }finally{delete globalThis.MogwaiShareAuth;}
});
