"use strict";
const {test} = require("node:test"), assert = require("node:assert/strict");
const {readFileSync} = require("node:fs"), path = require("node:path");
const {sceneURL,parse,bundleText,reaction,bytes,sceneKey} = require("../app/watch-scenes.js");
require("../app/core.js");
const {chiselURL,opReturnBytes} = globalThis.MogwaiShare;
const {sectionFor} = require("../app/sections.js");
const base = "https://example.invalid/ipfs/cid/app/index.html?update=123#watch";
const scene = {id:"abcDEf_12-3",seconds:90};
test("a scene and a reply round trip without carrying a session token, path changes or a share envelope",()=>{
  const invite = new URL(sceneURL(base,scene));
  assert.equal(invite.href,"https://example.invalid/ipfs/cid/app/#scene=abcDEf_12-3.90");
  assert.deepEqual(parse(invite.hash),scene);
  assert.equal(sectionFor(invite.hash),"watch");
  const reply = "Why? 阿 + & # = % 🕊";
  const message = new URL(sceneURL(base,scene,reply));
  assert.deepEqual(parse(message.hash),{...scene,reply});
  assert.equal(message.search,"");
  assert.equal(sectionFor(message.hash),"watch");
  assert.equal(sectionFor("#share=scene=abcDEf_12-3.90"),"home");
});
test("reject ambiguous or out of bounds scene codes, extra actions and multiline replies",()=>{
  for(const frag of ["#scene=bad.2","#scene=abcDEf_12-3.-1","#scene=abcDEf_12-3.02",
    "#scene=abcDEf_12-3.2147483648","#scene=abcDEf_12-3.9&reply=",
    "#scene=abcDEf_12-3.1&reply=1&reply=2","#scene=abcDEf_12-3.1&scene=abcDEf_12-3.1",
    "#scene=abcDEf_12-3.1&url=https://example.invalid","#scene=abcDEf_12-3.1&reply=ok%0Aother",
    "#scene=abcDEf_12-3.1&reply="+"x".repeat(161)])assert.equal(parse(frag),null,frag);
  assert.throws(()=>sceneKey({...scene,seconds:NaN}));
  assert.throws(()=>reaction("a\u2028b"));
  assert.throws(()=>reaction("🕊".repeat(41)));
  assert.equal(reaction("🕊".repeat(40)).length,80);
});
test("a single timed bundle respects the existing Chisel byte limit without truncation",()=>{
  const text = bundleText(scene,["Why?","我也是"]);
  assert.equal(text,"https://youtu.be/abcDEf_12-3?t=90\nWhy?\n我也是");
  const exact=bundleText(scene,["x".repeat(80-bytes(bundleText(scene,[]))-1)]);
  assert.equal(opReturnBytes(exact),80);
  const url=new URL(chiselURL("https://example.invalid/chisel/",text));
  assert.equal(url.searchParams.get("mode"),"send");
  assert.equal(new URLSearchParams(url.hash.slice(1)).get("opreturn"),text);
  assert.throws(()=>chiselURL(url.href,exact+"!"),/81 bytes/);
});
test("watch scene scripts are staged and cached with the existing QR generator",()=>{
  const read=p=>readFileSync(path.join(__dirname,"..",p),"utf8");
  for(const name of ["watch-scenes.js","tools/media-notes/qrcode.min.js"]){
    assert.ok(read("app/index.html").includes(name));
    assert.ok(read("app/sw.js").includes(name));
    assert.ok(read(".github/workflows/mogwai-pages.yml").includes("app/"+name));
  }
});

const vm = require("node:vm"), decodeQR = require("../app/vendor/jsQR.js");
function watch(hash){
  const fields = new Map(), opened=[], generated=[];
  const element = () => ({
    value:"",children:[],hidden:true,scrollIntoView(){},
    setAttribute(){},removeAttribute(){},setAttributeNS(){},
    appendChild(child){this.children.push(child);},append(child){this.children.push(child);},
    hasChildNodes(){return this.children.length>0;},removeChild(){this.children.pop();},
    replaceChildren(){this.children.length=0;}
  });
  const get = id => {
    if(!fields.has(id)) fields.set(id,element());
    return fields.get(id);
  };
  const page = {
    URL,URLSearchParams,TextEncoder,location:new URL("https://example.invalid/app/"+hash),
    navigator:{userAgent:""},document:{documentElement:{tagName:"svg"},createElement:element,
      createElementNS:element,getElementById:get},
    addEventListener(){},MogwaiShare:globalThis.MogwaiShare,
    MogwaiCueViewer:{scene:()=>scene},open:(...args)=>opened.push(args)
  };
  page.window=page;
  get("chisel-url").value="https://example.invalid/chisel/";
  const run=file=>vm.runInNewContext(readFileSync(path.join(__dirname,"../app",file),"utf8"),page);
  run("tools/media-notes/qrcode.min.js");
  const QR=page.QRCode;
  page.QRCode=function(...args){const q=new QR(...args);generated.push(q._oQRCode);return q;};
  page.QRCode.CorrectLevel=QR.CorrectLevel;
  run("watch-scenes.js");
  function readCode(){
    const m=generated.at(-1),n=m.getModuleCount(),s=5,w=(n+8)*s;
    const pixels=new Uint8ClampedArray(w*w*4).fill(255);
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(m.isDark(y,x)){
      for(let dy=0;dy<s;dy++)for(let dx=0;dx<s;dx++){
        const i=4*((y*s+dy+4*s)*w+x*s+dx+4*s);
        pixels.fill(0,i,i+3);
      }
    }
    return decodeQR(pixels,w,w).data;
  }
  return {page,opened,readCode,el:name=>get("scene-"+name)};
}
test("two independent Watch contexts exchange real QR codes; only reviewed replies enter the draft",()=>{
  const host=watch("#watch");
  host.el("mark").onclick();
  const invitation=host.readCode();
  const phone=watch(new URL(invitation).hash);
  assert.equal(phone.el("panel").hidden,false);
  assert.equal(phone.el("show").hidden,false);
  assert.equal(phone.el("invite").hidden,true);
  phone.el("text").value="Why? 我也是";
  phone.el("show").onclick();
  const reply=phone.readCode();
  const scan=host.page.MogwaiWatchScenes.scan;
  assert.equal(scan("https://unrelated.invalid/"+new URL(reply).hash),false);
  assert.equal(scan(sceneURL(host.page.location.href,{...scene,seconds:91},"Wrong scene")),true);
  assert.equal(host.el("review").hidden,true);
  assert.equal(scan(reply),true);
  assert.equal(host.el("incoming").textContent,"Why? 我也是");
  assert.equal(host.el("bundle").hidden,true);
  assert.equal(host.opened.length,0);
  host.el("accept").onclick();
  assert.equal(host.el("review").hidden,true);
  assert.equal(host.el("bundle").hidden,false);
  assert.equal(host.el("preview").textContent,bundleText(scene,["Why? 我也是"]));
  host.el("draft").onclick();
  assert.equal(host.opened.length,1);
  assert.equal(new URLSearchParams(new URL(host.opened[0][0]).hash.slice(1)).get("opreturn"),host.el("preview").textContent);
  assert.equal(host.opened[0][1],"_blank");
  host.el("text").value="x".repeat(80);
  host.el("form").onsubmit({preventDefault(){}});
  assert.equal(host.el("draft").disabled,true);
  assert.equal(host.el("bundle").hidden,false);
  host.el("list").children[1].children[0].onclick();
  assert.equal(host.el("draft").disabled,false);
});
