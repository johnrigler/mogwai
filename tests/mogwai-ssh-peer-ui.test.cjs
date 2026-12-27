const test=require("node:test"),assert=require("node:assert/strict");
const {bind}=require("../app/tools/media-notes/ssh-peer-ui.js");
test("only explicit pinned offer, verified result, and cancellation",async()=>{
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result"].map(id=>["headless-"+id,{value:"",textContent:""}]));
 let created=0,stopped=0,callbacks=null,answer="";
 bind({document:{getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>{created++;return "key";}},
  peer:{create:opts=>{callbacks=opts;assert.equal(opts.identity.trustedFingerprint,fields["headless-pin"].value);return {offer:async()=>"offer",answer:async raw=>{answer=raw;},stop:()=>{stopped++;}};}}});
 assert.equal(created,0);
 await fields["headless-start"].onclick();assert.equal(created,0);
 fields["headless-pin"].value="msie:v0:"+"c".repeat(64);
 await fields["headless-start"].onclick();assert.equal(created,1);assert.equal(fields["headless-offer"].value,"offer");
 fields["headless-answer"].value=" answer ";await fields["headless-connect"].onclick();assert.equal(answer,"answer");
 callbacks.onHostname("synthetic-host");assert.equal(fields["headless-result"].textContent,"synthetic-host");
 fields["headless-stop"].onclick();assert.equal(stopped,1);assert.equal(fields["headless-offer"].value,"");
 callbacks.onHostname("stale");assert.equal(fields["headless-result"].textContent,"synthetic-host");
});
test("one tap performs automatic exchange, then closes after verified hostname",async()=>{
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result","auto"].map(id=>["headless-"+id,{value:"",textContent:""}]));
 let calls=[],callbacks,stop=0;
 bind({document:{getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>{calls.push("key");return "key";}},
  signaling:{RIGLER_PIN:"pinned",serverIdentity:async()=>{calls.push("identity");return "server";},
    exchange:async(msie,fetch,key,pub,offer,signal)=>{assert.deepEqual([key,pub,offer],["key","server","offer"]);assert.equal(signal.aborted,false);calls.push("signed exchange");return "answer";}},
  peer:{create:opts=>{callbacks=opts;assert.equal(opts.identity.trustedFingerprint,"pinned");return {offer:async()=>{calls.push("offer");return "offer";},
    answer:async raw=>{assert.equal(raw,"answer");calls.push("answer");},stop:()=>{stop++;}};}}});
 assert.deepEqual(calls,[]);
 await fields["headless-auto"].onclick();
 assert.deepEqual(calls,["key","identity","offer","signed exchange","answer"]);
 assert.equal(fields["headless-offer"].value,"");assert.equal(fields["headless-answer"].value,"");
 callbacks.onHostname("rigler");
 assert.equal(fields["headless-result"].textContent,"rigler");
 assert.match(fields["headless-status"].textContent,/Verified rigler.org/);
 assert.equal(stop,1);assert.equal(fields["headless-auto"].disabled,false);
});
test("cancel during automatic exchange prevents stale answer application",async()=>{
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result","auto"].map(id=>["headless-"+id,{value:"",textContent:""}]));
 let finish,started,applied=0,signal;
 const wait=new Promise(res=>started=res);
 bind({document:{getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>"key"},
  signaling:{RIGLER_PIN:"pinned",serverIdentity:async()=>"server",
    exchange:async(msie,fetch,key,pub,offer,s)=>{signal=s;started();return new Promise(res=>finish=res);}},
  peer:{create:()=>({offer:async()=>"offer",answer:async()=>{applied++;},stop(){}})}});
 const task=fields["headless-auto"].onclick();await wait;
 fields["headless-stop"].onclick();assert.equal(signal.aborted,true);
 finish("stale answer");await task;
 assert.equal(applied,0);assert.equal(fields["headless-auto"].disabled,false);
});

test("live heartbeat keeps the channel open, displays server values and stops explicitly",async()=>{
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result","auto","heartbeat","heartbeat-meta","live-box","live-badge"].map(id=>["headless-"+id,{value:"",textContent:"",dataset:{}}]));
 let callbacks,stopped=0;
 bind({document:{getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>"key"},
  signaling:{RIGLER_PIN:"pinned",serverIdentity:async()=>"server",exchange:async()=>"answer"},
  peer:{create:o=>{callbacks=o;assert.equal(o.heartbeat,true);return {offer:async()=>"offer",answer:async()=>{},stop(){stopped++;}};}}});
 await fields["headless-heartbeat"].onclick();assert.equal(fields["headless-heartbeat"].disabled,true);assert.equal(fields["headless-live-badge"].textContent,"CONNECTING");
 callbacks.onHeartbeat({value:42,sequence:1,generatedAt:1234567890});assert.equal(fields["headless-result"].textContent,"000042");assert.equal(fields["headless-live-badge"].textContent,"LIVE");
 callbacks.onHeartbeat({value:654321,sequence:2,generatedAt:1234567893});assert.equal(fields["headless-result"].textContent,"654321");assert.match(fields["headless-heartbeat-meta"].textContent,/#2/);assert.equal(stopped,0);
 fields["headless-stop"].onclick();assert.equal(stopped,1);assert.equal(fields["headless-live-badge"].textContent,"NOT LIVE");callbacks.onHeartbeat({value:7,sequence:3,generatedAt:1234567896});assert.equal(fields["headless-result"].textContent,"654321");
});

test("live receiver box is immediately below the single main connection button; old check is advanced",()=>{
 const html=require("node:fs").readFileSync(require("node:path").join(__dirname,"../app/tools/media-notes/index.html"),"utf8");
 const main=html.indexOf('id="headless-heartbeat"'),box=html.indexOf('id="headless-live-box"'),optional=html.indexOf('id="crypto-link-panel"'),advanced=html.indexOf('Advanced · one-time hostname');
 assert(main>=0&&main<box&&box<optional&&optional<advanced&&advanced<html.indexOf('id="headless-auto"'));
 assert.match(html,/ssh-peer\.js\?rev=cue-bridge-v1/);assert.match(html,/ssh-peer-ui\.js\?rev=cue-bridge-v1/);
});

function lifecycleFixture({wakeLock,now=()=>100000}={}){
 const fields=Object.fromEntries(["pin","start","stop","connect","offer","answer","status","result","auto","heartbeat","heartbeat-meta","live-box","live-badge","keep-awake","wake-status"].map(id=>["headless-"+id,{value:"",textContent:"",dataset:{},checked:false}]));
 const events={},windowEvents={},timers=new Map(),sessions=[];let index=0;
 const document={visibilityState:"visible",getElementById:id=>fields[id],addEventListener:(event,fn)=>{events[event]=fn;}};
 const window={navigator:{onLine:true,wakeLock},addEventListener:(event,fn)=>{windowEvents[event]=fn;}};
 bind({document,window,now,schedule:(fn,ms)=>{const id=++index;timers.set(id,{fn,ms});return id;},cancel:id=>timers.delete(id),
  MSIE:{loadOrCreateKey:async()=>"key"},signaling:{RIGLER_PIN:"pinned",serverIdentity:async()=>"server",exchange:async()=>"answer"},
  peer:{create:o=>{const session={opts:o,phase:"heartbeat",refreshes:0,stops:0,offer:async()=>"offer",answer:async()=>{},
      refreshHeartbeatDeadline(){this.refreshes++;},stop(){this.stops++;this.phase="closed";}};sessions.push(session);return session;}}});
 const visibility=state=>{document.visibilityState=state;events.visibilitychange();};
 const beat=(session,value,sequence,generatedAt)=>session.opts.onHeartbeat({value,sequence,generatedAt});
 const drop=(session,status="Peer disconnected.")=>{session.phase="closed";session.opts.onStatus(status);};
 const run=async ms=>{const entry=[...timers].find(([,v])=>v.ms===ms);assert.ok(entry,"expected timer "+ms);timers.delete(entry[0]);entry[1].fn();await new Promise(setImmediate);};
 return {fields,sessions,timers,document,window,visibility,beat,drop,run,windowEvents,events};
}
test("live intention resumes only when visible, fresh proof, Stop cancels retries",async()=>{
 const f=lifecycleFixture();
 await f.fields["headless-heartbeat"].onclick();
 const one=f.sessions[0];
 f.beat(one,42,1,100);f.visibility("hidden");
 assert.equal(f.fields["headless-live-badge"].textContent,"BACKGROUND");
 f.drop(one);assert.equal(f.timers.size,0);assert.equal(f.sessions.length,1);
 f.visibility("visible");assert.equal(f.fields["headless-live-badge"].textContent,"RECONNECTING");
 await f.run(3000);assert.equal(f.sessions.length,2);const two=f.sessions[1];
 f.beat(one,99,2,103);assert.equal(f.fields["headless-result"].textContent,"000042");
 f.beat(two,7,1,110);assert.equal(f.fields["headless-result"].textContent,"000007");assert.equal(f.fields["headless-live-badge"].textContent,"LIVE");
 f.drop(two);assert.equal(f.timers.size,1);
 f.fields["headless-stop"].onclick();assert.equal(f.timers.size,0);
 f.visibility("hidden");f.visibility("visible");assert.equal(f.sessions.length,2);assert.equal(f.fields["headless-live-badge"].textContent,"NOT LIVE");
});
test("screen lock does not mark stale queued values live",async()=>{
 let tick=100000;
 const f=lifecycleFixture({now:()=>tick});
 await f.fields["headless-heartbeat"].onclick();const s=f.sessions[0];
 f.beat(s,42,1,100);f.visibility("hidden");tick+=20000;f.visibility("visible");
 assert.equal(s.refreshes,2);assert.equal(f.fields["headless-live-badge"].textContent,"RESUMING");
 f.beat(s,99,2,103);assert.equal(f.fields["headless-result"].textContent,"000042");
 f.beat(s,7,3,120);assert.equal(f.fields["headless-result"].textContent,"000007");
 assert.equal(f.fields["headless-live-badge"].textContent,"LIVE");assert.equal(f.timers.size,0);
 f.fields["headless-stop"].onclick();
});
test("opt-in display wake lock reacquires on visible and releases on Stop",async()=>{
 const locks=[];const f=lifecycleFixture({wakeLock:{request:async kind=>{assert.equal(kind,"screen");const lock={released:false,handlers:{},addEventListener(e,cb){this.handlers[e]=cb;},release(){this.released=true;this.handlers.release?.();}};locks.push(lock);return lock;}}});
 f.fields["headless-keep-awake"].checked=true;f.fields["headless-keep-awake"].onchange();assert.equal(locks.length,0);
 await f.fields["headless-heartbeat"].onclick();assert.equal(locks.length,1);
 f.beat(f.sessions[0],42,1,100);f.visibility("hidden");assert.equal(locks[0].released,true);
 f.visibility("visible");await new Promise(setImmediate);assert.equal(locks.length,2);
 f.fields["headless-stop"].onclick();assert.equal(locks[1].released,true);assert.equal(f.timers.size,0);
});
test("authentication or malformed proof failures never auto-retry",async()=>{
 const f=lifecycleFixture();
 await f.fields["headless-heartbeat"].onclick();
 f.drop(f.sessions[0],"Peer identity does not match the trusted fingerprint.");
 assert.equal(f.timers.size,0);assert.equal(f.fields["headless-live-badge"].textContent,"NOT LIVE");
 f.visibility("hidden");f.visibility("visible");assert.equal(f.sessions.length,1);
});
test("retry delays are bounded, no loop on repeated failure",async()=>{
 const f=lifecycleFixture();await f.fields["headless-heartbeat"].onclick();
 for(const delay of [3000,8000,15000,30000,70000]){f.drop(f.sessions.at(-1));await f.run(delay);}
 f.drop(f.sessions.at(-1));assert.equal(f.sessions.length,6);assert.equal(f.timers.size,0);
 assert.match(f.fields["headless-status"].textContent,/exhausted/);
});

test("without a visible time reference resumed backlog cannot be called live",async()=>{
 const f=lifecycleFixture();await f.fields["headless-heartbeat"].onclick();
 const one=f.sessions[0];f.visibility("hidden");f.visibility("visible");
 assert.equal(one.stops,1);assert.equal(f.fields["headless-live-badge"].textContent,"RECONNECTING");
 f.beat(one,99,1,100);assert.equal(f.fields["headless-result"].textContent,"—");
 await f.run(3000);f.beat(f.sessions[1],42,1,110);
 assert.equal(f.fields["headless-live-badge"].textContent,"LIVE");
 f.fields["headless-stop"].onclick();
});

function noticeFixture(enabled=true){
 const ids=["pin","start","stop","connect","offer","answer","status","result","auto","heartbeat","heartbeat-meta","live-box","live-badge","join-notice","join-other"];
 const fields=Object.fromEntries(ids.map(id=>["headless-"+id,{value:"",textContent:"",dataset:{},hidden:true,disabled:false}]));
 let joins=0,tick=100000;const timers=new Map(),events={};let seq=0,callbacks;
 fields["direct-join"]={disabled:false,click(){joins++;this.disabled=true;}};
 const document={visibilityState:"visible",getElementById:id=>fields[id],addEventListener:(event,fn)=>events[event]=fn};
 bind({document,window:{addEventListener(){}},now:()=>tick,schedule:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},cancel:id=>timers.delete(id),MSIE:{loadOrCreateKey:async()=>"key"},
   signaling:{RIGLER_PIN:"pinned",RIGLER_URL:"https://rigler.org/fileproxy/v1/mogwai-remote/webrtc",serverIdentity:async()=>"server",exchange:async()=>"answer"},
   fetcher:async()=>({ok:true,json:async()=>({capabilities:{mogwaiWebRTCJoinNotices:enabled}})}),
   peer:{create:o=>{callbacks=o;return {phase:"heartbeat",offer:async()=>"offer",answer:async()=>{},stop(){},refreshHeartbeatDeadline(){}};}}});
 return {fields,timers,events,document,joins:()=>joins,advance:ms=>tick+=ms,opts:()=>callbacks,
  beat:(sequence,pendingJoinUntil,generatedAt=100)=>callbacks.onHeartbeat({value:7,sequence,pendingJoinUntil,generatedAt})};
}
test("incoming authenticated pending Join appears alongside numbers but never joins automatically",async()=>{
 const f=noticeFixture();
 await f.fields["headless-heartbeat"].onclick();assert.equal(f.opts().notices,true);
 f.beat(1,108);
 assert.equal(f.fields["headless-result"].textContent,"000007");
 assert.equal(f.fields["headless-join-notice"].hidden,false);assert.equal(f.joins(),0);
 f.fields["headless-join-other"].onclick();assert.equal(f.joins(),1);
 assert.equal(f.fields["headless-join-notice"].hidden,true);
 f.beat(2,108);assert.equal(f.fields["headless-join-notice"].hidden,true);
 f.fields["headless-stop"].onclick();
});
test("notice expires, clears with null, hide, Stop and disabled capability",async()=>{
 const f=noticeFixture();await f.fields["headless-heartbeat"].onclick();
 f.beat(1,108);f.beat(2,null);assert.equal(f.fields["headless-join-notice"].hidden,true);
 f.beat(3,108);assert.equal(f.fields["headless-join-notice"].hidden,false);
 f.advance(9000);f.fields["headless-join-other"].onclick();assert.equal(f.joins(),0);
 f.beat(4,118,110);assert.equal(f.fields["headless-join-notice"].hidden,false);
 f.document.visibilityState="hidden";f.events.visibilitychange();assert.equal(f.fields["headless-join-notice"].hidden,true);
 f.fields["headless-stop"].onclick();assert.equal(f.timers.size,0);
 const old=noticeFixture(false);await old.fields["headless-heartbeat"].onclick();
 assert.equal(old.opts().notices,false);old.beat(1,108);assert.equal(old.fields["headless-join-notice"].hidden,true);
 old.fields["headless-stop"].onclick();
});
test("Join notice banner is inside the existing live heartbeat box",()=>{
 const html=require("node:fs").readFileSync(require("node:path").join(__dirname,"../app/tools/media-notes/index.html"),"utf8");
 const box=html.indexOf('id="headless-live-box"'),count=html.indexOf('id="headless-result"'),notice=html.indexOf('id="headless-join-notice"'),wake=html.indexOf('id="headless-keep-awake"');
 assert(box>=0&&box<count&&count<notice&&notice<wake);
 assert.match(html,/id="headless-join-notice" hidden/);
});

test("the single connection automatically enables relay controls, without optimistic cue updates",async()=>{
 const ids=["pin","start","stop","connect","offer","answer","status","result","auto","heartbeat","cue-box","cue-result","cue-status","cue-go","cue-standby"];
 const fields=Object.fromEntries(ids.map(id=>["headless-"+id,{value:"",textContent:"",dataset:{}}]));
 let options, sent=[];
 bind({document:{visibilityState:"visible",getElementById:id=>fields[id]},window:{addEventListener(){}},MSIE:{loadOrCreateKey:async()=>"key"},
  signaling:{RIGLER_URL:"https://example.test/peer",RIGLER_PIN:"pin",serverIdentity:async()=>"server",exchange:async()=>"answer"},
  fetcher:async()=>({ok:true,json:async()=>({capabilities:{mogwaiWebRTCCueBridge:true}})}),
  peer:{create:o=>{options=o;return {offer:async()=>"offer",answer:async()=>{},stop(){},sendCue:v=>{sent.push(v);return true;}};}}});
 await fields["headless-heartbeat"].onclick();
 assert.equal(options.cue,true);assert.equal(fields["headless-cue-go"].disabled,true);
 options.onCue({paired:true,cue:"standby"});
 assert.equal(fields["headless-cue-go"].disabled,false);assert.equal(fields["headless-cue-result"].textContent,"STANDBY");
 fields["headless-cue-go"].onclick();assert.deepEqual(sent,["go"]);assert.equal(fields["headless-cue-result"].textContent,"STANDBY");
 options.onCue({paired:true,cue:"go"});assert.equal(fields["headless-cue-result"].textContent,"GO");
 options.onCue({paired:false,cue:"standby"});assert.equal(fields["headless-cue-go"].disabled,true);
 fields["headless-stop"].onclick();options.onCue({paired:true,cue:"go"});assert.equal(fields["headless-cue-result"].textContent,"WAITING");
});

function compactFixture(storage=new Map(),layout=false,media=false,viewer=null,{initialVisibility="visible",online=true}={}){
 const ids=["heartbeat","status","result","stop","heartbeat-meta","live-box","live-badge","cue-result","cue-status","cue-toggle","cue-box","layout-controls","layout-toggle","layout-status","video-load","video-status"];
 const fields=Object.fromEntries(ids.map(id=>["headless-"+id,{textContent:"",dataset:{},disabled:false}]));
 fields["headless-cue-box"].toggleAttribute=(key,on)=>{fields["headless-cue-box"][key]=on;};
 fields["cue-video-url"]={value:""};
 const timers=new Map(),events={},sessions=[];let timer=0,time=100000;
 const document={visibilityState:initialVisibility,getElementById:id=>fields[id],addEventListener:(name,fn)=>events[name]=fn};
 const window={MogwaiCueViewer:viewer,navigator:{onLine:online},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},addEventListener:(name,fn)=>events[name]=fn};
 bind({document,window,now:()=>time,schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer;},cancel:id=>timers.delete(id),
  MSIE:{loadOrCreateKey:async()=>"same-enrolled-key"},signaling:{RIGLER_PIN:"pinned",RIGLER_URL:"https://rigler.org/fileproxy/v1/mogwai-remote/webrtc",serverIdentity:async()=>"server",exchange:async()=>"answer"},fetcher:async()=>({ok:true,json:async()=>({capabilities:{mogwaiWebRTCCueBridge:true,mogwaiWebRTCCueLayout:layout,mogwaiWebRTCPlayback:media}})}),
  peer:{create:opts=>{assert.equal(opts.identity.keyPair,"same-enrolled-key");const session={opts,sent:[],layoutSent:[],playbackSent:[],videoSent:[],phase:"heartbeat",stop(){this.phase="closed";},offer:async()=>"offer",answer:async()=>{},sendCue(v){this.sent.push(v);return true;},sendLayout(v){this.layoutSent.push(v);return true;},sendPlayback(v,e){this.playbackSent.push([v,e]);return true;},sendVideo(v,e){this.videoSent.push([v,e]);return true;}};sessions.push(session);return session;}}});
 return {fields,sessions,timers,events,storage,window,advance:ms=>time+=ms,visibility(v){document.visibilityState=v;events.visibilitychange();},tick:()=>new Promise(setImmediate),async run(ms){const e=[...timers].find(([,v])=>v.ms===ms);assert.ok(e,"expected timer "+ms);timers.delete(e[0]);e[1].fn();await new Promise(setImmediate);}};
}
test("compact cue toggles a single confirmed state and prevents duplicate taps or optimistic updates",async()=>{
 const f=compactFixture();await f.fields["headless-heartbeat"].onclick();const s=f.sessions[0],b=f.fields["headless-cue-toggle"],output=f.fields["headless-cue-result"];
 assert.equal(f.storage.get("mogwai.cue.live.v1"),"1");assert.equal(b.disabled,true);
 s.opts.onCue({paired:true,cue:"standby"});assert.equal(b.textContent,"Switch to Go");b.onclick();b.onclick();assert.deepEqual(s.sent,["go"]);assert.equal(output.textContent,"STANDBY");assert.equal(b.disabled,true);
 s.opts.onCue({paired:true,cue:"standby"});assert.equal(b.disabled,true);s.opts.onCue({paired:true,cue:"go"});assert.equal(output.textContent,"GO");assert.equal(b.disabled,false);assert.equal(b.textContent,"Switch to Standby");
 s.opts.onCue({paired:false,cue:"standby"});assert.equal(b.disabled,true);assert.equal(output.textContent,"WAITING");f.fields["headless-stop"].onclick();assert.equal(f.storage.size,0);
});
test("compact background app switch preserves lease and waits for fresh heartbeat before any cue",async()=>{
 const f=compactFixture();await f.fields["headless-heartbeat"].onclick();const first=f.sessions[0],b=f.fields["headless-cue-toggle"],out=f.fields["headless-cue-result"];
 first.opts.onHeartbeat({value:1,sequence:1,generatedAt:100});first.opts.onCue({paired:true,cue:"standby"});b.onclick();assert.deepEqual(first.sent,["go"]);f.visibility("hidden");assert.equal(first.phase,"heartbeat");assert.equal(b.disabled,true);
 first.opts.onCue({paired:true,cue:"go"});assert.equal(out.textContent,"WAITING");f.visibility("visible");await f.tick();assert.equal(f.sessions.length,1);
 first.opts.onCue({paired:true,cue:"go"});assert.equal(b.disabled,true);
 first.opts.onHeartbeat({value:2,sequence:2,generatedAt:100});first.opts.onCue({paired:true,cue:"go"});assert.equal(b.disabled,true);
 first.opts.onHeartbeat({value:3,sequence:3,generatedAt:103});first.opts.onCue({paired:true,cue:"go"});assert.equal(out.textContent,"GO");assert.equal(b.disabled,false);assert.deepEqual(first.sent,["go"]);
 f.visibility("hidden");first.phase="closed";first.opts.onStatus("Peer disconnected.");f.visibility("visible");await f.tick();assert.equal(f.sessions.length,2);const second=f.sessions[1];assert.deepEqual(second.sent,[]);assert.equal(b.disabled,true);
 first.opts.onCue({paired:true,cue:"standby"});assert.equal(b.disabled,true);second.opts.onCue({paired:true,cue:"go"});assert.equal(out.textContent,"GO");f.events.pagehide();assert.equal(f.storage.get("mogwai.cue.live.v1"),"1");
 const g=compactFixture(f.storage);await g.tick();assert.equal(g.sessions.length,1);assert.deepEqual(g.sessions[0].sent,[]);assert.equal(g.fields["headless-cue-toggle"].disabled,true);g.sessions[0].opts.onCue({paired:true,cue:"standby"});assert.equal(g.fields["headless-cue-result"].textContent,"STANDBY");g.fields["headless-stop"].onclick();assert.equal(g.storage.size,0);
});

test("one fullscreen toggle follows confirmed layout, prevents duplicate taps and stays independent of playback",async()=>{
 const f=compactFixture(new Map(),true);await f.fields["headless-heartbeat"].onclick();const s=f.sessions[0],toggle=f.fields["headless-layout-toggle"],panel=f.fields["headless-layout-controls"];
 assert.equal(s.opts.layout,true);const state={paired:true,cue:"standby",pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0};
 s.opts.onCue(state);assert.equal(panel.hidden,false);assert.equal(toggle.textContent,"Full screen");
 toggle.onclick();toggle.onclick();assert.deepEqual(s.layoutSent,["full"]);assert.deepEqual(s.sent,[]);assert.equal(toggle.disabled,true);assert.equal(toggle.textContent,"Full screen");
 s.opts.onCue({...state,layout:"full",layoutSequence:1});assert.equal(toggle.disabled,false);assert.equal(toggle.textContent,"Exit full screen");assert.equal(f.fields["headless-cue-toggle"].disabled,false);
 toggle.onclick();assert.deepEqual(s.layoutSent,["full","normal"]);assert.equal(toggle.disabled,true);
 s.opts.onCue({...state,layoutSequence:2});assert.equal(toggle.disabled,false);assert.equal(toggle.textContent,"Full screen");
 // The watching device changes the layout locally, without a phone tap.
 s.opts.onCue({...state,layout:"full",layoutSequence:3});assert.equal(toggle.textContent,"Exit full screen");
 s.opts.onCue({...state,layoutSequence:4});assert.equal(toggle.textContent,"Full screen");assert.deepEqual(s.layoutSent,["full","normal"]);
 s.opts.onCue({paired:false,cue:"standby",pairEpoch:null,layout:"normal",layoutSequence:0});assert.equal(panel.hidden,true);
 s.opts.onCue({...state,pairEpoch:"b".repeat(64),layout:"full",layoutSequence:1});assert.equal(toggle.textContent,"Exit full screen");assert.equal(toggle.disabled,false);
});

test("exiting full screen keeps phone control; a lost link disables the panel until a fresh player returns",async()=>{
 const f=compactFixture(new Map(),true,true);await f.fields["headless-heartbeat"].onclick();
 const s=f.sessions[0],box=f.fields["headless-cue-box"],out=f.fields["headless-cue-result"];
 const play=f.fields["headless-cue-toggle"],layout=f.fields["headless-layout-toggle"],panel=f.fields["headless-layout-controls"];
 const full={paired:true,cue:"standby",pairEpoch:"a".repeat(64),layout:"full",layoutSequence:1,mediaRole:"controller",mediaEpoch:"b".repeat(32),mediaReady:true,playbackState:"playing",playbackSequence:0,playbackCommand:null};
 s.opts.onHeartbeat({value:1,sequence:1,generatedAt:100});s.opts.onCue(full);
 layout.onclick();assert.deepEqual(s.layoutSent,["normal"]);assert.equal(play.disabled,false);
 const normal={...full,layout:"normal",layoutSequence:2};
 s.opts.onCue(normal);assert.equal(layout.textContent,"Full screen");assert.equal(play.textContent,"Pause");
 assert.equal(s.phase,"heartbeat");assert.equal(f.sessions.length,1);assert.deepEqual(s.playbackSent,[]);
 const checkWaiting=()=>{
  assert.equal(box["data-playback"],true);assert.equal(play.hidden,false);assert.equal(panel.hidden,false);
  assert.equal(play.disabled,true);assert.equal(layout.disabled,true);
  play.onclick();layout.onclick();assert.deepEqual(s.playbackSent,[]);assert.deepEqual(s.layoutSent,["normal"]);
 };
 s.opts.onCue({paired:false,cue:"standby"});checkWaiting();assert.equal(out.textContent,"WAITING");
 s.opts.onCue(normal);assert.equal(play.disabled,false);
 s.phase="closed";s.opts.onStatus("Peer disconnected.");checkWaiting();assert.equal(out.textContent,"RECONNECTING");
 await f.run(3000);const next=f.sessions[1];s.opts.onCue(full);checkWaiting();
 next.opts.onCue({...normal,pairEpoch:"c".repeat(64),mediaRole:"none",mediaReady:false,mediaEpoch:null,playbackState:"unavailable"});checkWaiting();
 assert.match(f.fields["headless-cue-status"].textContent,/Waiting for playback status/);
 next.opts.onCue({...normal,pairEpoch:"c".repeat(64),mediaEpoch:"d".repeat(32),playbackState:"paused"});
 assert.equal(play.textContent,"Play");assert.equal(play.disabled,false);assert.equal(layout.disabled,false);
 assert.deepEqual(next.layoutSent,[]);assert.deepEqual(next.playbackSent,[]);
 f.fields["headless-stop"].onclick();assert.equal(box["data-playback"],false);assert.equal(out.textContent,"DISCONNECTED");
});
test("phone displays actual player state rather than a cue; command waits for observed state",async()=>{
 const f=compactFixture(new Map(),true,true);await f.fields["headless-heartbeat"].onclick();const s=f.sessions[0],button=f.fields["headless-cue-toggle"],out=f.fields["headless-cue-result"];
 assert.equal(s.opts.media,true);
 const frame={paired:true,cue:"standby",pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"none",mediaEpoch:null,mediaReady:false,playbackState:"unavailable",playbackSequence:0,playbackCommand:null};
 s.opts.onCue(frame);assert.equal(button.hidden,true);assert.equal(out.textContent,"WAITING FOR VIDEO");
 const actual={...frame,mediaRole:"controller",mediaEpoch:"b".repeat(32),mediaReady:true,playbackState:"playing"};
 s.opts.onCue(actual);assert.equal(out.textContent,"PLAYING");assert.equal(button.textContent,"Pause");
 button.onclick();button.onclick();assert.deepEqual(s.playbackSent,[["pause",actual.mediaEpoch]]);assert.deepEqual(s.sent,[]);assert.equal(button.disabled,true);
 s.opts.onCue({...actual,playbackSequence:1,playbackCommand:"pause"});assert.equal(out.textContent,"PLAYING");assert.equal(button.disabled,true);
 s.opts.onCue({...actual,playbackState:"paused",playbackSequence:1,playbackCommand:"pause"});assert.equal(out.textContent,"PAUSED");assert.equal(button.textContent,"Play");assert.equal(button.disabled,false);
 s.opts.onCue({...actual,playbackState:"playing",playbackSequence:1,playbackCommand:"pause"});assert.equal(button.textContent,"Pause");
});

test("retry status preserves the actual failure rather than a generic countdown",async()=>{
 const f=compactFixture();await f.fields["headless-heartbeat"].onclick();const s=f.sessions[0];
 s.phase="closed";s.opts.onStatus("Another connection is active. Wait briefly, then retry.");
 assert.match(f.fields["headless-status"].textContent,/Another connection is active.*Retrying in 3 seconds/);
});

test("starting a connection preserves a locally armed viewer; explicit Stop disarms",async()=>{
 let disarmed=0;const f=compactFixture(new Map(),true,true,{observe(){},disarm(){disarmed++;}});
 await f.fields["headless-heartbeat"].onclick();assert.equal(disarmed,0);
 f.fields["headless-stop"].onclick();assert.equal(disarmed,1);
});

test("controller submits link once, waits for host-loaded status, keeps layout controls",async()=>{
 const f=compactFixture(new Map(),true,true,{youtubeId:require("../app/cue-viewer").youtubeId});await f.fields["headless-heartbeat"].onclick();
 const s=f.sessions[0],button=f.fields["headless-video-load"],input=f.fields["cue-video-url"],status=f.fields["headless-video-status"],play=f.fields["headless-cue-toggle"];
 const base={paired:true,cue:"standby",pairEpoch:"a".repeat(64),layout:"full",layoutSequence:1,mediaRole:"controller",mediaEpoch:"b".repeat(32),mediaReady:true,playbackState:"playing",playbackSequence:0,playbackCommand:null,videoReady:true,videoSequence:0,videoStatus:"none",videoId:null};
 s.opts.onCue({...base,videoReady:false});assert.equal(button.disabled,true);
 s.opts.onCue(base);assert.equal(button.disabled,false);
 input.value="https://example.org/not-video";button.onclick();assert.match(status.textContent,/valid HTTPS YouTube/);assert.deepEqual(s.videoSent,[]);
 input.value="https://youtu.be/abcdefghijk?t=90";
 s.opts.onCue({paired:false,cue:"standby"});assert.equal(button.disabled,true);
 s.opts.onCue(base);assert.deepEqual(s.videoSent,[]);assert.equal(input.value,"https://youtu.be/abcdefghijk?t=90");
 button.onclick();button.onclick();
 assert.deepEqual(s.videoSent,[["abcdefghijk",base.mediaEpoch]]);assert.equal(button.disabled,true);assert.equal(play.disabled,true);
 s.opts.onCue({...base,videoSequence:1,videoStatus:"pending"});assert.equal(button.disabled,true);assert.match(status.textContent,/Loading/);
 s.opts.onCue({...base,videoSequence:1,videoStatus:"loaded",playbackState:"ready"});assert.equal(button.disabled,false);assert.equal(play.textContent,"Play");assert.match(status.textContent,/Video ready/);
 assert.equal(f.fields["headless-layout-toggle"].textContent,"Exit full screen");
});

test("compact retries survive a stale rigler.org lease beyond initial backoff; Stop still cancels",async()=>{
 const f=compactFixture();await f.fields["headless-heartbeat"].onclick();
 for(const delay of [3000,8000,15000,30000,70000,70000]){
  const s=f.sessions.at(-1);s.phase="closed";s.opts.onStatus("Another connection is active. Wait briefly, then retry.");
  assert.equal(f.storage.get("mogwai.cue.live.v1"),"1");await f.run(delay);
 }
 const last=f.sessions.at(-1);last.opts.onHeartbeat({value:4,sequence:1,generatedAt:300});last.opts.onCue({paired:true,cue:"standby"});
 assert.equal(f.fields["headless-cue-result"].textContent,"STANDBY");
 f.fields["headless-stop"].onclick();assert.equal(f.storage.size,0);assert.equal(f.timers.size,0);
});
test("compact never mistakes a stalled bridge for an absent second device; healthy waiting keeps its lease",async()=>{
 const f=compactFixture();await f.fields["headless-heartbeat"].onclick();const first=f.sessions[0];
 first.opts.onHeartbeat({value:1,sequence:1,generatedAt:100});assert.match(f.fields["headless-cue-status"].textContent,/Checking the shared connection/);
 for(let i=2;i<6;i++){f.advance(3000);first.opts.onCue({paired:false,cue:"standby"});first.opts.onHeartbeat({value:i,sequence:i,generatedAt:100+i*3});}
 assert.equal(first.phase,"heartbeat");assert.match(f.fields["headless-cue-status"].textContent,/Waiting for the other device/);
 f.advance(11000);first.opts.onHeartbeat({value:7,sequence:7,generatedAt:130});
 assert.equal(first.phase,"closed");assert.match(f.fields["headless-status"].textContent,/No fresh shared session/);
 await f.run(3000);assert.equal(f.sessions.length,2);
 const second=f.sessions[1];second.opts.onHeartbeat({value:8,sequence:1,generatedAt:140});f.advance(11000);
 second.opts.onHeartbeat({value:9,sequence:2,generatedAt:151});assert.equal(second.phase,"closed");
 f.fields["headless-stop"].onclick();
});
test("compact restored from hidden or offline recovers saved intent without manual connect",async()=>{
 const storage=new Map([["mogwai.cue.live.v1","1"]]);const f=compactFixture(storage,false,false,null,{initialVisibility:"hidden",online:false});
 assert.equal(f.sessions.length,0);f.visibility("visible");await f.tick();assert.equal(f.sessions.length,0);
 f.window.navigator.onLine=true;f.events.online();await f.tick();assert.equal(f.sessions.length,1);
 const s=f.sessions[0];s.opts.onHeartbeat({value:1,sequence:1,generatedAt:100});s.opts.onCue({paired:true,cue:"go"});
 f.advance(20000);f.events.focus();assert.equal(f.fields["headless-live-badge"].textContent,"RESUMING");assert.equal(f.fields["headless-cue-toggle"].disabled,true);
 s.opts.onHeartbeat({value:2,sequence:2,generatedAt:120});s.opts.onCue({paired:true,cue:"standby"});assert.equal(f.fields["headless-cue-result"].textContent,"STANDBY");
 f.fields["headless-stop"].onclick();f.events.focus();await f.tick();assert.equal(f.sessions.length,1);
});

test("paired open-video button is enabled before either player exists",async()=>{
 const f=compactFixture(new Map(),true,true,{youtubeId:require("../app/cue-viewer").youtubeId});await f.fields["headless-heartbeat"].onclick();
 const s=f.sessions[0],button=f.fields["headless-video-load"],input=f.fields["cue-video-url"],play=f.fields["headless-cue-toggle"];
 const blank={paired:true,cue:"standby",pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"none",mediaEpoch:null,mediaReady:false,playbackState:"unavailable",playbackSequence:0,playbackCommand:null,videoOpen:true,videoReady:true,videoSequence:0,videoStatus:"none",videoId:null};
 s.opts.onCue(blank);assert.equal(button.disabled,false);assert.equal(play.hidden,true);
 input.value="https://youtu.be/abcdefghijk";button.onclick();button.onclick();
 assert.deepEqual(s.videoSent,[["abcdefghijk",blank.pairEpoch.slice(0,32)]]);assert.equal(button.disabled,true);
 const pending={...blank,mediaRole:"controller",mediaEpoch:"b".repeat(32),videoSequence:1,videoStatus:"pending"};
 s.opts.onCue(pending);assert.equal(button.disabled,true);assert.equal(play.hidden,true);
 s.opts.onCue({...pending,videoStatus:"loaded",mediaReady:true,playbackState:"ready"});
 assert.equal(button.disabled,false);assert.equal(play.textContent,"Play");
 s.opts.onCue({paired:false,cue:"standby"});assert.equal(button.disabled,true);
});

test("only a visible floating player keeps the compact session live when Watch is hidden",async()=>{
 let floating=true;
 const f=compactFixture(new Map(),true,true,{isFloating:()=>floating});
 await f.fields["headless-heartbeat"].onclick();
 const s=f.sessions[0];
 const host={paired:true,cue:"standby",pairEpoch:"a".repeat(64),layout:"normal",layoutSequence:0,mediaRole:"host",mediaEpoch:"b".repeat(32),mediaReady:true,playbackState:"playing",playbackSequence:0};
 s.opts.onHeartbeat({value:1,sequence:1,generatedAt:100});s.opts.onCue(host);
 f.visibility("hidden");
 assert.equal(s.opts.heartbeatVisible(),true);
 s.opts.onCue({...host,playbackState:"paused"});assert.equal(f.fields["headless-cue-result"].textContent,"PAUSED");
 floating=false;f.events["mogwai-float-closed"]();
 assert.equal(s.opts.heartbeatVisible(),false);
 assert.equal(f.fields["headless-cue-result"].textContent,"WAITING");
 s.opts.onCue(host);assert.equal(f.fields["headless-cue-result"].textContent,"WAITING");
 assert.equal(f.sessions.length,1);f.fields["headless-stop"].onclick();
});
