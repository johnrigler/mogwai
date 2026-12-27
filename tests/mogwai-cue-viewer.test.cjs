"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const {youtubeId,createControl}=require("../app/cue-viewer");
test("only official HTTPS video IDs and links are accepted",()=>{
 const id="abcdefghijk";
 for(const url of [id,"https://youtu.be/"+id,"https://www.youtube.com/watch?v="+id,"https://www.youtube.com/shorts/"+id])assert.equal(youtubeId(url),id);
 for(const url of ["https://youtube.com.evil.test/watch?v="+id,"http://youtu.be/"+id,"https://x@youtu.be/"+id,"https://youtu.be:222/"+id,"https://youtu.be/"+id+"/other","javascript:alert(1)","https://youtube.com/playlist?list="+id])assert.throws(()=>youtubeId(url));
});
test("fresh confirmed Go and Standby only operate an explicitly enabled ready viewer",()=>{
 let visible=true,actions=[];
 const c=createControl({visible:()=>visible,apply:v=>actions.push(v)});
 assert.equal(c.toggle(),false);c.observe("go");assert.equal(c.toggle(),false);
 c.setReady(true);assert.equal(c.toggle(),true);assert.deepEqual(actions,[]);
 c.observe("go");c.observe("standby");c.observe("standby");c.observe("go");assert.deepEqual(actions,["standby","go"]);
 c.observe(null);assert.equal(c.state().armed,true);c.observe("standby");assert.deepEqual(actions,["standby","go"]);c.observe("go");assert.deepEqual(actions,["standby","go","go"]);
 visible=false;c.observe("standby");assert.equal(c.state().armed,false);
 visible=true;c.observe("go");assert.deepEqual(actions,["standby","go","go"]);
});
test("loading another video disarms and transport reconnect does not replay",()=>{
 let actions=[];const c=createControl({visible:()=>true,apply:v=>actions.push(v)});
 c.observe("standby");c.setReady(true);c.toggle();c.observe("go");c.setReady(false);c.setReady(true);c.observe("standby");
 assert.deepEqual(actions,["go"]);assert.equal(c.state().armed,false);c.toggle();c.observe(null);c.observe("go");assert.deepEqual(actions,["go"]);
});
test("viewer is optional, uses existing cue UI and ships offline",()=>{
 let read=p=>fs.readFileSync(require("node:path").join(__dirname,"..",p),"utf8");
 const html=read("app/index.html");
 assert.match(html,/<section[^>]+id="watch"[\s\S]*?<div id="cue-viewer">/);
 assert.doesNotMatch(html.match(/<section[^>]+id="communication"[\s\S]*?<\/section>/)[0],/cue-video-form|headless-video-load/);
 assert.match(read("app/index.html"),/cue-viewer\.js/);
 assert.match(read("app/tools/media-notes/ssh-peer-ui.js"),/if\(compact\)try\{window\.MogwaiCueViewer\?\.observe\(confirmedCue,confirmedState,playbackTransport\)/);
 assert.match(read("app/sw.js"),/"cue-viewer\.js"/);
 assert.match(read(".github/workflows/mogwai-pages.yml"),/app\/cue-viewer\.js/);
});
test("player failure disarms rather than retrying a remote cue",()=>{
 let count=0;const c=createControl({visible:()=>true,apply(){count++;throw Error("blocked");}});
 c.observe("standby");c.setReady(true);c.toggle();c.observe("go");c.observe("standby");
 assert.equal(count,1);assert.equal(c.state().armed,false);
});

test("layout uses fresh sequence and membership, independent from playback",()=>{
 const actions=[],layouts=[],c=createControl({visible:()=>true,apply:v=>actions.push(v),applyLayout:v=>layouts.push(v)});
 const state={pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0};
 c.observe("standby",state);c.setReady(true);c.toggle();
 c.observe("standby",{...state,layout:"full",layoutSequence:1});c.observe("standby",{...state,layout:"full",layoutSequence:1});
 assert.deepEqual(layouts,["full"]);assert.deepEqual(actions,[]);
 c.observe("go",{...state,layout:"full",layoutSequence:1});assert.deepEqual(actions,["go"]);
 c.observe("standby",{...state,pairEpoch:"b".repeat(64),layoutSequence:0});assert.equal(c.state().armed,true);assert.deepEqual(actions,["go"]);assert.deepEqual(layouts,["full"]);
 c.observe("standby",{...state,pairEpoch:"b".repeat(64),layoutSequence:1});assert.deepEqual(layouts,["full","normal"]);
});

test("host reports actual state on arm, accepts fresh playback only and follows local native changes",()=>{
 let actual="playing",reports=[],releases=[],actions=[],cueActions=[],time=1000;
 const c=createControl({visible:()=>true,apply:v=>cueActions.push(v),applyPlayback:v=>actions.push(v),snapshotPlayback:()=>actual,now:()=>time});
 const transport={report:(v,e)=>(reports.push([v,e]),true),release:e=>releases.push(e)};
 const base={paired:true,pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"none",mediaEpoch:null,mediaReady:false,playbackState:"unavailable",playbackSequence:0,playbackCommand:null};
 c.observe("standby",base,transport);c.setReady(true);c.toggle();assert.deepEqual(reports,[["playing",null]]);
 const claimed={...base,mediaRole:"host",mediaEpoch:"b".repeat(32)};
 c.observe("standby",claimed,transport);assert.deepEqual(reports.at(-1),["playing",claimed.mediaEpoch]);
 const ready={...claimed,mediaReady:true,playbackState:"playing"};c.observe("standby",ready,transport);
 const command={...ready,playbackSequence:1,playbackCommand:"pause"};c.observe("go",command,transport);c.observe("go",command,transport);
 assert.deepEqual(actions,["pause"]);assert.deepEqual(cueActions,[]);
 actual="paused";c.syncPlayback(true);assert.deepEqual(reports.at(-1),["paused",claimed.mediaEpoch]);
 c.observe("standby",{...command,playbackState:"paused"},transport);
 actual="playing";c.syncPlayback(true);assert.deepEqual(reports.at(-1),["playing",claimed.mediaEpoch]);
 c.observe(null,null,null);c.observe("standby",{...base,pairEpoch:"c".repeat(64)},transport);
 assert.equal(c.state().armed,true);assert.deepEqual(reports.at(-1),["playing",null]);assert.deepEqual(actions,["pause"]);
});

test("watching device can explicitly enable before the phone connects",()=>{
 const reports=[],calls=[];const c=createControl({visible:()=>true,apply:v=>calls.push(v),snapshotPlayback:()=>"playing"});
 c.setReady(true);assert.equal(c.state().canArm,true);assert.equal(c.toggle(),true);assert.equal(c.state().armed,true);
 const frame={paired:true,pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"none",mediaEpoch:null,mediaReady:false,playbackState:"unavailable",playbackSequence:0,playbackCommand:null};
 c.observe("standby",frame,{report:(s,e)=>(reports.push([s,e]),true),release:()=>true});
 assert.deepEqual(reports,[["playing",null]]);assert.deepEqual(calls,[]);
});

test("host synchronizes actual layout on arm, local exit and reconnect without echoing remote commands",()=>{
 let actual="full",time=1000;const sent=[],applied=[];
 const c=createControl({visible:()=>true,apply:()=>{},snapshotLayout:()=>actual,applyLayout:v=>{applied.push(v);actual=v;},now:()=>time});
 const tx={layout:v=>(sent.push(v),true),report:()=>true,release:()=>true};
 const base={paired:true,pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"host",mediaEpoch:"b".repeat(32),mediaReady:true,playbackState:"playing",playbackSequence:0};
 c.setReady(true);c.toggle();c.observe("standby",base,tx);
 assert.deepEqual(sent,["full"]);assert.deepEqual(applied,[]);
 c.observe("standby",base,tx);assert.deepEqual(sent,["full"]);
 const expanded={...base,layout:"full",layoutSequence:1};
 c.observe("standby",expanded,tx);assert.deepEqual(sent,["full"]);assert.deepEqual(applied,["full"]);
 actual="normal";c.syncLayout(true);assert.deepEqual(sent,["full","normal"]);
 const normal={...base,layoutSequence:2};
 c.observe("standby",normal,tx);c.observe("standby",normal,tx);assert.deepEqual(sent,["full","normal"]);
 c.observe("standby",expanded,tx);assert.deepEqual(sent,["full","normal"]);assert.equal(actual,"normal");
 c.observe("standby",{...expanded,layoutSequence:3},tx);assert.equal(actual,"full");assert.deepEqual(sent,["full","normal"]);
 c.observe(null,null,null);c.observe("standby",{...base,pairEpoch:"c".repeat(64)},tx);
 assert.deepEqual(sent,["full","normal","full"]);assert.equal(actual,"full");
 c.disarm();actual="normal";c.syncLayout(true);assert.deepEqual(sent,["full","normal","full"]);
});

test("fresh video request is applied once, on explicitly armed host, with scoped acknowledgement",()=>{
 const actions=[],reports=[];const c=createControl({visible:()=>true,apply:()=>{},applyVideo:(...v)=>actions.push(v)});
 const tx={report:()=>true,release:()=>true,video:(...v)=>(reports.push(v),true)};
 const base={paired:true,pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"host",mediaEpoch:"b".repeat(32),mediaReady:true,playbackState:"playing",playbackSequence:0,videoReady:true,videoSequence:0,videoStatus:"none",videoId:null};
 c.setReady(true);c.toggle();c.observe("standby",base,tx);
 const next={...base,videoSequence:1,videoStatus:"pending",videoId:"abcdefghijk"};
 c.observe("standby",next,tx);c.observe("standby",next,tx);assert.deepEqual(actions,[["abcdefghijk",1,base.mediaEpoch]]);
 assert.equal(c.reportVideo("loaded",1,base.mediaEpoch),true);assert.deepEqual(reports,[["loaded",1,base.mediaEpoch]]);
 c.observe("standby",{...next,videoStatus:"loaded",videoId:null},tx);
 assert.equal(c.reportVideo("loaded",1,base.mediaEpoch),false);
 c.observe(null);c.observe("standby",{...next,pairEpoch:"c".repeat(64),mediaEpoch:"d".repeat(32)},tx);
 assert.equal(actions.length,1);
 c.disarm();c.observe("standby",{...next,videoSequence:2,pairEpoch:"c".repeat(64),mediaEpoch:"d".repeat(32)},tx);
 assert.equal(actions.length,1);
});

test("Watch loads the shared start time without autoplay and releases control on exit", async()=>{
 const vm=require("node:vm");
 const fields=new Map(),events={};
 function element(id){
  if(!fields.has(id))fields.set(id,{dataset:{},addEventListener(type,fn){events[id+":"+type]=fn;},
   replaceChildren(){},append(frame){this.frame=frame;},toggleAttribute(){},hasAttribute(){return false;}});
  return fields.get(id);
 }
 const main=element("mogwai-main");
 main.dataset.section="watch";
 element("cue-video-url").value="https://youtu.be/abcdefghijk?t=90";
 let paused=0;
 const context={URL,URLSearchParams,clearTimeout,location:{origin:"https://example.org"},
  document:{getElementById:element,createElement:()=>({}),addEventListener(){}},
  MutationObserver:class{constructor(fn){events.change=fn;}observe(){}},
  YT:{Player:class{
   constructor(frame,{events}){events.onReady({target:this});}
   getPlayerState(){return 1;}
   pauseVideo(){paused++;}
  }}};
 vm.runInNewContext(fs.readFileSync(require.resolve("../app/cue-viewer"),"utf8"),context);
 events["cue-video-form:submit"]({preventDefault(){}});
 await new Promise(setImmediate);
 const url=new URL(element("cue-video-player").frame.src);
 assert.equal(url.origin+url.pathname,"https://www.youtube.com/embed/abcdefghijk");
 assert.equal(url.searchParams.get("start"),"90");
 assert.equal(url.searchParams.get("autoplay"),"0");
 const arm=element("cue-video-arm");
 assert.equal(arm.disabled,false);events["cue-video-arm:click"]();
 assert.equal(arm.textContent,"Disable phone control");
 main.dataset.section="home";events.change();
 assert.equal(paused,1);assert.equal(arm.textContent,"Enable phone control");
});

test("sleep preserves the locally enabled viewer but rebases playback and video sequences on wake",()=>{
 let visible=true,actions=[],reports=[],video=[],actual="paused";
 const c=createControl({visible:()=>visible,preserveOnHide:()=>!visible,apply:()=>{},applyPlayback:v=>actions.push(v),applyVideo:(...v)=>video.push(v),snapshotPlayback:()=>actual});
 const tx={report:(v,e)=>(reports.push([v,e]),true),release:()=>true};
 const base={paired:true,pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"host",mediaEpoch:"b".repeat(32),mediaReady:true,playbackState:"playing",playbackSequence:0,videoReady:true,videoSequence:0,videoStatus:"none",videoId:null};
 c.setReady(true);c.toggle();c.observe("standby",base,tx);
 visible=false;c.suspend();c.observe("go",{...base,playbackSequence:1,playbackCommand:"play",videoSequence:1,videoStatus:"pending",videoId:"abcdefghijk"},tx);
 assert.equal(c.state().armed,true);assert.deepEqual(actions,[]);assert.deepEqual(video,[]);
 visible=true;c.observe("go",{...base,playbackSequence:1,playbackCommand:"play",videoSequence:1,videoStatus:"pending",videoId:"abcdefghijk"},tx);
 assert.deepEqual(actions,[]);assert.deepEqual(video,[]);assert.deepEqual(reports.at(-1),["paused",base.mediaEpoch]);
 c.observe("go",{...base,playbackSequence:2,playbackCommand:"play",videoSequence:1,videoStatus:"pending",videoId:"abcdefghijk"},tx);
 assert.deepEqual(actions,["play"]);assert.deepEqual(video,[]);c.disarm();assert.equal(c.state().armed,false);
});

test("paired open-video loads an empty Chromebook exactly once without a local arm click",()=>{
 const requests=[],reports=[],play=[];
 const c=createControl({visible:()=>true,apply:()=>{},openVideo:(...v)=>requests.push(v),applyPlayback:v=>play.push(v),snapshotPlayback:()=>"ready"});
 const tx={report:(s,e)=>(reports.push([s,e]),true),release:()=>true,video:()=>true};
 const blank={paired:true,pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"none",mediaEpoch:null,mediaReady:false,playbackState:"unavailable",playbackSequence:0,videoOpen:true,videoReady:true,videoSequence:0,videoStatus:"none",videoId:null};
 c.observe("standby",blank,tx);
 const request={...blank,mediaRole:"host",mediaEpoch:"b".repeat(32),videoSequence:1,videoStatus:"pending",videoId:"abcdefghijk"};
 c.observe("standby",request,tx);c.observe("standby",request,tx);
 assert.deepEqual(requests,[["abcdefghijk",1,request.mediaEpoch]]);
 assert.equal(c.state().armed,true);assert.equal(c.state().ready,false);assert.equal(reports.length,0);
 c.setReady(true,true);
 assert.deepEqual(reports.at(-1),["ready",request.mediaEpoch]);
 assert.equal(c.reportVideo("loaded",1,request.mediaEpoch),true);
 c.suspend();c.observe("standby",request,tx);
 assert.equal(requests.length,1);assert.deepEqual(play,[]);
});

test("first paired remote link creates the actual viewer from an empty page, cues but never autoplays",async()=>{
 const vm=require("node:vm"),fields=new Map(),callbacks={},reports=[],playerActions=[];
 function element(id){
  if(!fields.has(id))fields.set(id,{dataset:{},addEventListener(type,fn){callbacks[id+":"+type]=fn;},replaceChildren(){},append(frame){this.frame=frame;},toggleAttribute(){},hasAttribute(){return false;}});
  return fields.get(id);
 }
 element("mogwai-main").dataset.section="watch";
 const doc={visibilityState:"visible",getElementById:element,createElement:()=>({}),addEventListener(){}};
 const ctx={URL,URLSearchParams,setTimeout,clearTimeout,location:{origin:"https://example.org"},document:doc,
 MutationObserver:class{observe(){}},YT:{Player:class{
  constructor(frame,{events}){this.events=events;this.id=new URL(frame.src).pathname.split("/").at(-1);this.state=-1;queueMicrotask(()=>events.onReady({target:this}));}
  getVideoUrl(){return "https://youtu.be/"+this.id;}
  getPlayerState(){return this.state;}
  cueVideoById(id){this.id=id;this.state=5;playerActions.push(["cue",id]);this.events.onStateChange({data:5});}
  playVideo(){playerActions.push(["play"]);}
 }}};
 vm.runInNewContext(fs.readFileSync(require.resolve("../app/cue-viewer"),"utf8"),ctx);
 const transport={report:()=>true,release:()=>true,video:(...v)=>(reports.push(v),true)};
 const base={paired:true,pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"none",mediaEpoch:null,mediaReady:false,playbackState:"unavailable",playbackSequence:0,videoOpen:true,videoReady:true,videoSequence:0,videoStatus:"none",videoId:null};
 ctx.MogwaiCueViewer.observe("standby",base,transport);
 const request={...base,mediaRole:"host",mediaEpoch:"b".repeat(32),videoSequence:1,videoStatus:"pending",videoId:"abcdefghijk"};
 ctx.MogwaiCueViewer.observe("standby",request,transport);
 await new Promise(setImmediate);
 assert.equal(new URL(element("cue-video-player").frame.src).searchParams.get("autoplay"),"0");
 assert.deepEqual(playerActions,[["cue","abcdefghijk"]]);
 assert.deepEqual(reports.at(-1),["loaded",1,request.mediaEpoch]);
 assert.equal(element("cue-video-url").value,"https://youtu.be/abcdefghijk");
});
