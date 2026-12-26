const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const {route}=require("../app/qr-scan.js"),D=require("../app/tools/media-notes/pair-debug.js"),P=require("../app/tools/media-notes/peer-link.js"),jsQR=require("../app/vendor/jsQR.js");
const official="https://johnrigler.github.io/mogwai/app/",ipfs="https://gateway.example/ipfs/bafy/app/",id="a".repeat(32);
test("scanner opens a pairing invite immediately on the current app origin and restricts schemes",()=>{
 const invite=P.invite(official+"tools/media-notes/?v=example",id);
 assert.deepEqual(route(invite,ipfs),{kind:"pair",id,url:ipfs+"tools/media-notes/#connect="+id});
 assert.deepEqual(route(id,official),{kind:"pair",id,url:official+"tools/media-notes/#connect="+id});
 assert.equal(route("https://example.com/",official).kind,"web");
 assert.equal(route("https://evil.example/#connect="+id,official).kind,"web");
 assert.equal(route("https://user:pass@example.com/",official).kind,"blocked");
 assert.equal(route("javascript:alert(1)",official).kind,"blocked");
 assert.equal(route("intent://app",official).kind,"blocked");
 assert.equal(route("http://example.com/",official).kind,"confirm");
 assert.equal(route("hello",official).kind,"text");
 assert.equal(route(official+"tools/media-notes/#connect=bad",official).kind,"blocked");
});
test("bundled QR decoder reads real Media Notes and Recorder invitations produced by Mogwai's generator",()=>{
 const el=()=>({children:[],setAttribute(){},setAttributeNS(){},appendChild(e){this.children.push(e);},hasChildNodes(){return this.children.length>0;},removeChild(e){this.children.pop();}});
 const sandbox={document:{documentElement:{tagName:"svg"},createElementNS:el},navigator:{userAgent:""},console};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../app/tools/media-notes/qrcode.min.js"),"utf8"),sandbox);
 for(const [path,kind] of [["tools/media-notes/","pair"],["recorder/","recorder-pair"]]){
 const link=kind==="recorder-pair"?require("../app/qr-scan.js").recorderCode(id):P.invite(official+path,id);
 const generator=new sandbox.QRCode(el(),{text:link,correctLevel:sandbox.QRCode.CorrectLevel.M});
 const matrix=generator._oQRCode,n=matrix.getModuleCount(),scale=5,margin=4,w=(n+margin*2)*scale,rgba=new Uint8ClampedArray(w*w*4).fill(255);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(matrix.isDark(y,x))for(let v=0;v<scale;v++)for(let u=0;u<scale;u++){
   const offset=(((y+margin)*scale+v)*w+(x+margin)*scale+u)*4;rgba[offset]=rgba[offset+1]=rgba[offset+2]=0;
 }
 if(kind==="recorder-pair"){assert.ok(link.length<=24);assert.ok(n<=29);}
 assert.equal(jsQR(rgba,w,w).data,link);
 assert.equal(route(jsQR(rgba,w,w).data,official).kind,kind);
 }
});
test("host and join FileProxy snapshots correlate without transmitting pairing secrets or content",async()=>{
 const saves=[],status=[];
 const make=role=>D.create({role,session:id,enabled:true,base:"https://fileproxy.example/fileproxy/",status:s=>status.push(s),
   fetcher:async(url,options)=>{if(url.endsWith("/ping"))return {ok:true,json:async()=>({ok:true,root:"/test/fileProxy",data_root:"/test/fileProxy/data"})};saves.push({url,options});return {ok:true,json:async()=>({ok:true})};}});
 const a=make("host"),b=make("join");await Promise.all([a.ready,b.ready]);
 assert.equal(a.trace,b.trace);assert.notEqual(a.trace,id);assert.equal(a.trace.length,64);
 a.record("signal-open");a.record("ice-state","connected");a.record("app-send","chat");
 b.record("app-receive","chat");b.record("app-send","private chat body");b.record("unknown","example leaked payload");
 await Promise.all([a.flush(),b.flush()]);
 assert.equal(saves.length,2);
 for(const {url,options} of saves){
   assert.equal(url,"https://fileproxy.example/fileproxy/save");
   assert.equal(options.credentials,"omit");
   assert.equal(options.referrerPolicy,"no-referrer");
   const {path,text}=JSON.parse(options.body),doc=JSON.parse(text);
   assert.match(path,/^data\/mogwai-debug\/webrtc\/[a-f0-9]{64}\/(host|join)-[a-f0-9]{24}\.json$/);
   assert.equal(doc.trace,a.trace);
   assert.ok(!options.body.includes(id)&&!options.body.includes("private chat body")&&!options.body.includes("example leaked payload"));
 }
 assert.ok(status.some(s=>s.startsWith("Saved to FileProxy")));
 a.disable();b.disable();a.record("app-send","chat");await a.flush();assert.equal(saves.length,2);
});
test("debug snapshot is bounded, safe, and deployments contain the QR and diagnostic assets",()=>{
 assert.deepEqual(D.sanitize("ice-state","192.168.1.23"),{event:"ice-state"});
 assert.equal(D.sanitize("candidate","secret"),null);
 const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8"),sw=read("app/sw.js"),pages=read(".github/workflows/mogwai-pages.yml");
 for(const entry of ["qr-scan.js","qr-scan.css","vendor/jsQR.js","tools/media-notes/pair-debug.js"]){assert.ok(sw.includes(entry));assert.ok(pages.includes("app/"+entry));}
 assert.match(read("app/tools/media-notes/pairing.js"),/function autoJoin\(id\)\{[\s\S]*?pair\(id\)/);
});

const S=require("../app/qr-scan.js");
test("camera crop tracks the exact centered 80% guide for portrait and landscape sources",()=>{
 assert.deepEqual(S.cropRect(1920,1080,400,300),{x:384,y:108,width:1152,height:864});
 assert.deepEqual(S.cropRect(1080,1920,300,400),{x:108,y:384,width:864,height:1152});
 assert.equal(S.cropRect(0,100,100,100),null);
});
test("native detector handles common product barcodes and keeps QR fallback",async()=>{
 let picked, results=[{format:"ean_13",rawValue:"0012345678905"}],fallbackCalls=0;
 class Detector{static async getSupportedFormats(){return ["ean_13","code_128","qr_code","unknown"];}constructor(options){picked=options.formats;}async detect(){return results;}}
 const load=async()=>{fallbackCalls++;return ()=>({format:"qr_code",value:"fallback"});};
 const d=await S.createDecoder(Detector,load);
 assert.deepEqual(picked,["qr_code","code_128","ean_13"]);
 assert.deepEqual(await d.decode({}),{format:"ean_13",value:"0012345678905"});
 results=[{format:"qr_code",rawValue:"one"},{format:"ean_13",rawValue:"two"}];
 assert.equal(await d.decode({}),null);assert.equal(fallbackCalls,0);
 const offline=await S.createDecoder(null,load);
 assert.deepEqual(offline.formats,["qr_code","ean_13","ean_8"]);assert.deepEqual(await offline.decode({}),{format:"qr_code",value:"fallback"});
});
test("scan receipt preserves type and leading zeros; only QR invites auto-navigate",()=>{
 const bar={format:"ean_13",value:"0012345678905"};
 assert.deepEqual(S.receiptFor(bar,official),{text:"0012345678905",scan_format:"ean_13"});
 const u=new URL(S.receiptURL(bar,official));
 assert.equal(u.origin,new URL(official).origin);
 assert.deepEqual(JSON.parse(new URLSearchParams(u.hash.slice(1)).get("share")),S.receiptFor(bar,official));
 assert.equal(S.actionFor({format:"code_128",value:id},official).kind,"text");
 assert.equal(S.actionFor({format:"qr_code",value:id},official).kind,"pair");
 assert.equal(S.receiptFor({format:"qr_code",value:"f".repeat(16)},official),null);
 assert.equal(S.receiptFor({format:"qr_code",value:"f".repeat(64)},official),null);
 assert.equal(S.receiptFor({format:"qr_code",value:"https://example.com/#wif=private"},official),null);
 assert.equal(S.normalizeDetection({format:"unknown",rawValue:"x"}),null);
 assert.equal(S.normalizeDetection({format:"qr_code",rawValue:"x".repeat(8193)}),null);
});
test("full-address QR beside a Chisel glyph offers an explicit chain viewer, not a payment",()=>{
 const btc="1111111111111111111114oLvT2",evm="0x"+"ab".repeat(20);
 for(const [value,page,label] of [[btc,"bitcoin.html","View Bitcoin address"],[evm,"polygon.html","View Polygon address"]]){
   const d={format:"qr_code",value},target=S.chiselAddressLink(d);
   assert.equal(target.label,label);
   assert.equal(new URL(target.url).pathname,"/chisel/"+page);
   assert.equal(new URLSearchParams(new URL(target.url).hash.slice(1)).get("address"),value);
   assert.equal(S.actionFor(d,official).kind,"text");
 }
 assert.equal(S.chiselAddressLink({format:"qr_code",value:"鷹"}),null);
 assert.equal(S.chiselAddressLink({format:"code_128",value:btc}),null);
});

test("software fallback decodes checksum-verified EAN-13, UPC-A as zero-prefixed EAN, and EAN-8 pixels",()=>{
 const L=["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
 const R=L.map(p=>p.replace(/[01]/g,x=>x==="0"?"1":"0")),G=R.map(p=>[...p].reverse().join(""));
 const parity=["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
 function render(value,rotate=false,reverse=false){
   const digits=[...value].map(Number),full=value.length===13,lead=full?digits.shift():0,n=full?6:4;
   let bits="0".repeat(10)+"101";
   for(let i=0;i<n;i++)bits+=(full&&parity[lead][i]==="G"?G:L)[digits[i]];
   bits+="01010";
   for(let i=n;i<digits.length;i++)bits+=R[digits[i]];
   bits+="101"+"0".repeat(10);
   if(reverse)bits=[...bits].reverse().join("");
   const w=bits.length*4,h=100,data=new Uint8ClampedArray(w*h*4).fill(255);
   for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(bits[Math.floor(x/4)]==="1"){
     const off=4*(rotate?x*h+y:y*w+x);data[off]=data[off+1]=data[off+2]=25;
   }
   return rotate?[data,h,w]:[data,w,h];
 }
 for(const [value,format] of [["4006381333931","ean_13"],["0036000291452","ean_13"],["55123457","ean_8"]]){
   assert.ok(S.validEAN(value));
   for(const [rotate,reverse] of [[false,false],[false,true],[true,false]]){
     assert.deepEqual(S.decodeRetail(...render(value,rotate,reverse)),{format,value});
   }
 }
 assert.equal(S.decodeRetail(...render("4006381333932")),null);
 assert.equal(S.decodeRetail(new Uint8ClampedArray(200*200*4).fill(255),200,200),null);
});

test("main scanner recognizes Recorder links; scoped scanner interprets bare IDs only as Recorder invitations",()=>{
 const S=require("../app/qr-scan.js"),link=official+"recorder/#connect="+id;
 assert.deepEqual(route(link,official),{kind:"recorder-pair",id,url:link});
 assert.deepEqual(route(link,ipfs),{kind:"recorder-pair",id,url:ipfs+"recorder/#connect="+id});
 assert.deepEqual(route(id,official,"recorder"),{kind:"recorder-pair",id,url:link});
 assert.equal(route(official+"recorder/#connect=bad",official).kind,"blocked");
 assert.equal(route(link+"&connect="+id,official).kind,"blocked");
 assert.equal(route("https://elsewhere.example/recorder/#connect="+id,official).kind,"web");
 assert.equal(S.receiptFor({format:"qr_code",value:link},official),null);
 assert.equal(S.actionFor({format:"code_128",value:id},official,"recorder").kind,"text");
 const html=fs.readFileSync(path.join(__dirname,"../app/recorder/index.html"),"utf8");
 assert.match(html,/data-mogwai-qr="recorder"/);assert.match(html,/src="..\/qr-scan\.js/);
});

test("compact Recorder QR round-trips all 128 bits, validates canonical Base58, and preserves legacy invites",()=>{
 for(const value of ["0".repeat(32),"0".repeat(30)+"01","00"+"ff".repeat(15),"ff".repeat(16),id,...Array.from({length:100},()=>require("node:crypto").randomBytes(16).toString("hex"))]){
   const code=S.recorderCode(value);
   assert.match(code,/^R:[1-9A-HJ-NP-Za-km-z]{16,22}$/);
   assert.equal(S.recorderId(code),value);
   assert.equal(S.recorderId(code.slice(2),true),value);
   assert.equal(S.recorderId(code.slice(2)), "");
   assert.deepEqual(route(code,official),{kind:"recorder-pair",id:value,url:P.invite(official+"recorder/",value)});
   assert.equal(route(code.slice(2),official,"recorder").id,value);
   assert.equal(S.receiptFor({format:"qr_code",value:code},official),null);
 }
 assert.equal(S.recorderCode("0".repeat(32)),"R:"+"1".repeat(16));
 for(const bad of ["R:","R:"+"z".repeat(22),"R:"+"0".repeat(22),"R:"+"1".repeat(23),"R:"+"1".repeat(15)]){
   assert.equal(S.recorderId(bad),"");assert.equal(route(bad,official).kind,"blocked");
 }
});
test("a native QR miss falls back to bundled decoder even when all software formats are native",async()=>{
 class Detector{static async getSupportedFormats(){return ["qr_code","ean_13","ean_8"];}async detect(){return [];}}
 const decoder=await S.createDecoder(Detector,async()=>()=>({format:"qr_code",value:S.recorderCode(id)}));
 assert.equal((await decoder.decode({})).value,S.recorderCode(id));
});

test("ICE diagnostics retain only permitted candidate classes and bounded standard error codes",()=>{
 assert.deepEqual(D.sanitize("ice-candidate-type","relay"),{event:"ice-candidate-type",detail:"relay"});
 assert.deepEqual(D.sanitize("ice-candidate-error","701"),{event:"ice-candidate-error",detail:"701"});
 assert.deepEqual(D.sanitize("ice-candidate-error","400"),{event:"ice-candidate-error",detail:"400"});
 assert.deepEqual(D.sanitize("ice-candidate-error","192.168.1.1"),{event:"ice-candidate-error"});
 assert.deepEqual(D.sanitize("ice-candidate-type","candidate:private"),{event:"ice-candidate-type"});
 assert.deepEqual(D.sanitize("ice-candidate-error","702"),{event:"ice-candidate-error"});
});

test("direct PeerJS QR invitation is narrowly routed and never saved as a receipt",()=>{
 const S=require("../app/qr-scan.js"),base="https://johnrigler.github.io/mogwai/app/",id="a".repeat(32);
 const u=base+"tools/media-notes/#direct-peer="+id;
 assert.deepEqual(S.route(u,base),{kind:"direct-pair",id,url:u});
 assert.equal(S.route(u+"&direct-peer="+id,base).kind,"blocked");
 assert.equal(S.route(u+"&connect="+id,base).kind,"blocked");
 assert.equal(S.route(u.replace(id,"bad"),base).kind,"blocked");
 assert.equal(S.receiptFor({format:"qr_code",value:u},base),null);
 assert.equal(S.route("https://example.org/#direct-peer="+id,base).kind,"web");
});
