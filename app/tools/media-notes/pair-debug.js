(function(root){
  "use strict";
  const relativePrefix="data/mogwai-debug/webrtc/",externalPrefix="data-root:mogwai-debug/webrtc/";
  const events=new Set("start signal-loading signal-ready signal-open signal-disconnected signal-error signal-close signal-timeout transport-incoming transport-outgoing transport-rejected transport-error transport-close offer-accepted offer-declined offer-timeout channel-timeout channel-open ice-state connection-state gathering-state ice-candidate-type ice-candidate-error app-open app-send app-receive app-invalid app-handshake-timeout app-send-failed app-ready disconnect stop".split(" "));
  const details=new Set("new checking connected completed disconnected failed closed gathering complete connecting stable unknown browser-unavailable browser-incompatible disconnected invalid-id invalid-key network peer-unavailable ssl-unavailable server-error socket-error socket-closed unavailable-id webrtc hello hello-ack state chat cue react range clear-range ack range-ack reject host join".split(" "));
  async function traceId(session,crypto=root.crypto){
    if(!/^[a-f0-9]{32}$/.test(session))throw Error("Invalid diagnostic session");
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("mogwai-webrtc-debug-v1:"+session));
    return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  }
  function sanitize(event,detail){
    if(!events.has(event))return null;
    const iceDetail=event==="ice-candidate-type"&&["host","srflx","prflx","relay","complete"].includes(detail)||event==="ice-candidate-error"&&typeof detail==="string"&&/^(?:[3-6][0-9]{2}|701)$/.test(detail);
    return {event,...(details.has(detail)||iceDetail?{detail}:{})};
  }
  function create(options){
    const crypto=options.crypto||root.crypto,fetcher=options.fetcher||root.fetch.bind(root);
    const run=Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,"0")).join("");
    const started=Date.now(),role=options.role==="join"?"join":"host",records=[];
    let path="",directory="",trace="",dirty=false,enabled=!!options.enabled,timer=null,inflight=false,closed=false,seq=0,tries=0;
    const expires=started+30*60*1000;
    const say=s=>options.status?.(s,trace);
    const target=options.base?new URL("save",options.base):null;
    const ready=traceId(options.session,crypto).then(id=>{trace=id;if(enabled)say("Diagnostics ready");}).catch(()=>say("Could not generate diagnostic trace"));
    function doc(){return {schema:"mogwai-webrtc-debug-v1",trace,run,role,startedAt:new Date(started).toISOString(),events:records.slice()};}
    function schedule(delay=750){if(!enabled||!target||timer||inflight||!dirty||tries>=3)return;timer=setTimeout(()=>{timer=null;flush();},delay);}
    async function flush(){
      clearTimeout(timer);timer=null;if(!enabled||!target||inflight||!dirty||Date.now()>expires||tries>=3)return;
      inflight=true;await ready;
      if(!enabled||!trace){inflight=false;return;}
      dirty=false;
      let failure="network/CORS";
      try{
        const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
        const common={credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",signal:controller.signal,...(options.fetchOptions||{})};
        try{
          if(!directory){
            const health=await fetcher(new URL("ping",options.base).href,common);
            if(!health.ok){failure="ping HTTP "+health.status;throw Error("FileProxy ping failed");}
            const config=await health.json();
            if(config?.ok!==true){failure="unexpected ping response";throw Error("Invalid FileProxy ping");}
            const tidy=value=>typeof value==="string"?value.replace(/\/+$/,""):"";
            const root=tidy(config.root),data=tidy(config.data_root);
            directory=root&&data&&data!==root+"/data"?externalPrefix:relativePrefix;
            path=directory+trace+"/"+role+"-"+run+".json";
          }
          if(!enabled)return;
          const response=await fetcher(target.href,{...common,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({path,text:JSON.stringify(doc(),null,2)+"\n"}),keepalive:true});
          if(!response.ok){failure="save HTTP "+response.status;throw Error("FileProxy save failed");}
          if(!(await response.json()).ok){failure="save rejected";throw Error("FileProxy rejected diagnostic");}
          tries=0;if(enabled)say("Saved to FileProxy · "+records.length+" events");
        }finally{clearTimeout(timeout);}
      }catch(error){if(error?.name==="AbortError")failure="timeout";dirty=true;tries++;if(enabled)say("FileProxy "+failure+(tries>=3?" · download local trace":" · retrying"));}
      finally{inflight=false;schedule(tries?3000:750);}
    }
    function record(event,detail){
      if(!enabled||closed)return;
      if(Date.now()>expires){disable();say("Diagnostics expired after 30 minutes");return;}
      const row=sanitize(event,detail);if(!row)return;
      if(records.length>=160)records.shift();
      records.push({seq:++seq,at:new Date().toISOString(),...row});dirty=true;
      if(!target)say("No FileProxy target · local trace only");else schedule();
    }
    function disable(){enabled=false;clearTimeout(timer);timer=null;dirty=false;say("FileProxy diagnostics off");}
    function finish(){if(closed)return;record("stop");closed=true;flush();}
    return {record,finish,disable,flush,doc,ready,get trace(){return trace;}};
  }
  const api={traceId,sanitize,create};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.MogwaiPairDebug=api;
})(typeof window!=="undefined"?window:globalThis);
