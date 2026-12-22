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
  function create(options){
    let peer=null, connection=null, approved=false, connected=false, generation=0;
    const notify=(type,...args)=>options[type]?.(...args);
    function stop(){
      generation++;const old=peer,c=connection;
      peer=connection=null;approved=connected=false;
      try{c?.close();}catch{}try{old?.destroy();}catch{}
    }
    function send(message){
      if(!connection?.open||!approved||!connected)throw Error("Device is not paired.");
      connection.send(message);
    }
    function start(target=""){
      if(target)id(target);
      stop();const ticket=generation,own=random(options.crypto);
      const p=peer=options.peerFactory(own);
      function current(){return ticket===generation&&peer===p;}
      function attach(c,inbound){
        if(!current()||connection||target&&inbound){c.close();return;}
        try{id(c.peer);if(c.peer===own||c.label!=="mogwai-watch-v1")throw Error("Incompatible peer");}
        catch{c.close();return;}
        connection=c;approved=!inbound;connected=false;
        const live=()=>current()&&connection===c;
        function ready(){
          if(!live()||!approved||!c.open||connected)return;
          connected=true;notify("onOpen",c.peer,inbound);
        }
        c.on("open",ready);
        c.on("data",raw=>{if(live()&&approved&&connected)notify("onMessage",raw);});
        function closed(reason){
          if(!live())return;
          connection=null;approved=connected=false;notify("onClose",reason);
        }
        c.on("close",()=>closed("Device disconnected."));
        c.on("error",()=>{closed("WebRTC connection failed.");try{c.close();}catch{}});
        if(inbound){
          notify("onRequest",c.peer,yes=>{
            if(!live()||approved)return;
            if(!yes){closed("Pairing rejected.");c.close();return;}
            approved=true;ready();
          });
        }else ready();
      }
      p.on("open",actual=>{
        if(!current())return;
        if(actual!==own){stop();notify("onClose","Unexpected session ID.");return;}
        notify("onReady",own);
        if(target){
          if(target===own){stop();notify("onClose","Cannot connect to this device.");return;}
          try{attach(p.connect(target,{label:"mogwai-watch-v1",reliable:true}),false);}
          catch{notify("onClose","Could not start WebRTC connection.");}
        }
      });
      p.on("connection",c=>attach(c,true));
      p.on("disconnected",()=>{if(current())notify("onStatus","Signaling disconnected. An existing WebRTC channel may still work.");});
      p.on("close",()=>{if(current()){stop();notify("onClose","Pairing session closed.");}});
      p.on("error",()=>{if(current()){stop();notify("onClose","PeerJS signaling or connection failed. Try pairing again.");}});
      return own;
    }
    return {start,stop,send,get connected(){return connected;}};
  }
  const api={id,random,invite,fromInput,fromLocation,create};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.MogwaiPeer=api;
})(typeof window!=="undefined"?window:globalThis);
