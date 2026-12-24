"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const html=fs.readFileSync(path.join(__dirname,"../app/recorder/index.html"),"utf8");
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function fixture({nativePiP=true,face=true,previewReject=false,cameraReject=false,audio=false,deferStop=false}={}){
 const elements=new Map(),windowHandlers={};let requests=0,piPCalls=0,exitCalls=0,closed=0;const deferred=[],connections=[];
 const cameraTrack={stop(){this.stopped=true},addEventListener(){}},screenTrack={stop(){this.stopped=true},addEventListener(){}},screenAudio={kind:"audio",stop(){this.stopped=true}},micAudio={kind:"audio",stop(){this.stopped=true}},mixedAudio={kind:"audio",stop(){this.stopped=true}};
 class Stream {constructor(tracks){this.tracks=tracks}getTracks(){return this.tracks}getAudioTracks(){return this.tracks.filter(t=>t.kind==="audio")}getVideoTracks(){return this.tracks.filter(t=>t.kind!=="audio")}}
 const cam=new Stream([cameraTrack]),screen=new Stream(audio?[screenTrack,screenAudio]:[screenTrack]),mic=new Stream([micAudio]),records=[];
 function elem(id){if(elements.has(id))return elements.get(id);let e={id,hidden:false,disabled:false,checked:id==="face"?face:id==="mic"?audio:false,style:{},dataset:{},handlers:{},attrs:{},srcObject:null,
 addEventListener(n,h){this.handlers[n]=h},setPointerCapture(){},setAttribute(n,v){this.attrs[n]=v},
 getBoundingClientRect(){return {left:parseInt(this.style.left)||600,top:parseInt(this.style.top)||400,width:180,height:140}},
 pause(){this.paused=true},play(){this.mutedAtPlay=this.muted;this.volumeAtPlay=this.volume;return previewReject?Promise.reject(new Error("preview denied")):Promise.resolve()}
 };elements.set(id,e);return e}
 const doc={getElementById:elem,pictureInPictureEnabled:nativePiP,pictureInPictureElement:null,
 async exitPictureInPicture(){exitCalls++;this.pictureInPictureElement=null;elem("face-preview").handlers.leavepictureinpicture()}}
 const preview=elem("face-preview");
 if(nativePiP)preview.requestPictureInPicture=async()=>{piPCalls++;doc.pictureInPictureElement=preview;preview.handlers.enterpictureinpicture()};
 for(const id of ["self-view","show-self-view","pip-self-view","download","camera-download"])elem(id).hidden=true;
 class Recorder{constructor(stream){this.stream=stream;this.state="inactive";this.mimeType="video/webm";records.push(this)}static isTypeSupported(){return true}start(){this.state="recording"}stop(){this.state="inactive";this.ondataavailable({data:new Blob(["mock data"])});deferStop?deferred.push(()=>this.onstop()):queueMicrotask(()=>this.onstop())}}
 class AudioContext{constructor(){this.destination={speaker:true}}async resume(){}createMediaStreamDestination(){return {stream:new Stream([mixedAudio])}}createMediaStreamSource(stream){return {connect:destination=>connections.push({stream,destination})}}async close(){closed++}}
 const window={MediaRecorder:Recorder,AudioContext,innerWidth:800,innerHeight:600,addEventListener(n,h){windowHandlers[n]=h},focus(){}};
 vm.runInNewContext(script,{window,document:doc,navigator:{mediaDevices:{async getDisplayMedia(){return screen},async getUserMedia(options){requests++;if(options.audio)return mic;if(cameraReject)throw Error("camera denied");return cam}}},MediaStream:Stream,MediaRecorder:Recorder,Blob,URL:{createObjectURL(){return "blob:test"},revokeObjectURL(){}},console});
 const trigger=async(id,event="click",data={})=>{const fn=elem(id).handlers[event];if(fn)await fn(data);await Promise.resolve()};
 return {elem,trigger,records,doc,window,windowHandlers,cam,screen,cameraTrack,screenTrack,screenAudio,micAudio,mixedAudio,connections,deferred,closed:()=>closed,counts:()=>({requests,piPCalls,exitCalls})}
}
test("same face track supplies floating preview and separate recording; touch drag, clamp, dock and expand",async()=>{
 const f=fixture();await f.trigger("start");
 assert.equal(f.counts().requests,1);assert.equal(f.records.length,2);
 assert.equal(f.elem("face-preview").srcObject,f.cam);
 assert.equal(f.records[0].stream.getVideoTracks()[0],f.screenTrack);
 assert.equal(f.records[1].stream.getVideoTracks()[0],f.cameraTrack);
 assert.equal(f.elem("self-view").hidden,false);
 const data={pointerId:1,button:0,target:{closest:()=>null}};
 await f.trigger("self-view-handle","pointerdown",{...data,clientX:650,clientY:430});
 await f.trigger("self-view-handle","pointermove",{...data,clientX:200,clientY:160});
 assert.equal(f.elem("self-view").style.left,"150px");
 assert.equal(f.elem("self-view").style.top,"130px");
 await f.trigger("self-view-handle","pointermove",{...data,clientX:799,clientY:600});
 assert.equal(f.elem("self-view").style.left,"614px");
 await f.trigger("self-view-handle","pointerup",{...data,clientX:799,clientY:600});
 assert.equal(f.elem("self-view").dataset.docked,"true");
 assert.equal(f.elem("dock-self-view").attrs["aria-expanded"],"false");
 await f.trigger("dock-self-view");assert.equal(f.elem("self-view").dataset.docked,"false");
 assert.equal(f.elem("face-preview").srcObject,f.cam);
 await f.trigger("stop");assert.equal(f.elem("self-view").hidden,true);assert.equal(f.elem("face-preview").srcObject,null);
 assert.equal(f.elem("download").hidden,false);assert.equal(f.elem("camera-download").hidden,false);
 assert.equal(f.cameraTrack.stopped,true);assert.equal(f.screenTrack.stopped,true);
});
test("optional native picture-in-picture uses user gesture; exits on stop",async()=>{
 const f=fixture();await f.trigger("start");assert.equal(f.elem("pip-self-view").hidden,false);assert.equal(f.counts().piPCalls,0);
 await f.trigger("pip-self-view");assert.equal(f.doc.pictureInPictureElement,f.elem("face-preview"));
 assert.equal(f.elem("pip-self-view").textContent,"Return to page");
 await f.trigger("stop");assert.equal(f.counts().piPCalls,1);assert.equal(f.counts().exitCalls,1);
});
test("unsupported PiP, camera disabled or denied, and preview rejection preserve screen recording",async()=>{
 const f=fixture({nativePiP:false,previewReject:true});await f.trigger("start");
 assert.equal(f.elem("pip-self-view").hidden,true);assert.equal(f.records.length,2);assert.match(f.elem("preview-state").textContent,/face recorder can continue/);
 assert.equal(f.records[1].state,"recording");await f.trigger("stop");
 for(const opts of [{face:false},{cameraReject:true}]){
  const g=fixture(opts);await g.trigger("start");assert.equal(g.elem("self-view").hidden,true);assert.equal(g.records.length,1);assert.equal(g.records[0].state,"recording");await g.trigger("stop");
 }
});

test("preview is silent even during live playback; microphone and screen audio never monitor to speakers; stop releases resources before finalization",async()=>{
 const f=fixture({audio:true,deferStop:true});await f.trigger("start");
 const preview=f.elem("face-preview");
 assert.equal(preview.defaultMuted,true);assert.equal(preview.mutedAtPlay,true);assert.equal(preview.volumeAtPlay,0);
 preview.muted=false;preview.volume=1;await f.trigger("face-preview","volumechange");
 assert.equal(preview.muted,true);assert.equal(preview.volume,0);
 assert.equal(f.connections.length,2);
 assert.equal(f.connections[0].destination,f.connections[1].destination);
 assert.equal(f.connections[0].destination.speaker,undefined);
 assert.equal(f.records[0].stream.getAudioTracks()[0],f.mixedAudio);
 assert.equal(f.records[1].stream.getAudioTracks().length,0);
 await f.trigger("pip-self-view");await f.trigger("stop");
 assert.equal(f.elem("start").disabled,true);assert.equal(f.elem("download").hidden,true);
 for(const track of [f.cameraTrack,f.screenTrack,f.screenAudio,f.micAudio,f.mixedAudio])assert.equal(track.stopped,true);
 assert.equal(f.closed(),1);assert.equal(preview.paused,true);assert.equal(preview.srcObject,null);assert.equal(f.doc.pictureInPictureElement,null);
 for(const fn of f.deferred)fn();
 assert.equal(f.elem("download").hidden,false);assert.equal(f.elem("camera-download").hidden,false);assert.equal(f.closed(),1);
 assert.equal(f.elem("start").disabled,false);
});
