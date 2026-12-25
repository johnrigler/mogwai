/* Local camera-only recording. No media leaves this device. */
(function(root){
"use strict";
function create({capture,makeRecorder,preview,releasePreview,save,onState=()=>{},onError=()=>{}}){
 let state="idle",stream=null,recorder=null,parts=[],generation=0,enabled=false;
 const emit=s=>{state=s;onState(s);};
 function release(){const old=stream;stream=null;old?.getTracks().forEach(t=>t.stop());releasePreview();}
 function fail(error){generation++;enabled=false;release();recorder=null;emit("error");onError(error);}
 async function arm({audio=false}={}){
  if(!["idle","ready","error"].includes(state))return false;
  const ticket=++generation;emit("arming");
  try{const next=await capture({video:{facingMode:"user"},audio:!!audio});if(ticket!==generation){next.getTracks().forEach(t=>t.stop());return false;}
   if(!next.getVideoTracks().length){next.getTracks().forEach(t=>t.stop());throw Error("Camera unavailable");}
   stream=next;preview(stream);for(const track of stream.getTracks())track.addEventListener("ended",()=>{if(ticket===generation)stop();},{once:true});emit("armed");return true;
  }catch(e){if(ticket===generation)fail(e);return false;}
 }
 function start(){if(state!=="armed"||!stream)return false;try{
  const r=makeRecorder(stream);recorder=r;parts=[];r.ondataavailable=e=>{if(e.data?.size)parts.push(e.data);};
  r.onstop=()=>{if(recorder!==r)return;try{const blob=new Blob(parts,{type:r.mimeType||"video/webm"});if(!blob.size)throw Error("No recording data");save(blob);recorder=null;enabled=false;emit("ready");}catch(e){fail(e);}};
  r.onerror=()=>{if(recorder===r)fail(Error("Recording failed"));};r.start(1000);emit("recording");return true;
 }catch(e){fail(e);return false;}}
 function stop(){if(state==="arming"||state==="armed"){generation++;enabled=false;release();emit("idle");return true;}
  if(!["recording","paused"].includes(state))return false;generation++;enabled=false;emit("finalizing");try{recorder.stop();release();return true;}catch(e){fail(e);return false;}}
 function command(action,{remote=false}={}){if(remote&&!enabled)return false;
  if(action==="start")return start();if(action==="stop")return stop();
  if(action==="pause"&&state==="recording"){try{recorder.pause();emit("paused");return true;}catch(e){fail(e);}}
  if(action==="resume"&&state==="paused"){try{recorder.resume();emit("recording");return true;}catch(e){fail(e);}}
  return false;
 }
 return {arm,command,stop,setEnabled(value){enabled=!!value&&["armed","recording","paused"].includes(state);return enabled;},disconnect(){const was=enabled;enabled=false;if(was)stop();},get state(){return state;},get enabled(){return enabled;}};
}
const api={create};if(typeof module==="object"&&module.exports)module.exports=api;else root.MogwaiCameraSession=api;
})(globalThis);
