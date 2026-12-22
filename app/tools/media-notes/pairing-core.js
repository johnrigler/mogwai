(function(root){
  "use strict";
  const VIDEO=/^[A-Za-z0-9_-]{11}$/, ID=/^[a-f0-9]{32}$/, MAX=2147483647;
  const marks=Object.freeze(["+","?","!"]);
  const isId=v=>typeof v==="string"&&ID.test(v), isVideo=v=>typeof v==="string"&&VIDEO.test(v);
  const time=v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX;
  function exact(o,keys){return o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===keys.slice().sort().join(",");}
  function decode(raw){
    if(typeof raw!=="string"||!raw.length||raw.length>4096)return null;
    try{
      const m=JSON.parse(raw);if(m?.v!==1||typeof m.type!=="string")return null;
      const has=keys=>exact(m,["v","type",...keys]);
      if(["hello","hello-ack"].includes(m.type)&&has([]))return m;
      if(m.type==="state"&&has(["videoId","seconds","playerState"])&&
        (m.videoId===null&&m.seconds===null&&m.playerState===null||isVideo(m.videoId)&&time(m.seconds)&&[-1,0,1,2,3,5].includes(m.playerState)))return m;
      if(m.type==="chat"&&has(["text"])&&typeof m.text==="string"&&m.text.trim()&&m.text.length<=500)return m;
      if(m.type==="react"&&has(["id","videoId","reaction"])&&isId(m.id)&&isVideo(m.videoId)&&marks.includes(m.reaction))return m;
      if(m.type==="range"&&has(["id","videoId"])&&isId(m.id)&&isVideo(m.videoId))return m;
      if(m.type==="clear-range"&&has([]))return m;
      if(m.type==="ack"&&has(["id","videoId","seconds","start","reaction","saved"])&&isId(m.id)&&isVideo(m.videoId)&&time(m.seconds)&&
        (m.start===null||time(m.start)&&m.start<=m.seconds)&&marks.includes(m.reaction)&&typeof m.saved==="boolean")return m;
      if(m.type==="range-ack"&&has(["id","videoId","seconds"])&&isId(m.id)&&isVideo(m.videoId)&&time(m.seconds))return m;
      if(m.type==="reject"&&has(["id","reason"])&&isId(m.id)&&typeof m.reason==="string"&&m.reason.length<=200)return m;
    }catch{}
    return null;
  }
  function encode(type,fields={}){const raw=JSON.stringify({v:1,type,...fields});if(!decode(raw))throw Error("Invalid pairing message.");return raw;}
  function stamp(s){if(!time(s))return "--:--";return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");}
  // One connection's range and request receipts. The host alone reads the
  // playback clock, and no phone-supplied coordinates are trusted.
  function host(media){
    let range=null;const receipts=new Map();
    const reject=(id,reason)=>({type:"reject",id,reason:String(reason).slice(0,200)});
    function reply(message){
      if(message.type==="clear-range"){range=null;return null;}
      if(!["react","range"].includes(message.type))return null;
      const old=receipts.get(message.id);
      if(old)return old.key===JSON.stringify(message)?old.response:reject(message.id,"Conflicting request ID.");
      let response;
      try{
        if(receipts.size>=2000)throw Error("Pairing receipt limit reached; reconnect.");
        const state=media.snapshot();
        if(!state.videoId||state.videoId!==message.videoId||!time(state.seconds))throw Error("No matching playback position.");
        if(message.type==="range"){
          range={videoId:state.videoId,seconds:state.seconds};
          response={type:"range-ack",id:message.id,videoId:state.videoId,seconds:state.seconds};
        }else{
          const start=range&&range.videoId===state.videoId?range.seconds:null;
          if(start!==null&&start>state.seconds)throw Error("Playback is before the marked start. Clear the range.");
          const r=media.capture(message.reaction,message.videoId,start);
          response={type:"ack",id:message.id,videoId:r.videoId,seconds:r.seconds,start:r.start,reaction:message.reaction,saved:r.saved};
          range=null;
        }
      }catch(e){response=reject(message.id,e.message||"Not saved.");}
      if(receipts.size<2000)receipts.set(message.id,{key:JSON.stringify(message),response});
      return response;
    }
    return {reply};
  }
  const api={marks,encode,decode,stamp,host};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.MogwaiPairingCore=api;
})(typeof window!=="undefined"?window:globalThis);
