(function(root){
  "use strict";
  const REQUEST="mogwai.webrtc.rendezvous.request.v1",REPLY="mogwai.webrtc.rendezvous.reply.v1";
  const SCHEMA="mogwai-direct-heartbeat-v1",HEX=/^[a-f0-9]{64}$/;
  const exact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===keys.slice().sort().join(",");
  const hex=s=>typeof s==="string"&&HEX.test(s);
  const peerId=s=>typeof s==="string"&&(s.length===32||s.length===36)&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(s);
  const now=()=>Math.floor(Date.now()/1000);
  const random=()=>Array.from(root.crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
  function sdpValid(sdp,msie){
    if(typeof sdp!=="string"||sdp.length>6000||/[^\x20-\x7e\r\n]/.test(sdp)||
       !/^m=application \d{1,5} UDP\/DTLS\/SCTP webrtc-datachannel$/.test(sdp.split(/\r?\n/).filter(x=>x.startsWith("m=")).join("\n")))throw Error("Data-only negotiation required.");
    msie.sdpFingerprint(sdp);return sdp;
  }
  function validateBeat(v,last){
    return exact(v,["schema","type","sequence","value","generatedAt"])&&v.schema===SCHEMA&&v.type==="beat"&&
      Number.isSafeInteger(v.sequence)&&v.sequence===last+1&&Number.isSafeInteger(v.value)&&v.value>=0&&v.value<1000000&&
      Number.isSafeInteger(v.generatedAt)&&v.generatedAt>=0&&v.generatedAt<=253402300799;
  }
  // Return aggregate ICE metadata only, never candidate addresses, SDP,
  // network URL, credentials or free-form browser error messages.
  // Exact default ICE configuration in PeerJS v1.5.0 lib/util.ts.
  // The authenticated rigler.org signaling broker remains independent.
  // TURN is an encrypted transport fallback, not a direct network path.
  function peerJsIceConfig(){
    return {iceServers:[
      {urls:"stun:stun.l.google.com:19302"},
      {urls:["turn:eu-0.turn.peerjs.com:3478","turn:us-0.turn.peerjs.com:3478"],username:"peerjs",credential:"peerjsp"}
    ],sdpSemantics:"unified-plan"};
  }
  function candidateCounts(sdp){
    const c=[0,0,0,0,0,0,0,0],kinds=["host","srflx","prflx","relay"];
    if(typeof sdp!=="string")return c;
    for(const line of sdp.split(/\r?\n/)){
      if(!line.startsWith("a=candidate:"))continue;
      const tokens=line.trim().split(/\s+/),kind=tokens[tokens.indexOf("typ")+1],idx=kinds.indexOf(kind);
      c[idx>=0?idx:7]++;
      if(/\.local$/i.test(tokens[4]||""))c[4]++;
      if((tokens[2]||"").toLowerCase()==="udp")c[5]++;
      if((tokens[2]||"").toLowerCase()==="tcp")c[6]++;
    }
    return c.map(n=>Math.min(65535,n));
  }
  function failureCode(message){
    message=String(message||"").toLowerCase();
    if(/\bice\b|network|fetch|connection failed/.test(message))return "network";
    if(/timed out|timeout|no heartbeat/.test(message))return "timeout";
    if(/expires|expired|ended/.test(message))return "expired";
    if(/unverified|pin|identity/.test(message))return "pin";
    if(/proof|signature/.test(message))return "proof";
    if(/sdp|description|negotiation/.test(message))return "sdp";
    if(/rendezvous|opt-in|introduction/.test(message))return "broker";
    if(/channel|disconnect/.test(message))return "channel";
    if(/stopped|stop/.test(message))return "user";
    if(/stale|sleep|background/.test(message))return "background";
    return "unknown";
  }
  async function apiRequest({msie,signaling,fetcher,keyPair,serverPublicKey,join,op,fields={},signal}){
    if(!hex(join)||!["join","poll","offer","answer","peerjs-id","leave"].includes(op)||
       await msie.fingerprint(serverPublicKey)!==signaling.RIGLER_PIN)throw Error("Unverified rigler.org identity.");
    const pub=await msie.publicHex(keyPair);
    const msg=await msie.attest(keyPair,serverPublicKey,REQUEST,JSON.stringify({op,at:now(),join,...fields}));
    const response=await fetcher(signaling.RIGLER_URL+"/rendezvous",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(msg),signal,credentials:"omit",cache:"no-store",redirect:"error"});
    if(!response.ok){
      const error=Error(response.status===403?"Device is not enrolled or this invitation was replaced.":response.status===429?"Rendezvous temporarily rate-limited or conflicting description. Retry Join.":"Rigler.org rendezvous unavailable.");
      error.status=response.status;throw error;
    }
    const raw=await response.text();
    if(raw.length>32768)throw Error("Oversize rendezvous reply.");
    const signed=JSON.parse(raw);
    if(signed.publicKey!==serverPublicKey||!await msie.verifyAttestation(signed,pub,REPLY))throw Error("Unverified rendezvous reply.");
    const p=JSON.parse(signed.payload);
    if(p.requestId!==msg.id||p.join!==join)throw Error("Rendezvous reply does not match this request.");
    if(["left","waiting"].includes(p.state)&&exact(p,["requestId","join","state"]))return p;
    if(p.state!=="paired"||!exact(p,["requestId","join","state","pair","peerPublicKey","role","signal"])||
       !hex(p.pair)||!hex(p.peerPublicKey)||p.peerPublicKey===pub||p.peerPublicKey===serverPublicKey||
       p.role!==(pub<p.peerPublicKey?"offerer":"answerer")||!(p.signal===null||typeof p.signal==="object"))
      throw Error("Invalid paired device introduction.");
    return p;
  }
  async function verifyPeerSignal(msie,serverPublicKey,pub,pair,peerPub,msg,expected){
    if(!msg||msg.publicKey!==peerPub||!await msie.verifyAttestation(msg,serverPublicKey,REQUEST))throw Error("Invalid peer signaling signature.");
    const p=JSON.parse(msg.payload);
    // A signed peer description is bound to this exact introduction, recipient and role.
    if(!exact(p,["op","at","join","pair","peer","sdp"])||p.op!==expected||p.peer!==pub||p.pair!==pair||
       !hex(p.join)||!Number.isSafeInteger(p.at)||p.at<now()-90||p.at>now()+5)
      throw Error("Peer description does not match this introduction.");
    return sdpValid(p.sdp,msie);
  }
  function create({msie,signaling,fetcher,peerFactory=config=>new RTCPeerConnection(config),onStatus=()=>{},onPeer=()=>{},onHeartbeat=()=>{},onTransport=()=>{},
      beatInterval=3000,beatTimeout=12000,pollInterval=2000,onDiagnostic=()=>{}}={}){
    let pc=null,channel=null,session=null,phase="new",queue=Promise.resolve(),join=null,keyPair=null,serverPublicKey=null;
    let timer=null,beats=null,stale=null,nextBeat=0,lastBeat=0,closed=false;
    const controller=new AbortController();
    let attempt="",pairTag="",diagRole="unknown",diagSeq=0;
    const diag=(event,state="none",counts=[0,0,0,0,0,0,0,0])=>{
      if(!attempt||diagSeq>=128)return;
      try{onDiagnostic({attempt,pair:pairTag,sequence:++diagSeq,role:diagRole,event,state,counts});}catch{}
    };
    const collectStats=()=>{
      if(!pc?.getStats)return;
      // Snapshot before closing; keep only state counts and selected type.
      try{
        Promise.resolve(pc.getStats()).then(report=>{
          const counts=[0,0,0,0,0,0,0,0],states=["succeeded","failed","in-progress","waiting","frozen"];
          let selected=null,selectedId=null;
          for(const v of report.values()){
            if(v.type==="transport"&&v.selectedCandidatePairId)selectedId=v.selectedCandidatePairId;
            if(v.type!=="candidate-pair")continue;
            counts[0]++;const idx=states.indexOf(v.state);if(idx>=0)counts[idx+1]++;
            if(v.selected||v.nominated&&v.state==="succeeded")selected=v;
          }
          if(selectedId&&report.get(selectedId))selected=report.get(selectedId);
          let kind="none",route="unknown";
          if(selected){
            const local=report.get(selected.localCandidateId)?.candidateType,remote=report.get(selected.remoteCandidateId)?.candidateType;
            const known=["host","srflx","prflx","relay"];
            if(local==="relay"||remote==="relay"){kind="relay";route="relay";}
            else if(known.includes(local)&&known.includes(remote)){kind=local;route="direct";}
            else kind="other";
            counts[6]=selected.bytesSent>0?1:0;counts[7]=selected.bytesReceived>0?1:0;
          }
          if(selected&&route!=="unknown")onTransport(route);
          diag("stats",kind,counts.map(n=>Math.min(65535,n)));
        }).catch(()=>{});
      }catch{}
    };

    const sendReq=(op,fields={},signal=controller.signal)=>apiRequest({msie,signaling,fetcher,keyPair,serverPublicKey,join,op,fields,signal});
    function leave(){
      if(!join||!keyPair||!serverPublicKey)return;
      const c=new AbortController(),t=setTimeout(()=>c.abort(),4000);
      sendReq("leave",{},c.signal).catch(()=>{}).finally(()=>clearTimeout(t));
    }
    function stop(reason="Direct connection stopped.",notifyServer=false){
      if(closed)return;
      const code=failureCode(reason);diag(code==="user"?"stop":"failure",code);collectStats();
      closed=true;phase="closed";
      controller.abort();clearTimeout(timer);clearInterval(beats);clearTimeout(stale);
      try{channel?.close();}catch{}try{pc?.close();}catch{}
      if(notifyServer)leave();
      onStatus(reason,phase);
    }
    function guard(){if(closed)throw Error("Direct connection stopped.");}
    function status(message,next){guard();phase=next;onStatus(message,phase);}
    function delay(){
      return new Promise((resolve,reject)=>{
        const abort=()=>{clearTimeout(t);controller.signal.removeEventListener("abort",abort);reject(Error("Stopped"));};
        const t=setTimeout(()=>{controller.signal.removeEventListener("abort",abort);resolve();},pollInterval);
        if(controller.signal.aborted)abort();else controller.signal.addEventListener("abort",abort,{once:true});
      });
    }
    function deadline(){
      clearTimeout(stale);
      stale=setTimeout(()=>stop("No heartbeat received from the other device. Join again."),beatTimeout);
    }
    function send(v){if(!closed&&channel?.readyState==="open")channel.send(JSON.stringify(v));else throw Error("Direct data channel closed.");}
    function localBeat(){
      const value=root.crypto.getRandomValues(new Uint32Array(1))[0]%1000000;
      send({schema:SCHEMA,type:"beat",sequence:++nextBeat,value,generatedAt:now()});
    }
    function enqueue(fn){queue=queue.then(async()=>{if(!closed)await fn();}).catch(()=>stop("Direct peer proof or heartbeat failed."));}
    function attach(c,role,pin){
      if(channel||c.label!==SCHEMA){c.close();throw Error("Unexpected data channel.");}
      channel=c;diag("channel","connecting");
      const opened=()=>enqueue(async()=>{
        if(session)return;
        diag("channel","open");
        session=await msie.createSession({keyPair,role,localFingerprint:msie.sdpFingerprint(pc.localDescription.sdp),remoteFingerprint:msie.sdpFingerprint(pc.remoteDescription.sdp),trustedFingerprint:pin});
        status("Verifying the other device over WebRTC…","proof");
        send(session.identity());
      });
      c.onopen=opened;
      c.onmessage=e=>enqueue(async()=>{
        if(typeof e.data!=="string"||e.data.length>4096)throw Error("Invalid message.");
        const m=JSON.parse(e.data);
        if(phase==="proof"&&session){
          if(m.type==="IDENTITY"){diag("proof","identity");send(await session.receiveIdentity(m));}
          else if(m.type==="CHALLENGE"){diag("proof","challenge");send(await session.receiveChallenge(m));}
          else if(m.type==="PROOF"){
            if(!await session.receiveProof(m))throw Error("Unexpected peer identity.");
            diag("proof","verified");clearTimeout(timer);status("Direct device identity verified; awaiting peer heartbeat…","connected");
            deadline();localBeat();beats=setInterval(()=>{try{localBeat();}catch{stop("Direct channel closed.");}},beatInterval);
          }else throw Error("Unexpected proof message.");
        }else if(phase==="connected"&&session?.authorized&&validateBeat(m,lastBeat)){
          lastBeat=m.sequence;if(lastBeat===1){diag("heartbeat","ok");collectStats();}deadline();onHeartbeat(m);
        }else throw Error("Message before verified proof or malformed heartbeat.");
      });
      c.onerror=()=>stop("Direct data channel error.");
      c.onclose=()=>stop("Other device disconnected.");
      if(c.readyState==="open")opened();
    }
    async function gather(type){
      await pc.setLocalDescription(await (type==="offer"?pc.createOffer():pc.createAnswer()));
      if(pc.iceGatheringState!=="complete")await new Promise((resolve,reject)=>{
        const cleanup=()=>{clearTimeout(t);pc.removeEventListener("icegatheringstatechange",change);controller.signal.removeEventListener("abort",abort);};
        const change=()=>{if(pc?.iceGatheringState==="complete"){cleanup();resolve();}};
        const abort=()=>{cleanup();reject(Error("Stopped."));};
        const t=setTimeout(()=>{cleanup();const current=pc?.localDescription?.sdp||"";diag("local-candidates","timeout",candidateCounts(current));reject(Error("ICE gathering timed out."));},30000);
        pc.addEventListener("icegatheringstatechange",change);
        controller.signal.addEventListener("abort",abort,{once:true});change();
      });
      guard();const sdp=sdpValid(pc.localDescription.sdp,msie);diag("local-candidates","ok",candidateCounts(sdp));return sdp;
    }
    async function start(){
      if(phase!=="new")throw Error("Join once per session.");
      attempt=random().slice(0,32);diag("start");status("Checking enrolled rigler.org identity…","joining");
      timer=setTimeout(()=>stop("Device rendezvous expired. Join again on both devices."),95000);
      try{
        keyPair=await msie.loadOrCreateKey();guard();
        const pub=await msie.publicHex(keyPair);
        serverPublicKey=await signaling.serverIdentity(msie,fetcher,controller.signal);guard();diag("host","ok");join=random();
        let p=await sendReq("join");guard();diag("join",p.state==="paired"?"paired":"waiting");
        status("Waiting for the other enrolled device to join…","waiting");
        while(p.state==="waiting"){await delay();p=await sendReq("poll");guard();}
        if(p.state!=="paired")throw Error("Introduction ended.");
        const pair=p.pair,peerPub=p.peerPublicKey,role=p.role,pin=await msie.fingerprint(peerPub);
        guard();pairTag=pair.slice(0,16);diagRole=role;diag("pair","paired");onPeer(pin);status("Both devices opted in. Opening direct WebRTC…","negotiating");
        pc=peerFactory(peerJsIceConfig());
        pc.onicegatheringstatechange=()=>diag("ice-gather",pc.iceGatheringState);
        pc.onsignalingstatechange=()=>diag("signaling",pc.signalingState);
        pc.onicecandidateerror=e=>diag("candidate-error","other",[Math.min(65535,Math.max(0,Number.isInteger(e.errorCode)?e.errorCode:0)),0,0,0,0,0,0,0]);
        pc.oniceconnectionstatechange=()=>{diag("ice",pc.iceConnectionState);collectStats();if(pc?.iceConnectionState==="failed")stop("WebRTC network path failed with PeerJS ICE servers.");};
        pc.onconnectionstatechange=()=>{diag("connection",pc.connectionState);collectStats();if(pc?.connectionState==="failed")stop("WebRTC network path failed with PeerJS ICE servers.");};
        const verifyPair=result=>{if(result.state!=="paired"||result.peerPublicKey!==peerPub||result.pair!==pair||result.role!==role)throw Error("Introduction changed.");return result;};
        async function awaitSignal(){
          while(!p.signal){await delay();p=verifyPair(await sendReq("poll"));guard();}
          return verifyPeerSignal(msie,serverPublicKey,pub,pair,peerPub,p.signal,role==="offerer"?"answer":"offer");
        }
        if(role==="offerer"){
          attach(pc.createDataChannel(SCHEMA),role,pin);
          const sdp=await gather("offer");diag("offer-local","ok");
          p=verifyPair(await sendReq("offer",{pair,peer:peerPub,sdp}));guard();diag("offer-sent","ok");
          const remote=await awaitSignal();guard();diag("answer-remote","ok");diag("remote-candidates","ok",candidateCounts(remote));await pc.setRemoteDescription({type:"answer",sdp:remote});
        }else{
          pc.ondatachannel=e=>{try{attach(e.channel,role,pin);}catch{stop("Unexpected peer channel.");}};
          const remote=await awaitSignal();guard();diag("offer-remote","ok");diag("remote-candidates","ok",candidateCounts(remote));await pc.setRemoteDescription({type:"offer",sdp:remote});
          const sdp=await gather("answer");diag("answer-local","ok");p=verifyPair(await sendReq("answer",{pair,peer:peerPub,sdp}));guard();diag("answer-sent","ok");
        }
        // No polling after negotiated SDP. The direct channel carries all beats.
      }catch(e){if(!closed)stop(e.message||"Device connection failed.",true);}
    }
    return {start,stop,get phase(){return phase;}};
  }
  async function verifyPeerIdSignal(msie,serverPublicKey,pub,pair,peerPub,msg){
    if(!msg||msg.publicKey!==peerPub||!await msie.verifyAttestation(msg,serverPublicKey,REQUEST))throw Error("Invalid PeerJS ID signature.");
    const p=JSON.parse(msg.payload);
    if(!exact(p,["op","at","join","pair","peer","sessionId"])||p.op!=="peerjs-id"||p.peer!==pub||p.pair!==pair||
       !hex(p.join)||!Number.isSafeInteger(p.at)||p.at<now()-90||p.at>now()+5||!peerId(p.sessionId))
      throw Error("PeerJS ID does not match this introduction.");
    return p.sessionId;
  }
  function loadPeerJS(){
    if(root.Peer)return Promise.resolve(root.Peer);
    if(!root.document)return Promise.reject(Error("PeerJS loader unavailable."));
    return new Promise((resolve,reject)=>{
      const script=root.document.createElement("script");
      const timer=setTimeout(()=>{script.remove();reject(Error("PeerJS load timed out."));},15000);
      script.src="https://unpkg.com/peerjs@1.5.0/dist/peerjs.min.js";script.crossOrigin="anonymous";
      script.onload=()=>{clearTimeout(timer);root.Peer?resolve(root.Peer):reject(Error("PeerJS unavailable."));};
      script.onerror=()=>{clearTimeout(timer);reject(Error("PeerJS could not load."));};root.document.head.append(script);
    });
  }
  function createPeerJS({msie,signaling,fetcher,loadPeer=loadPeerJS,peerFactory=(_id,Peer)=>new Peer(null,{debug:2}),
      onStatus=()=>{},onPeer=()=>{},onHeartbeat=()=>{},onTransport=()=>{},onDiagnostic=()=>{},onInvitation=()=>{},expectedRemoteId="",
      beatInterval=3000,beatTimeout=12000,pollInterval=2000}={}){
    let peer=null,connection=null,pc=null,session=null,phase="new",closed=false,queue=Promise.resolve();
    let keyPair=null,serverPublicKey=null,join=null,own=null,remoteId=null,peerPub=null,peerPin=null,role="unknown",pair=null;
    let attempt="",diagSeq=0,nextSeq=0,lastSeq=0,timer=null,beats=null,stale=null,proofStarted=false;
    let expected=expectedRemoteId;
    const pending=[],controller=new AbortController();
    const sendReq=(op,fields={},signal=controller.signal)=>apiRequest({msie,signaling,fetcher,keyPair,serverPublicKey,join,op,fields,signal});
    function diag(event,state="none",counts=[0,0,0,0,0,0,0,0]){
      if(!attempt||diagSeq>=128)return;
      try{onDiagnostic({attempt,pair:pair?pair.slice(0,16):"",sequence:++diagSeq,role,event,state,counts});}catch{}
    }
    function collectStats(){
      if(!pc?.getStats)return;
      try{
        Promise.resolve(pc.getStats()).then(report=>{
          const counts=[0,0,0,0,0,0,0,0],states=["succeeded","failed","in-progress","waiting","frozen"],known=["host","srflx","prflx","relay"];let selected=null,selectedId=null;
          for(const v of report.values()){
            if(v.type==="transport"&&v.selectedCandidatePairId)selectedId=v.selectedCandidatePairId;
            if(v.type!=="candidate-pair")continue;
            counts[0]++;const idx=states.indexOf(v.state);if(idx>=0)counts[idx+1]++;
            if(v.selected||v.nominated&&v.state==="succeeded")selected=v;
          }
          if(selectedId&&report.get(selectedId))selected=report.get(selectedId);
          let kind="none",route="unknown";
          if(selected){
            const local=report.get(selected.localCandidateId)?.candidateType,remote=report.get(selected.remoteCandidateId)?.candidateType;
            if(local==="relay"||remote==="relay"){kind="relay";route="relay";}
            else if(known.includes(local)&&known.includes(remote)){kind=local;route="direct";}
            else kind="other";
            counts[6]=selected.bytesSent>0?1:0;counts[7]=selected.bytesReceived>0?1:0;
          }
          if(selected&&route!=="unknown"&&!closed)onTransport(route);
          diag("stats",kind,counts.map(n=>Math.min(65535,n)));
        }).catch(()=>{});
      }catch{}
    }
    function candidates(){
      if(pc?.localDescription?.sdp)diag("local-candidates","ok",candidateCounts(pc.localDescription.sdp));
      if(pc?.remoteDescription?.sdp)diag("remote-candidates","ok",candidateCounts(pc.remoteDescription.sdp));
    }
    function leave(){
      if(!join||!keyPair||!serverPublicKey)return;
      const c=new AbortController(),t=setTimeout(()=>c.abort(),4000);
      sendReq("leave",{},c.signal).catch(()=>{}).finally(()=>clearTimeout(t));
    }
    function stop(reason="Direct connection stopped.",notifyServer=false){
      if(closed)return;
      const code=failureCode(reason);diag(code==="user"?"stop":"failure",code);candidates();collectStats();
      closed=true;phase="closed";controller.abort();clearTimeout(timer);clearInterval(beats);clearTimeout(stale);
      try{connection?.close();}catch{}try{peer?.destroy();}catch{}
      if(notifyServer)leave();onStatus(reason,phase);
    }
    function guard(){if(closed)throw Error("Direct connection stopped.");}
    function status(message,next){guard();phase=next;onStatus(message,phase);}
    function delay(){return new Promise((resolve,reject)=>{
      const abort=()=>{clearTimeout(t);controller.signal.removeEventListener("abort",abort);reject(Error("Stopped"));};
      const t=setTimeout(()=>{controller.signal.removeEventListener("abort",abort);resolve();},pollInterval);
      if(controller.signal.aborted)abort();else controller.signal.addEventListener("abort",abort,{once:true});
    });}
    function deadline(){clearTimeout(stale);stale=setTimeout(()=>stop("Other device heartbeat timed out."),beatTimeout);}
    function send(v){if(closed||!connection?.open)throw Error("Direct channel closed.");connection.send(JSON.stringify(v));}
    function localBeat(){send({schema:SCHEMA,type:"beat",sequence:++nextSeq,value:root.crypto.getRandomValues(new Uint32Array(1))[0]%1000000,generatedAt:now()});}
    function enqueue(fn){queue=queue.then(async()=>{if(!closed)await fn();}).catch(()=>stop("Direct peer proof or heartbeat failed."));}
    async function receive(raw){
      if(typeof raw!=="string"||raw.length>4096)throw Error("Invalid message");
      const m=JSON.parse(raw);
      if(phase==="proof"&&session){
        if(m.type==="IDENTITY"){diag("proof","identity");send(await session.receiveIdentity(m));}
        else if(m.type==="CHALLENGE"){diag("proof","challenge");send(await session.receiveChallenge(m));}
        else if(m.type==="PROOF"){
          if(!await session.receiveProof(m))throw Error("Unexpected device identity");
          guard();diag("proof","verified");clearTimeout(timer);status("Device identity verified; awaiting peer heartbeat…","connected");
          deadline();localBeat();beats=setInterval(()=>{try{localBeat();}catch{stop("Direct channel closed.");}},beatInterval);
        }else throw Error("Unexpected proof message");
      }else if(phase==="connected"&&session?.authorized&&validateBeat(m,lastSeq)){
        lastSeq=m.sequence;if(lastSeq===1){diag("heartbeat","ok");collectStats();}deadline();onHeartbeat(m);
      }else throw Error("Message before proof or malformed heartbeat");
    }
    function ready(){
      if(closed||proofStarted||!connection?.open||!remoteId)return;
      if(connection.peer!==remoteId){stop("PeerJS ID did not match authenticated introduction.",true);return;}
      proofStarted=true;pc=connection.peerConnection;
      enqueue(async()=>{
        if(!pc)throw Error("No WebRTC transport");
        diag("channel","open");candidates();collectStats();
        session=await msie.createSession({keyPair,role,localFingerprint:msie.sdpFingerprint(pc.localDescription.sdp),
          remoteFingerprint:msie.sdpFingerprint(pc.remoteDescription.sdp),trustedFingerprint:peerPin});
        status("Verifying the other device over PeerJS WebRTC…","proof");send(session.identity());
        for(const raw of pending.splice(0))await receive(raw);
      });
    }
    function attach(c,inbound){
      if(closed||connection||!peerId(c.peer)||c.peer===own||
         (inbound&&role!=="answerer")||(!inbound&&role!=="offerer")||(remoteId&&c.peer!==remoteId)){
        try{c.close();}catch{}return;
      }
      connection=c;pc=c.peerConnection;diag("channel","connecting");
      if(pc){
        const watch=(ev,fn)=>pc.addEventListener?.(ev,()=>{if(!closed&&connection===c)fn();});
        const ice=()=>{if(pc.iceConnectionState)diag("ice",pc.iceConnectionState);collectStats();if(pc.iceConnectionState==="failed")stop("PeerJS ICE network failed.");};
        const state=()=>{if(pc.connectionState)diag("connection",pc.connectionState);collectStats();if(pc.connectionState==="failed")stop("PeerJS network connection failed.");};
        const gather=()=>{if(pc.iceGatheringState)diag("ice-gather",pc.iceGatheringState);candidates();};
        const sig=()=>{if(pc.signalingState)diag("signaling",pc.signalingState);candidates();};
        watch("iceconnectionstatechange",ice);watch("connectionstatechange",state);watch("icegatheringstatechange",gather);watch("signalingstatechange",sig);
        pc.addEventListener?.("icecandidateerror",e=>{if(!closed&&connection===c){const kind=typeof e.url==="string"&&e.url.startsWith("turn")?2:typeof e.url==="string"&&e.url.startsWith("stun")?1:0;
          diag("candidate-error","other",[Math.min(65535,Math.max(0,Number.isInteger(e.errorCode)?e.errorCode:0)),kind,0,0,0,0,0,0]);}});
        ice();state();gather();sig();
      }
      c.on("open",ready);
      c.on("data",raw=>{if(closed||connection!==c)return;if(proofStarted)enqueue(()=>receive(raw));
        else if(typeof raw==="string"&&raw.length<=4096&&pending.length<4)pending.push(raw);else stop("Unexpected pre-proof data.");});
      c.on("error",()=>{if(connection===c)stop("PeerJS data channel failed.");});
      c.on("close",()=>{if(connection===c)stop("Other device disconnected.");});
      ready();
    }
    async function start(){
      if(phase!=="new")throw Error("Join once per session.");
      if(expected&&!peerId(expected))throw Error("Invalid scanned PeerJS ID.");
      attempt=random().slice(0,32);diag("start");status("Checking enrolled rigler.org identity…","joining");
      timer=setTimeout(()=>stop("Device rendezvous expired. Join again on both devices.",true),95000);
      try{
        const Peer=await loadPeer();guard();
        keyPair=await msie.loadOrCreateKey();guard();const pub=await msie.publicHex(keyPair);
        serverPublicKey=await signaling.serverIdentity(msie,fetcher,controller.signal);guard();diag("host","ok");join=random();
        // Exact upstream Cue PeerJS 1.5.0 transport: cloud assigns the
        // opaque ID and the library owns all ICE/default options.
        status("Opening the original Cue PeerJS signaling service…","joining");
        peer=peerFactory(null,Peer);
        peer.on("connection",c=>attach(c,true));
        peer.on("disconnected",()=>{if(!closed)diag("signaling","disconnected");});
        peer.on("close",()=>{if(!closed)stop("PeerJS signaling closed.");});
        await new Promise((resolve,reject)=>{
          const cleanup=()=>{clearTimeout(t);controller.signal.removeEventListener("abort",abort);};
          const abort=()=>{cleanup();reject(Error("Stopped."));};
          const t=setTimeout(()=>{cleanup();reject(Error("PeerJS signaling timed out."));},20000);
          controller.signal.addEventListener("abort",abort,{once:true});
          peer.on("open",actual=>{cleanup();if(!peerId(actual)||own&&actual!==own)reject(Error("Unexpected PeerJS ID."));else{own=actual;diag("signaling","open");resolve();}});
          peer.on("error",()=>{cleanup();reject(Error("PeerJS signaling or connection failed."));if(!closed)stop("PeerJS signaling or connection failed.",true);});
        });
        guard();onInvitation(own);
        async function poll(){
          for(let n=0;n<4;n++){
            try{return await sendReq("poll");}
            catch(e){if(e?.status!==429||n===3)throw e;await delay();}
          }
        }
        function clearPending(){
          const old=connection;connection=null;pc=null;remoteId=null;proofStarted=false;session=null;pending.length=0;
          try{old?.close();}catch{}
        }
        let p=await sendReq("join");guard();diag("join",p.state==="paired"?"paired":"waiting");
        // The user's consent belongs to this local join token. If the OTHER
        // device freshly joins, restart only the pair exchange; an old local
        // join token cannot affect a newer one on the server.
        for(let retries=0;retries<8;retries++){
          status("Waiting for the other enrolled device to join…","waiting");
          while(p.state==="waiting"){await delay();p=await poll();guard();}
          if(p.state!=="paired")throw Error("Introduction ended.");
          if(pair!==p.pair&&pair!==null)clearPending();
          pair=p.pair;peerPub=p.peerPublicKey;role=p.role;peerPin=await msie.fingerprint(peerPub);guard();diag("pair","paired");onPeer(peerPin);
          const same=x=>x.state==="paired"&&x.pair===pair&&x.peerPublicKey===peerPub&&x.role===role;
          status("Exchanging authenticated PeerJS IDs…","negotiating");
          try{p=await sendReq("peerjs-id",{pair,peer:peerPub,sessionId:own});guard();}
          catch(e){
            if(e?.status!==403&&e?.status!==429)throw e;
            const current=await poll();guard();
            if(same(current)&&e.status===403)throw e;
            p=current;await delay();continue;
          }
          if(!same(p)){clearPending();continue;}
          while(!p.signal){await delay();p=await poll();guard();if(!same(p))break;}
          if(!same(p)){clearPending();continue;}
          remoteId=await verifyPeerIdSignal(msie,serverPublicKey,pub,pair,peerPub,p.signal);guard();
          if(remoteId===own)throw Error("Unexpected duplicate PeerJS ID.");
          if(expected&&remoteId!==expected)throw Error("Scanned PeerJS ID does not match the authenticated other device.");
          if(role==="offerer"){
            if(connection)throw Error("Unexpected inbound connection.");
            attach(peer.connect(remoteId,{reliable:true}),false);
          }else ready();
          return;
        }
        throw Error("Other device restarted repeatedly. Join again.");
      }catch(e){if(!closed)stop(e.message||"PeerJS device connection failed.",true);}
    }
    function expect(id){
      if(!peerId(id)||id===own)return false;
      expected=id;
      if(remoteId&&remoteId!==expected){stop("Scanned PeerJS ID does not match the authenticated other device.",true);return false;}
      return true;
    }
    return {start,stop,expect,get phase(){return phase;}};
  }
  const api={REQUEST,REPLY,SCHEMA,apiRequest,verifyPeerSignal,create,validateBeat,sdpValid,candidateCounts,failureCode,peerJsIceConfig,createPeerJS,verifyPeerIdSignal,peerId};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.MogwaiRendezvous=api;
})(globalThis);
