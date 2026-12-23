'use strict';
// Deterministic DOM/Canvas model: exercise the real inline application JS.
// CSS layout and browser raster output still need a real device/browser check.
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const vm=require('node:vm');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const html=readFileSync(resolve(__dirname,'../app/tools/image-factory/index.html'),'utf8');
const [markup,script]=html.split('<script>');
const panelIds=['actions','perspective','animation','geometry-window','color-window','print'];

function model(width,height,dpr=1){
 const registry=new Map(),frames=[],downloads=[],canvases=[],box={width,height};
 class Element{
  constructor(tag='div'){this.tag=tag;this.style={};this.dataset={};this.attributes={};this.children=[];this.events=new Map();this.hidden=false;this.value='';this.textContent=''}
  set id(value){this._id=value;registry.set(value,this)}
  get id(){return this._id}
  append(...nodes){this.children.push(...nodes);for(const n of nodes)if(n instanceof Element)n.parent=this}
  remove(){}
  contains(el){return el===this||this.children.some(c=>c instanceof Element&&c.contains(el))}
  setAttribute(k,v){this.attributes[k]=String(v)}
  getAttribute(k){return this.attributes[k]}
  addEventListener(k,f){const fs=this.events.get(k)||[];fs.push(f);this.events.set(k,fs)}
  emit(k,event={}){for(const f of this.events.get(k)||[])f({target:this,preventDefault(){event.prevented=true},...event})}
  click(){return this.onclick?.()}
  focus(){this.focused=true}
  setPointerCapture(id){this.captured=id}
  hasPointerCapture(id){return this.captured===id}
  releasePointerCapture(id){if(this.hasPointerCapture(id)){this.captured=undefined;this.emit('lostpointercapture',{pointerId:id})}}
  querySelector(sel){return this.selectors?.[sel]}
  querySelectorAll(sel){return this.collections?.[sel]||[]}
  get clientWidth(){return box.width}
  get clientHeight(){return box.height}
  get offsetWidth(){return panelIds.includes(this.id)?Math.min(box.width-16,box.width<=460?310:318):box.width}
  get offsetHeight(){
   if(this.dataset.collapsed==='true')return 54;
   const nominal=this.id==='actions'?190:380;
   return Math.min(nominal,parseFloat(this.style.maxHeight)||nominal);
  }
  get offsetLeft(){return parseFloat(this.style.left)||0}
  get offsetTop(){return parseFloat(this.style.top)||0}
  getBoundingClientRect(){return this.id==='toolbar'?{top:8,bottom:52,left:8,width:box.width-16,height:44}:{top:this.offsetTop,left:this.offsetLeft,width:this.offsetWidth,height:box.height,bottom:box.height}}
 }
 class Canvas extends Element{
  constructor(){super('canvas');this.width=0;this.height=0;canvases.push(this);this.strokes=0;this.context={fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke:()=>this.strokes++}}
  getContext(){return this.context}
  toBlob(callback,mime){callback(new Blob(['modeled canvas'],{type:mime}))}
 }
 for(const match of markup.matchAll(/\bid="([^"]+)"/g)){assert(!registry.has(match[1]),'duplicate id '+match[1]);const el=match[1]==='preview'?new Canvas():new Element();el.id=match[1]}
 const $=id=>registry.get(id);
 const panels=panelIds.map(id=>{
  const panel=$(id),body=$(id+'-body'),drag=new Element('button'),collapse=new Element('button'),close=new Element('button');
  drag.textContent=id;panel.hidden=true;
  panel.append(drag,collapse,close,body);
  panel.selectors={'.window-drag':drag,'.window-collapse':collapse,'.window-close':close,'.panel-body':body};
  return panel;
 });
 const launcher=panels.map(panel=>{const item=new Element('button');item.dataset.window=panel.id;item.setAttribute('aria-pressed','false');return item});
 $('factory').collections={'.panel':panels};
 $('windowMenu').collections={'[data-window]':launcher};$('windowMenu').hidden=true;
 Object.entries({width:2700,height:1100,motion:'depth',amplitude:35,seconds:3,gifWidth:720,fps:12}).forEach(([id,v])=>$(id).value=String(v));
 const document=new Element();document.getElementById=$;document.createTextNode=s=>s;document.body=new Element();
 document.createElement=tag=>tag==='canvas'?new Canvas():tag==='a'?Object.assign(new Element('a'),{click(){downloads.push({name:this.download,url:this.href})}}):new Element(tag);
 const window=new Element();window.devicePixelRatio=dpr;window.visualViewport=new Element();
 const blobs=new Map();let blobId=0;
 const context=vm.createContext({document,window,TextEncoder,Blob,Uint8Array,
  requestAnimationFrame:fn=>{frames.push(fn);return frames.length},performance:{now:()=>1000},
  URL:{createObjectURL:b=>{const u='blob:'+ ++blobId;blobs.set(u,b);return u},revokeObjectURL(){}},
  setTimeout:()=>0,console});
 vm.runInContext(script.split('</script>')[0],context,{filename:'image-factory/index.html'});
 function flush(){while(frames.length)frames.shift()(1000)}
 function resize(w,h){box.width=w;box.height=h;window.emit('resize');flush()}
 function open(id){const i=panelIds.indexOf(id);$('windows').click();launcher[i].click();assert(!$(id).hidden);assert.equal(launcher[i].getAttribute('aria-pressed'),'true');return $(id)}
 function contain(panel){assert(panel.offsetLeft>=8);assert(panel.offsetTop>=58);assert(panel.offsetLeft+panel.offsetWidth<=box.width-8);assert(panel.offsetTop+panel.offsetHeight<=box.height-8)}
 flush();
 return {$,context,frames,downloads,canvases,blobs,panels,launcher,flush,resize,open,contain,box};
}
test('preview starts maximally aspect-fit, with all six tool windows dismissed',()=>{
 assert.match(markup,/class="stage"[^>]*><canvas id="preview"/);
 assert.match(markup,/\.stage\{position:absolute;inset:0;display:grid;place-items:center/);
 for(const [w,h] of [[390,844],[844,390],[1280,800],[320,568]]){
  const { $,panels,open,flush}=model(w,h,2);
  const c=$('preview'),cw=parseFloat(c.style.width),ch=parseFloat(c.style.height);
  assert(Math.abs(cw/ch-2700/1100)<1e-8);
  assert(cw<=w+1e-8&&ch<=h+1e-8);
  assert(Math.abs(cw-w)<1e-8||Math.abs(ch-h)<1e-8);
  assert(panels.every(p=>p.hidden));
  assert.equal(c.strokes,1600);
  open('print');$('square').click();flush();
  assert.equal(parseFloat(c.style.width),Math.min(w,h));
  assert.equal(c.style.width,c.style.height);
 }
});
test('floating panels independently open, drag, collapse, reopen, clamp on rotate, and hide',()=>{
 const {$,panels,open,contain,resize,launcher}=model(390,844);
 const actions=open('actions'),panel=open('perspective');contain(actions);contain(panel);
 const handle=panel.querySelector('.window-drag'),collapse=panel.querySelector('.window-collapse'),close=panel.querySelector('.window-close');
 const startY=panel.offsetTop,startX=panel.offsetLeft;
 handle.emit('pointerdown',{isPrimary:true,button:0,pointerId:1,clientX:startX+40,clientY:startY+15});
 handle.emit('pointermove',{pointerId:1,clientX:140,clientY:startY-130});
 handle.emit('pointerup',{pointerId:1});
 assert(panel.offsetTop<startY);contain(panel);assert.equal(handle.captured,undefined);
 const before=panel.offsetLeft;handle.emit('keydown',{key:'ArrowLeft'});assert(panel.offsetLeft<=before);
 const depth=$('p_depth');depth.value='42';depth.emit('input');
 collapse.click();
 assert.equal(panel.dataset.collapsed,'true');assert(panel.querySelector('.panel-body').hidden);assert.equal(collapse.getAttribute('aria-expanded'),'false');
 collapse.click();assert(!panel.querySelector('.panel-body').hidden);assert.equal(depth.value,'42');contain(panel);
 const previous={x:panel.offsetLeft,y:panel.offsetTop};
 close.click();assert(panel.hidden);assert(!actions.hidden);assert.equal(launcher[1].getAttribute('aria-pressed'),'false');
 open('perspective');assert.equal(panel.offsetLeft,previous.x);assert.equal(panel.offsetTop,previous.y);assert.equal(depth.value,'42');
 resize(844,390);contain(panel);contain(actions);
 resize(390,844);contain(panel);contain(actions);
 $('windows').click();$('hideWindows').click();assert(panels.every(p=>p.hidden));assert($('windowMenu').hidden);
});
test('PNG still uses selected full dimensions and GIF still carries actual GIF89a dimensions and looping extension',async()=>{
 const {$,open,flush,canvases,downloads,blobs,context}=model(390,844);
 open('print');$('width').value='200';$('height').value='100';$('width').emit('input');flush();
 open('actions');await $('save').onclick();
 const c=canvases.at(-1),save=downloads.at(-1);
 assert.equal(c.width,200);assert.equal(c.height,100);
 assert.equal(save.name,'dark-star-200x100.png');
 assert.equal(blobs.get(save.url).type,'image/png');
 const gif=await vm.runInContext("(()=>{const e=gifEncoder(2,1,5);e.frame(new Uint8Array([255,0,0,255,0,0,255,255]));return e.finish();})()",context).arrayBuffer();
 const bytes=Buffer.from(gif);
 assert.equal(bytes.subarray(0,6).toString(),'GIF89a');
 assert.equal(bytes.readUInt16LE(6),2);assert.equal(bytes.readUInt16LE(8),1);
 assert(bytes.includes(Buffer.from('NETSCAPE2.0')));assert.equal(bytes.at(-1),0x3b);
});
