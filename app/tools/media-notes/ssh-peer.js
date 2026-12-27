(function(root){
  "use strict";
  const schema="mogwai-ssh-peer-v1";
  const max=65536;
  const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys.slice().sort().join(",");
  function parseAnswer(raw){
    if(typeof raw!=="string"||!raw.length||new TextEncoder().encode(raw).length>max)throw Error("Invalid answer size.");
    const value=JSON.parse(raw);
    if(!exact(value,["schema","type","sdp"])||value.schema!==schema||value.type!=="answer"||typeof value.sdp!=="string"||
       !/^m=application \d{1,5} UDP\/DTLS\/SCTP webrtc-datachannel$/.test(value.sdp.split(/\r?\n/).filter(l=>l.startsWith("m=")).join("\n")))
      throw Error("Invalid data-channel answer.");
    return value;
  }
  // MSIE v0 binds the SHA-256 DTLS certificate fingerprint. aiortc advertises
  // several hashes; Chromium retains only the last (SHA-512) in its normalized
  // remoteDescription. Select the protocol's SHA-256 alternative before
  // negotiating, so DTLS validates that exact fingerprint rather than merely
  // remembering a value from an answer that the browser did not validate.
  function selectSha256Answer(sdp,msie){
    const expected=msie.sdpFingerprint(sdp);
    const selected=sdp.split(/\r?\n/).filter(line=>!/^a=fingerprint:sha-(384|512) /.test(line)).join("\r\n");
    if(msie.sdpFingerprint(selected)!==expected)throw Error("Invalid SHA-256 peer fingerprint.");
    return selected;
  }
  function validateHeartbeat(v,last,notices=false){
    return exact(v,["schema","type","sequence","value","generatedAt",...(notices?["pendingJoinUntil"]:[])])&&v.schema===schema&&v.type==="heartbeat-result"&&
      Number.isSafeInteger(v.sequence)&&v.sequence===last+1&&
      Number.isSafeInteger(v.value)&&v.value>=0&&v.value<1000000&&
      Number.isSafeInteger(v.generatedAt)&&v.generatedAt>=0&&v.generatedAt<=253402300799&&
      (!notices||v.pendingJoinUntil===null||Number.isSafeInteger(v.pendingJoinUntil)&&v.generatedAt<v.pendingJoinUntil&&v.pendingJoinUntil<=v.generatedAt+8);
  }
  const MEDIA_FIELDS=["mediaRole","mediaEpoch","mediaReady","playbackState","playbackSequence","playbackCommand"];
  const VIDEO_FIELDS=["videoReady","videoSequence","videoStatus","videoId"];
  const videoId=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{11}$/.test(v);
  function source(value,links=false){
    if(videoId(value))return true;
    try{return !!links&&root.MogwaiWatchModules.link(value).href===value;}catch{return false;}
  }
  function validVideo(v,openVideo=false){return typeof v.videoReady==="boolean"&&Number.isSafeInteger(v.videoSequence)&&v.videoSequence>=0&&v.videoSequence<2**31&&
    ["none","pending","loaded","error"].includes(v.videoStatus)&&(v.videoSequence===0)===(v.videoStatus==="none")&&
    (v.videoReady?(openVideo?v.paired:v.mediaReady):v.videoSequence===0)&&
    (v.videoReady&&v.mediaRole==="host"&&v.videoStatus==="pending"?source(v.videoId,!!v.lantern):v.videoId===null);}
  const MEDIA_STATES=["playing","paused","buffering","ready","ended"];
  const mediaEpoch=v=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
  function validMedia(v){
    return ["none","host","controller"].includes(v.mediaRole)&&typeof v.mediaReady==="boolean"&&
      Number.isSafeInteger(v.playbackSequence)&&v.playbackSequence>=0&&v.playbackSequence<2**31&&
      (v.playbackSequence===0?v.playbackCommand===null:["play","pause"].includes(v.playbackCommand))&&
      (v.mediaRole==="none"?v.mediaEpoch===null&&!v.mediaReady&&v.playbackState==="unavailable"&&v.playbackSequence===0:
        v.paired&&mediaEpoch(v.mediaEpoch)&&(v.mediaReady?MEDIA_STATES.includes(v.playbackState):v.playbackState==="unavailable"&&v.playbackSequence===0));
  }
  function validLantern(v){
    if(!exact(v,["role","game","key","sequence","status","input"])||!Number.isSafeInteger(v.sequence)||v.sequence<0||v.sequence>=2**31||
       !["idle","pending","ok","failed","expired"].includes(v.status)||(v.status==="idle")!==(v.sequence===0))return false;
    if(v.role==="none")return v.key===null&&v.game===null&&v.sequence===0&&v.input===null;
    if(!["host","controller"].includes(v.role)||!mediaEpoch(v.key)||!["zork1","zork2","zork3"].includes(v.game))return false;
    if(v.role!=="host"||v.status!=="pending")return v.input===null;
    const input=v.input;
    return exact(input,["action","command"])&&(input.action==="move"?
      typeof input.command==="string"&&/^[ -~]{1,200}$/.test(input.command)&&!!input.command.trim():
      ["games","load","save","settings"].includes(input.action)&&input.command==="");
  }
  function create({peerFactory=()=>new RTCPeerConnection({iceServers:[]}),onStatus=()=>{},identity=null,msie=root.MogwaiMSIE,onHostname=()=>{},cryptoIdentity=null,heartbeat=false,onHeartbeat=()=>{},heartbeatTimeoutMs=10000,heartbeatVisible=()=>true,diagnostics=false,notices=false,cue=false,layout=false,lantern=false,media=false,video=false,openVideo=false,onCue=()=>{},onDiagnosticReady=()=>{},onDiagnosticResult=()=>{}}={}){
    if(openVideo&&!video)throw Error("Open video requires video selection.");
    if(video&&!media)throw Error("Video selection requires playback.");
    if(media&&(!cue||!layout))throw Error("Playback requires the paired layout channel.");
    if(heartbeat&&(!identity||cryptoIdentity))throw Error("Heartbeat requires the enrolled device identity.");
    if(lantern&&(!cue||!layout))throw Error("Lantern requires the paired layout channel.");
    const pc=peerFactory(),channel=pc.createDataChannel(schema,lantern?{protocol:"mogwai-controls-v1"}:undefined);
    let gameEpoch=null;
    let phase="new",timer=null,session=null,queue=Promise.resolve();
    let proofStep="data-channel setup",lastBeat=0,diagnosticReady=false,cuePaired=false;
    function heartbeatDeadline(){
      clearTimeout(timer);timer=null;
      if(!heartbeatVisible())return;
      timer=setTimeout(()=>{if(heartbeatVisible())stop("No remote heartbeat received; connection closed.");},heartbeatTimeoutMs);
    }
    function refreshHeartbeatDeadline(){if(phase==="heartbeat")heartbeatDeadline();}
    const stop=(reason="Session closed.")=>{if(phase==="closed")return;phase="closed";clearTimeout(timer);channel.close();pc.close();onStatus(reason);};
    function abort(message){stop();throw Error(message);}
    function enqueue(fn){queue=queue.then(fn).catch(()=>stop("Peer verification failed ("+proofStep+")."));}
    channel.onopen=()=>enqueue(async()=>{
      if(phase!=="answer")return stop();
      if(identity){
        if(!msie||!identity.keyPair||!/^msie:v0:[a-f0-9]{64}$/.test(identity.trustedFingerprint))return stop();
        proofStep="DTLS fingerprint";
        session=await msie.createSession({keyPair:identity.keyPair,role:"offerer",
          localFingerprint:msie.sdpFingerprint(pc.localDescription.sdp),
          remoteFingerprint:msie.sdpFingerprint(pc.remoteDescription.sdp),
          trustedFingerprint:identity.trustedFingerprint});
        if(phase==="closed")return;
        proofStep="local identity";phase="msie";onStatus("Checking pinned peer identity.");
        channel.send(JSON.stringify(session.identity()));
      }else{
        phase="test";onStatus("Transport connected; identity not verified.");
        channel.send(JSON.stringify({schema,type:"transport-test"}));
      }
    });
    channel.onmessage=event=>enqueue(async()=>{
      if(phase==="closed")return;
      proofStep="peer message";
      const value=typeof event.data==="string"&&event.data.length<=4096?JSON.parse(event.data):null;
      if(phase==="msie"){
        let reply;
        if(value?.type==="IDENTITY"){proofStep="remote identity";reply=await session.receiveIdentity(value);}
        else if(value?.type==="CHALLENGE"){proofStep="challenge signature";reply=await session.receiveChallenge(value);}
        else if(value?.type==="PROOF"){
          proofStep="remote proof signature";
          if(!await session.receiveProof(value))return stop("Peer identity does not match the trusted fingerprint.");
          if(phase==="closed")return;
          phase=heartbeat?"heartbeat":"hostname";
          onStatus(heartbeat?"Peer proof and pin verified; waiting for remote heartbeat.":"Peer proof and pin verified; requesting hostname.");
          if(heartbeat)heartbeatDeadline();
          reply=heartbeat?{schema,type:cue?(openVideo?"heartbeat-live-video-open":video?"heartbeat-live-video":media?"heartbeat-live-media":layout?"heartbeat-live-cue-layout":"heartbeat-live-cue"):"heartbeat-live"+(diagnostics?"-diagnostic":"")+(notices?"-notice":"")}:cryptoIdentity?{schema,type:"hostname",cryptoIdentity}:{schema,type:"hostname"};
        }else return stop();
        if(phase!=="closed")channel.send(JSON.stringify(reply));
      }else if(phase==="heartbeat"){
        if(cue&&session.authorized&&(!media||validMedia(value||{}))&&(!video||validVideo(value||{},openVideo))&&exact(value,["schema","type","paired","cue",...(layout?["pairEpoch","layout","layoutSequence"]:[]),...(media?MEDIA_FIELDS:[]),...(video?VIDEO_FIELDS:[]),...(lantern&&value?.lantern!==undefined?["lantern"]:[])])&&value.schema===schema&&value.type==="cue-state"&&
           typeof value.paired==="boolean"&&["go","standby"].includes(value.cue)&& (value.paired||value.cue==="standby")&&(!layout||(["full","normal"].includes(value.layout)&&Number.isSafeInteger(value.layoutSequence)&&value.layoutSequence>=0&&value.layoutSequence<2**31&&(value.paired?/^[a-f0-9]{64}$/.test(value.pairEpoch||""):value.pairEpoch===null&&value.layout==="normal"&&value.layoutSequence===0)))){
          if(value.lantern!==undefined&&(!value.paired||!validLantern(value.lantern)))return stop();
          gameEpoch=value.lantern?value.pairEpoch:null;
          cuePaired=value.paired;onCue(openVideo?{...value,videoOpen:true}:value);return;
        }
        if(diagnostics&&session.authorized&&exact(value,["schema","type"])&&value.schema===schema&&value.type==="diagnostic-ready"){
          diagnosticReady=true;onDiagnosticReady();return;
        }
        if(diagnostics&&session.authorized&&exact(value,["schema","type","sequence","stored"])&&value.schema===schema&&value.type==="diagnostic-result"&&
           Number.isSafeInteger(value.sequence)&&value.sequence>=1&&value.sequence<=128&&typeof value.stored==="boolean"){
          onDiagnosticResult(value);return;
        }
        if(!session.authorized||!validateHeartbeat(value,lastBeat,notices))return stop("Invalid or out-of-order remote heartbeat.");
        lastBeat=value.sequence;channel.send(JSON.stringify({schema,type:"heartbeat-ack",sequence:lastBeat}));heartbeatDeadline();onStatus("Live · remote heartbeat received.");onHeartbeat(value);
      }else if(phase==="hostname"){
        if(!session.authorized||!exact(value,cryptoIdentity?["schema","type","hostname","cryptoAddress"]:["schema","type","hostname"])||value.schema!==schema||
           value.type!=="hostname-result"||typeof value.hostname!=="string"||!value.hostname.length||value.hostname.length>255||cryptoIdentity&&value.cryptoAddress!==cryptoIdentity.payload.address)return stop();
        clearTimeout(timer);phase="ok";onStatus("Verified pinned peer returned hostname.");onHostname(value.hostname,cryptoIdentity?value.cryptoAddress:null);
      }else{
        if(phase!=="test"||!exact(value,["schema","type"])||value.schema!==schema||value.type!=="transport-ok")return stop();
        clearTimeout(timer);phase="ok";onStatus("Transport test passed (not an authenticated identity).");
      }
    });
    pc.oniceconnectionstatechange=()=>{if(pc.iceConnectionState==="failed")stop("Network connection failed (ICE).");};
    channel.onerror=()=>stop("Data channel failed.");
    channel.onclose=()=>stop("Peer disconnected.");
    async function offer(){
      if(phase!=="new")throw Error("Start a new transport session.");
      phase="gather";
      try{
        await pc.setLocalDescription(await pc.createOffer());
        if(pc.iceGatheringState!=="complete"){
          await new Promise((resolve,reject)=>{
            const change=()=>{if(pc.iceGatheringState==="complete"){cleanup();resolve();}};
            const timeout=setTimeout(()=>{cleanup();reject(Error("ICE gathering timed out."));},15000);
            function cleanup(){clearTimeout(timeout);pc.removeEventListener("icegatheringstatechange",change);}
            pc.addEventListener("icegatheringstatechange",change);change();
          });
        }
        if(phase!=="gather")throw Error("Transport closed.");
        const raw=JSON.stringify({schema,type:"offer",sdp:pc.localDescription.sdp});
        if(new TextEncoder().encode(raw).length>max)throw Error("Offer too large.");
        phase="offer";timer=setTimeout(()=>stop("Session expired; create a new offer."),60000);return raw;
      }catch(e){stop(e?.message||"Session closed.");throw e;}
    }
    async function answer(raw){
      if(phase!=="offer")throw Error("No outstanding offer.");
      try{const value=parseAnswer(raw);const sdp=identity?selectSha256Answer(value.sdp,msie):value.sdp;phase="answer";await pc.setRemoteDescription({type:value.type,sdp});}
      catch(e){abort(e.message);}
    }
    function reportDiagnostic(event){
      if(!diagnosticReady||phase!=="heartbeat"||channel.readyState!=="open"||(channel.bufferedAmount||0)>8192)return false;
      try{
        const raw=JSON.stringify({schema,type:"direct-diagnostic",...event});
        if(raw.length>1024)return false;
        channel.send(raw);return true;
      }catch{return false;}
    }
    function sendLantern(message,pairEpoch){
      if(!lantern||!gameEpoch||gameEpoch!==pairEpoch||!cuePaired||phase!=="heartbeat"||
         !session?.authorized||!heartbeatVisible()||channel.readyState!=="open"||(channel.bufferedAmount||0)>4096)return false;
      try{
        const raw=JSON.stringify({schema,type:"lantern",pairEpoch,message});
        if(raw.length>1024)return false;
        channel.send(raw);return true;
      }catch{return false;}
    }
    function sendCue(value){
      if(!cue||!cuePaired||phase!=="heartbeat"||!session?.authorized||channel.readyState!=="open"||(channel.bufferedAmount||0)>4096||!["go","standby"].includes(value))return false;
      channel.send(JSON.stringify({schema,type:"cue-set",cue:value}));return true;
    }
    function sendLayout(value){
      if(!cue||!layout||!cuePaired||phase!=="heartbeat"||!session?.authorized||channel.readyState!=="open"||(channel.bufferedAmount||0)>4096||!["full","normal"].includes(value))return false;
      channel.send(JSON.stringify({schema,type:"cue-layout",layout:value}));return true;
    }
    function sendMedia(type,epoch,payload={}){
      if(!media||!cuePaired||phase!=="heartbeat"||!session?.authorized||channel.readyState!=="open"||(channel.bufferedAmount||0)>4096)return false;
      channel.send(JSON.stringify({schema,type,epoch,...payload}));return true;
    }
    function reportPlayback(state,epoch=null){
      if(!MEDIA_STATES.includes(state)||(epoch!==null&&!mediaEpoch(epoch)))return false;
      return sendMedia("media-report",epoch,{state});
    }
    function releasePlayback(epoch){
      return mediaEpoch(epoch)&&sendMedia("media-release",epoch);
    }
    function sendPlayback(command,epoch){
      return ["play","pause"].includes(command)&&mediaEpoch(epoch)&&sendMedia("media-command",epoch,{command});
    }
    function sendVideo(id,epoch){return video&&source(id,!!gameEpoch)&&mediaEpoch(epoch)&&sendMedia("video-request",epoch,{id});}
    function reportVideo(status,sequence,epoch){return video&&["loaded","error"].includes(status)&&Number.isSafeInteger(sequence)&&sequence>=1&&sequence<2**31&&mediaEpoch(epoch)&&sendMedia("video-result",epoch,{status,sequence});}
    return {offer,answer,stop,refreshHeartbeatDeadline,reportDiagnostic,sendLantern,sendCue,sendLayout,reportPlayback,releasePlayback,sendPlayback,sendVideo,reportVideo,get phase(){return phase;}};
  }
  const api={schema,parseAnswer,selectSha256Answer,validateHeartbeat,create};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.MogwaiSSHPeer=api;
})(typeof window!=="undefined"?window:globalThis);
