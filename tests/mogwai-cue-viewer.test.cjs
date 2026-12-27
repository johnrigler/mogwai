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
 assert.match(read("app/index.html"),/<details id="cue-viewer">/);
 assert.match(read("app/index.html"),/cue-viewer\.js/);
 assert.match(read("app/tools/media-notes/ssh-peer-ui.js"),/if\(compact\)try\{window\.MogwaiCueViewer\?\.observe\(confirmedCue,confirmedState\)/);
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
