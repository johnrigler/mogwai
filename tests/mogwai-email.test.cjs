const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const mail=require("../app/tools/email/email.js");
const TOKEN="fixture_mail_header_token_1234567890123456";
const TOKEN_2="fixture_second_mail_token_9876543210123456";
const P=mail.DEFAULT_PROFILE;
const Q={id:"alternate",label:"Alternate test",account:"reader@example.test",base:"https://example.test/bridge"};
const HOSTILE="<img src=https://example.test/pixel onerror=alert(1)> <script>bad()</script>";
const payload=(account=P.account)=>({ok:true,schema:"mogwai-inbox-v1",account,total:4,validity:123,messages:[
  {uid:45,seen:false,from:HOSTILE,subject:HOSTILE,date:"Wed, 23 Dec 2026 00:00:00 +0000"}
]});
const response=(value,status=200,type="application/json")=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":type}});
const store=()=>{const values=new Map();return {values,getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};};

test("manual remote request uses only exact profile endpoint, mail token and fixed body",async()=>{
  let calls=0;
  const c=mail.createClient([P,Q],async(url,options)=>{
    ++calls;
    assert.equal(url,Q.base+"/v1/mogwai-remote/mail/headers");
    assert.equal(options.method,"POST");
    assert.deepEqual(options.headers,{"Content-Type":"application/json","X-FileProxy-Token":TOKEN_2});
    assert.equal(options.body,"{}");
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    assert.equal(options.cache,"no-store");
    assert.equal(options.referrerPolicy,"no-referrer");
    return response(payload(Q.account));
  });
  assert.equal(calls,0);
  const result=await c.refresh(Q.id,TOKEN_2);
  assert.deepEqual(result,{total:4,validity:123,messages:payload(Q.account).messages});
  assert.equal(calls,1);
  await assert.rejects(()=>c.refresh("unregistered",TOKEN),/Unknown trusted/);
  await assert.rejects(()=>c.refresh(P.id,"bad"),/dedicated mail-header/);
  assert.equal(calls,1);
});

test("trusted profiles require explicit HTTPS origin; no loopback, userinfo or override",()=>{
  for(const base of ["http://127.0.0.1:1132","https://localhost","https://127.0.0.1","https://[::1]","https://evil.example@rigler.org/fileproxy","https://rigler.org/fileproxy?x=1","https://rigler.org/#x","https://rigler.org:1234/fileproxy"]){
    assert.throws(()=>mail.createClient([{...P,base}],()=>assert.fail("network")));
  }
  assert.throws(()=>mail.createClient([P,{...Q,id:P.id}],()=>assert.fail("network")),/Duplicate/);
  assert.throws(()=>mail.createClient([{...P,id:123}],()=>assert.fail("network")));
});

test("one dedicated profile's saved token never flows to a different origin or mailbox",()=>{
  const storage=store(), oldShare="mogwai.share-token.v1";
  storage.setItem(oldShare,"existing-share-value");
  mail.remember(storage,P,TOKEN);
  mail.remember(storage,Q,TOKEN_2);
  assert.equal(mail.remembered(storage,P),TOKEN);
  assert.equal(mail.remembered(storage,Q),TOKEN_2);
  assert.equal(mail.remembered(storage,{...P,account:Q.account}),"");
  assert.equal(mail.remembered(storage,{...P,base:Q.base}),"");
  mail.forget(storage,P);
  assert.equal(mail.remembered(storage,P),"");
  assert.equal(mail.remembered(storage,Q),TOKEN_2);
  assert.equal(storage.getItem(oldShare),"existing-share-value");
});

test("response validation rejects wrong mailbox, overflow, invalid uid/count, duplicate and body fields",async()=>{
  const base=payload(), row=base.messages[0];
  for(const invalid of [
    {...base,account:Q.account},
    {...base,schema:"wrong-schema"},
    {...base,ok:false},
    {...base,total:0},
    {...base,total:-1},
    {...base,validity:0},
    {...base,validity:4294967296},
    {...base,total:99,messages:Array.from({length:41},(_,i)=>({...row,uid:i+1}))},
    {...base,messages:[row,row]},
    {...base,messages:[{...row,uid:0}]},
    {...base,messages:[{...row,uid:"45"}]},
    {...base,messages:[{...row,seen:1}]},
    {...base,messages:[{...row,subject:"x".repeat(501)}]},
    {...base,messages:[{...row,body:"private",attachments:[]}]},
    {...base,extra:"private"}
  ]){
    assert.throws(()=>mail.headers(invalid,P),/Unexpected/);
  }
  const c=mail.createClient([P],async()=>response(base,200,"text/html"));
  await assert.rejects(()=>c.refresh(P.id,TOKEN),/Unexpected/);
  const long=mail.createClient([P],async()=>response({padding:"x".repeat(256*1024+1)}));
  await assert.rejects(()=>long.refresh(P.id,TOKEN),/oversized|exceeds limit/);
});

test("remote failure never retries or reads a server's error text",async()=>{
  for(const [code,expected] of [[403,/token rejected/],[404,/not deployed/],[503,/unavailable/]]){
    let called=0;
    const c=mail.createClient([P],async()=>{++called;return {ok:false,status:code,get body(){assert.fail("error body read")}};});
    await assert.rejects(()=>c.refresh(P.id,TOKEN),expected);assert.equal(called,1);
  }
  let called=0;
  const c=mail.createClient([P],async()=>{++called;throw Error(TOKEN);});
  await assert.rejects(()=>c.refresh(P.id,TOKEN),error=>/No localhost fallback/.test(error.message)&&!error.message.includes(TOKEN));
  assert.equal(called,1);
});

function dom(){
  class Element{
    constructor(tag,id){this.tagName=tag;this.id=id;this.children=[];this.handlers={};this.value="";this.checked=false;this.hidden=false;this.disabled=false;this.textContent="";}
    set innerHTML(_){assert.fail("Mail rendered as HTML");}
    addEventListener(name,fn){this.handlers[name]=fn;}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    async emit(name){return this.handlers[name]?.({preventDefault(){}});}
  }
  const ids=["mail-mode","mail-profile","mail-token","mail-remember","mail-headers","mail-status","mail-refresh","mail-account","mail-credential-status","mail-remote","mail-local","mail-native","mail-forget","mail-refresh-form"];
  const map=Object.fromEntries(ids.map(id=>[id,new Element("element",id)]));map["mail-mode"].value="remote";
  const document={getElementById:id=>{assert.ok(map[id],id);return map[id];},createElement:tag=>new Element(tag)};
  return {document,map};
}

test("mount never auto-fetches; renders only text and clears on mode/profile changes",async()=>{
  const {document,map:m}=dom(),storage=store();let calls=0;
  const c=mail.createClient([P,Q],async(url,opts)=>{
    calls++;
    if(calls===1){assert.equal(url,P.base+"/v1/mogwai-remote/mail/headers");assert.equal(opts.headers["X-FileProxy-Token"],TOKEN);return response(payload());}
    assert.equal(url,Q.base+"/v1/mogwai-remote/mail/headers");assert.equal(opts.headers["X-FileProxy-Token"],TOKEN_2);return response(payload(Q.account));
  });
  let pagehide;mail.mount(document,{storage,client:c,onPageHide:fn=>pagehide=fn});
  assert.equal(calls,0);assert.equal(m["mail-headers"].hidden,true);
  m["mail-token"].value=TOKEN;
  m["mail-remember"].checked=true;
  await m["mail-refresh-form"].emit("submit");
  assert.equal(calls,1);assert.equal(m["mail-headers"].hidden,false);
  const item=m["mail-headers"].children[0];
  assert.equal(item.children[0].textContent,HOSTILE);
  assert.equal(item.children[1].textContent,"From: "+HOSTILE);
  assert.equal(storage.values.size,1);
  assert.deepEqual([...storage.values.values()],[TOKEN]);
  assert.equal(m["mail-token"].value,"");
  m["mail-mode"].value="local";await m["mail-mode"].emit("change");
  assert.equal(m["mail-local"].hidden,false);assert.equal(m["mail-remote"].hidden,true);
  await m["mail-refresh-form"].emit("submit");assert.equal(calls,1);
  m["mail-mode"].value="native";await m["mail-mode"].emit("change");
  assert.equal(m["mail-native"].hidden,false);assert.equal(m["mail-headers"].children.length,0);
  m["mail-mode"].value="remote";await m["mail-mode"].emit("change");
  m["mail-profile"].value=Q.id;await m["mail-profile"].emit("change");
  assert.equal(m["mail-token"].value,"");assert.equal(m["mail-remember"].checked,false);
  await m["mail-refresh-form"].emit("submit");assert.equal(calls,1,"Must not reuse prior profile token");
  m["mail-token"].value=TOKEN_2;await m["mail-refresh-form"].emit("submit");
  assert.equal(calls,2);
  assert.deepEqual([...storage.values.values()],[TOKEN],"Second token not remembered");
  pagehide();assert.equal(m["mail-headers"].children.length,0);
  m["mail-profile"].value=P.id;await m["mail-profile"].emit("change");
  await m["mail-forget"].emit("click");assert.equal(storage.values.size,0);
});

test("late response after profile switch is discarded even if network ignores abort",async()=>{
  const {document,map:m}=dom(),storage=store();let resolve;
  const c=mail.createClient([P,Q],()=>new Promise(r=>{resolve=r}));
  mail.mount(document,{storage,client:c,onPageHide:()=>{}});
  m["mail-token"].value=TOKEN;m["mail-remember"].checked=true;
  const pending=m["mail-refresh-form"].emit("submit");
  m["mail-profile"].value=Q.id;await m["mail-profile"].emit("change");
  resolve(response(payload()));
  await pending;
  assert.equal(m["mail-headers"].children.length,0);assert.equal(m["mail-headers"].hidden,true);
  assert.equal(storage.values.size,0);
});

test("Email is integrated in both launchers, retains old links, and is explicitly published",()=>{
  const read=p=>fs.readFileSync(p,"utf8");
  const html=read("app/tools/email/index.html");
  for(const mode of ["remote","local","native"])assert.match(html,new RegExp('option value="'+mode+'"'));
  assert.match(html,/connect-src https:\/\/rigler.org/);
  assert.match(html,/cat ~\/\.config\/fileproxy\/mogwai-mail-token/);
  assert.match(html,/http:\/\/127\.0\.0\.1:1132\/rigler-inbox/);
  assert.match(html,/intent:\/\/inbox/);
  assert.match(read("app/index.html"),/href="\.\/tools\/email\/">Open browser inbox/);
  assert.match(read("app/tools/remote-services/index.html"),/href="\.\.\/email\/">Open Email/);
  assert.match(read(".github/workflows/mogwai-pages.yml"),/cp app\/tools\/email\/index.html app\/tools\/email\/email.js/);
  assert.match(read("app/sw.js"),/tools\/email\/email.js/);
  assert.match(read(".github/workflows/mogwai-share.yml"),/tests\/mogwai-email.test.cjs/);
});
