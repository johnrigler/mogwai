(function(root){
  "use strict";
  const ID=/^[a-f0-9]{32}$/;
  function id(value){if(typeof value!=="string"||!ID.test(value))throw Error("Invalid Mogwai session ID.");return value;}
  function random(crypto=root.crypto){const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");}
  function invite(base,session){const u=new URL(base);u.search="";u.hash="connect="+id(session);return u.href;}
  function fromInput(value,base){
    const s=String(value||"").trim();if(ID.test(s))return s;
    const u=new URL(s,base), expected=new URL(base);
    // Never navigate to an untrusted URL or allow cross-origin invitations.
    if(u.origin!==expected.origin||u.pathname.replace(/index\.html$/,"")!==expected.pathname.replace(/index\.html$/,"")||u.username||u.password)throw Error("Use a Mogwai Watch pairing link from this site.");
    return id(new URLSearchParams(u.hash.slice(1)).get("connect"));
  }
  function fromLocation(href){const params=new URLSearchParams(new URL(href).hash.slice(1));return params.has("connect")?id(params.get("connect")):"";}

  // Small reusable transport. The app owns message schemas and persistence.
  // A session ID is not a proof of identity. Incoming connections require
  // a local button press before any application message can be delivered.
  function createTransport(options,cueTest){
    const label=cueTest?"mogwai-cue-test-v1":"mogwai-watch-v1";
    let peer=null, connection=null, approved=false, connected=false, generation=0, timer=null;
    const setTimer=options.setTimer||setTimeout,clearTimer=options.clearTimer||clearTimeout;
    // The caller may need time to switch devices and approve the invitation.
    const channelWait=options.channelWaitMs||25000,offerWait=options.offerWaitMs||60000;
    const outgoingWait=options.outgoingWaitMs||channelWait;
    function cancelTimer(){if(timer!==null){clearTimer(timer);timer=null;}}
    function deadline(ms,fn){cancelTimer();timer=setTimer(()=>{timer=null;fn();},ms);}
    const notify=(type,...args)=>options[type]?.(...args);
    const trace=(event,detail)=>{try{options.onTrace?.(event,detail);}catch{}};
    function stop(){
      generation++;cancelTimer();const old=peer,c=connection;
      peer=connection=null;approved=connected=false;
      try{c?.close();}catch{}try{old?.destroy();}catch{}
    }
    function send(message){
      if(!connection?.open||!approved||!connected)throw Error("Device is not paired.");
      connection.send(message);
    }
    function start(target=""){
      if(target)id(target);
      stop();const ticket=generation,own=options.sessionId?id(options.sessionId):random(options.crypto);
      const p=peer=options.peerFactory(own);
      function current(){return ticket===generation&&peer===p;}
      function attach(c,inbound){
        if(!current()||connection||target&&inbound){trace("transport-rejected");c.close();return;}
        try{id(c.peer);if(c.peer===own||!(c.label===label||cueTest&&inbound&&typeof c.label==="string"&&/^dc_[a-z0-9_-]{1,64}$/i.test(c.label)))throw Error("Incompatible peer");}
        catch{trace("transport-rejected");c.close();return;}
        trace(inbound?"transport-incoming":"transport-outgoing");connection=c;approved=!inbound;connected=false;
        const live=()=>current()&&connection===c;
        function ready(){
          if(!live()||!approved||!c.open||connected)return;
          cancelTimer();connected=true;notify("onOpen",c.peer,inbound,c.peerConnection);
        }
        c.on("open",()=>{if(live()){trace("channel-open");ready();}});
        c.on("data",raw=>{if(live()&&approved&&connected)notify("onMessage",raw);});
        function closed(reason){
          if(!live())return;
          cancelTimer();connection=null;approved=connected=false;notify("onClose",reason);
        }
        c.on("close",()=>{if(live())trace("transport-close");closed("Device disconnected.");});
        function fail(reason){if(!live())return;closed(reason);try{c.close();}catch{}}
        c.on("error",e=>{if(live())trace("transport-error",e?.type);fail("WebRTC connection failed. Try again with both devices on the same Wi-Fi.");});
        // Signaling and an incoming offer are not an open data channel.
        // Only report sanitized ICE state; never log IPs or candidate data.
        const transport=c.peerConnection;
        function ice(){
          if(!live())return;
          const state=transport?.iceConnectionState;trace("ice-state",state);
          if(!approved||connected)return;
          if(state==="failed")fail("Direct WebRTC route failed. Try both devices on the same Wi-Fi.");
          else if(["checking","connected","completed","disconnected"].includes(state))
            notify("onStatus","Accepted; network "+state+". Waiting for data channel…");
        }
        transport?.addEventListener?.("iceconnectionstatechange",ice);ice();
        if(transport){
          const routeFailure="WebRTC network negotiation failed before the data channel opened. Try both devices on the same Wi-Fi and pair again.";
          // Some browsers report a failed aggregate connection while ICE is
          // still "disconnected". Do not wait for an ICE failure that may never arrive.
          const connectionState=()=>{
            if(!live())return;
            const state=transport.connectionState;trace("connection-state",state);
            if(state==="failed")fail(connected?"WebRTC network connection was lost. Pair again.":routeFailure);
          };
          const gatheringState=()=>{if(live())trace("gathering-state",transport.iceGatheringState);};
          // Report only categories and standard numeric ICE errors, never
          // candidate strings, IP addresses, ports, URLs, SDP or credentials.
          const seenCandidates=new Set(),seenErrors=new Set();
          const candidateKinds=new Set(["host","srflx","prflx","relay"]);
          transport.addEventListener?.("icecandidate",e=>{
            if(!live())return;
            const kind=e.candidate===null?"complete":e.candidate?.type;
            if(!(kind==="complete"||candidateKinds.has(kind))||seenCandidates.has(kind))return;
            seenCandidates.add(kind);trace("ice-candidate-type",kind);
          });
          transport.addEventListener?.("icecandidateerror",e=>{
            if(!live())return;
            const code=e.errorCode;
            if(!Number.isInteger(code)||!(code>=300&&code<=699||code===701)||seenErrors.has(code)||seenErrors.size>=8)return;
            seenErrors.add(code);trace("ice-candidate-error",String(code));
          });
          transport.addEventListener?.("connectionstatechange",connectionState);transport.addEventListener?.("icegatheringstatechange",gatheringState);
          connectionState();gatheringState();
          if(!live())return;
        }
        if(c.open)trace("channel-open");
        function awaitChannel(){
          notify("onStatus",inbound?"Accepted. Establishing direct data channel…":"Connecting data channel…");
          deadline(inbound?channelWait:outgoingWait,()=>{trace("channel-timeout");fail("Data channel did not open. Try both devices on the same Wi-Fi and pair again.");});
          ready();
        }
        if(inbound){
          deadline(offerWait,()=>{trace("offer-timeout");fail("Invitation expired before acceptance. Pair again.");});
          notify("onRequest",c.peer,yes=>{
            if(!live()||approved)return;
            if(!yes){trace("offer-declined");closed("Pairing rejected.");c.close();return;}
            trace("offer-accepted");approved=true;awaitChannel();
          });
        }else awaitChannel();
      }
      p.on("open",actual=>{
        if(!current())return;
        cancelTimer();trace("signal-open");
        if(actual!==own){stop();notify("onClose","Unexpected session ID.");return;}
        notify("onReady",own);
        if(target){
          if(target===own){stop();notify("onClose","Cannot connect to this device.");return;}
          try{attach(p.connect(target,{label,reliable:true}),false);}
          catch{trace("transport-error");notify("onClose","Could not start WebRTC connection.");}
        }
      });
      p.on("connection",c=>attach(c,true));
      p.on("disconnected",()=>{if(current()){trace("signal-disconnected");notify("onStatus","Signaling disconnected. An existing WebRTC channel may still work.");}});
      p.on("close",()=>{if(current()){trace("signal-close");stop();notify("onClose","Pairing session closed.");}});
      p.on("error",error=>{if(current()){trace("signal-error",error?.type);stop();notify("onClose","PeerJS signaling or connection failed. Try pairing again.");}});
      deadline(20000,()=>{if(current()){trace("signal-timeout");stop();notify("onClose","Signaling did not open. Check the network and try again.");}});
      return own;
    }
    return {start,stop,send,get connected(){return connected;}};
  }
  const create=options=>createTransport(options,false);
  // The separate Cue lab cannot open a signed Mogwai application channel.
  const createCueTest=options=>createTransport(options,true);
  const api={id,random,invite,fromInput,fromLocation,create,createCueTest};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.MogwaiPeer=api;
})(typeof window!=="undefined"?window:globalThis);
