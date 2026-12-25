/* Cue-inspired, typed MSIE dialogue over an approved WebRTC data channel.
 * Original visual cue concept: Jack McKernan's MIT Peer-to-Peer Cue System.
 */
(function(root){
  "use strict";
  const CONTEXT="mogwai.webrtc.dialogue.v1", CUES=Object.freeze(["Standby","Go","Fade","Off"]), MAX=8192, LIMIT=2000, SKEW=300000;
  const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys.slice().sort().join(",");
  function decode(raw){if(typeof raw!=="string"||raw.length>MAX)return null;try{const m=JSON.parse(raw);return exact(m,["v","type","message"])&&m.v===1&&m.type==="signed-dialogue"&&m.message?.v===0?m.message:null;}catch{return null;}}
  function encode(message){const raw=JSON.stringify({v:1,type:"signed-dialogue",message});if(raw.length>MAX)throw Error("Dialogue message too large");return raw;}
  function valid(kind,body){return kind==="chat"?typeof body==="string"&&!!body.trim()&&body.length<=500&&!/[\uD800-\uDFFF]/u.test(body):kind==="cue"?CUES.includes(body):kind==="identity"&&exact(body,["format","type","identity","payload","proof"])&&body.format==="chisel-signed-v1"&&body.type==="mogwai-webrtc-identity-link-v1"&&JSON.stringify(body).length<=1600;}
  const RECORDER_CONTEXT="mogwai.webrtc.recorder.v1", RECORDER_CONTROLS=Object.freeze(["start","pause","resume","stop","dock","expand"]), RECORDER_STATES=Object.freeze(["idle","arming","armed","recording","paused","finalizing","ready","error"]);
  function validRecorder(kind,body){return kind==="recorder-control"?RECORDER_CONTROLS.includes(body):kind==="recorder-state"&&exact(body,["state","enabled","seq"])&&RECORDER_STATES.includes(body.state)&&typeof body.enabled==="boolean"&&Number.isSafeInteger(body.seq)&&body.seq>0;}
  async function create({MSIE,keyPair,role,localFingerprint,remoteFingerprint,send,onVerified=()=>{},onMessage=()=>{},now=Date.now,mode="dialogue"}){
    if(!["dialogue","recorder"].includes(mode))throw Error("Unknown dialogue mode");
    const context=mode==="recorder"?RECORDER_CONTEXT:CONTEXT, validate=mode==="recorder"?validRecorder:valid;
    const session=await MSIE.createSession({keyPair,role,localFingerprint,remoteFingerprint,trustedFingerprint:null});
    const own=await MSIE.publicHex(keyPair);let other=null,binding=null,started=false,closed=false,queue=Promise.resolve();const seen=new Set(),sent=new Set();
    const guard=()=>{if(closed)throw Error("Signed dialogue is closed");};
    function transmit(message){guard();send(encode(message));}
    function fail(error){closed=true;throw error;}
    async function receive(raw){
      guard();const m=decode(raw);if(!m)throw Error("Invalid signed dialogue packet");
      if(!binding){
        if(m.type==="IDENTITY"){const challenge=await session.receiveIdentity(m);other=m.publicKey;transmit(challenge);}
        else if(m.type==="CHALLENGE")transmit(await session.receiveChallenge(m));
        else if(m.type==="PROOF"){
          await session.receiveProof(m);if(!session.verified||!other)throw Error("Device signature not verified");
          binding=await session.dialogueBinding();onVerified(await MSIE.fingerprint(other));
        }else throw Error("Device proof required");
        return;
      }
      if(m.type!=="ATTEST"||m.publicKey!==other||seen.has(m.id)||seen.size>=LIMIT||!await MSIE.verifyAttestation(m,own,context))throw Error("Invalid or replayed dialogue signature");
      const p=JSON.parse(m.payload);
      if(!exact(p,["binding","issuedAt","kind","body"])||p.binding!==binding||!Number.isSafeInteger(p.issuedAt)||Math.abs(now()-p.issuedAt)>SKEW||!validate(p.kind,p.body))throw Error("Invalid or stale dialogue payload");
      seen.add(m.id);await onMessage(p,m);
    }
    return {
      start(){guard();if(started)throw Error("Dialogue already started");started=true;transmit(session.identity());},
      receive(raw){const job=queue.then(()=>receive(raw));queue=job.catch(()=>{});return job;},
      async send(kind,body){guard();if(!binding||!validate(kind,body)||sent.size>=LIMIT)throw Error("Verified peer dialogue required or message limit reached");const payload={binding,issuedAt:now(),kind,body};if(!Number.isSafeInteger(payload.issuedAt))throw Error("Invalid message time");const m=await MSIE.attest(keyPair,other,context,JSON.stringify(payload));guard();if(sent.has(m.id))return fail(Error("Duplicate outgoing message ID"));sent.add(m.id);transmit(m);return {payload,message:m};},
      close(){closed=true;binding=null;seen.clear();sent.clear();},get verified(){return !closed&&!!binding;}
    };
  }
  const api={CONTEXT,CUES,RECORDER_CONTEXT,RECORDER_CONTROLS,RECORDER_STATES,validRecorder,decode,encode,valid,create};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.MogwaiDialogue=api;
})(globalThis);
