(function(root){
"use strict";
const URL="https://rigler.org/fileproxy/v1/mogwai-remote/cue/probe",CONTEXT="mogwai.cue.probe.v1";
const PING="Cue diagnostic ping",ACK="Cue probe acknowledged";
function valid(r){
  const keys=["signaling","channelOpen","textSent","ackReceived"];
  return r?.schema==="mogwai.cue.probe.result.v1"&&r.transport==="ssh"&&keys.every(k=>typeof r[k]==="boolean")&&
    ["signaling","offer","data-channel","acknowledgment"].includes(r.phase)&&
    (!r.ackReceived||r.textSent)&&(!r.textSent||r.channelOpen)&&(!r.channelOpen||r.signaling);
}
async function signed(MSIE,key,server,id,now=Math.floor(Date.now()/1000)){
  if(!/^[a-f0-9]{32}$/.test(id))throw Error("Invalid receiver ID.");
  return MSIE.attest(key,server,CONTEXT,JSON.stringify({issuedAt:now,sessionId:id}));
}
async function request({MSIE,signaling,fetcher,controller,id}){
  const signal=controller.signal,key=await MSIE.loadOrCreateKey();
  const server=await signaling.serverIdentity(MSIE,fetcher,signal);
  const proof=await signed(MSIE,key,server,id);
  const response=await fetcher(URL,{method:"POST",headers:{"Content-Type":"application/json"},
    credentials:"omit",cache:"no-store",redirect:"error",signal,body:JSON.stringify(proof)});
  if(!response.ok)throw Error(response.status===403?"This device is not enrolled for rigler.org.":response.status===429?"Rigler.org is already testing. Try again shortly.":"Rigler.org SSH test unavailable.");
  const text=await response.text();
  if(text.length>2048)throw Error("Invalid server result.");
  const data=JSON.parse(text);if(!valid(data))throw Error("Invalid server result.");return data;
}
function bind({document,window,MSIE,signaling,fetcher,peer,Peer}){
  const $=id=>document.getElementById("cue-"+id);
  let attempt=0,link=null,controller=null,requested=false,received=false,ack=false;
  function status(s){$("status").textContent=s;}
  function log(s){$("log").textContent+=s+"\n";}
  function stop(message="Stopped. Any server attempt expires automatically."){
    attempt++;requested=false;
    controller?.abort();controller=null;
    link?.stop();link=null;
    $("start").disabled=false;$("stop").disabled=true;status(message);
  }
  function start(){
    stop("Opening receiver signaling…");
    const ticket=attempt;received=ack=false;$("log").textContent="";$("id").textContent="—";
    $("start").disabled=true;$("stop").disabled=false;
    if(!Peer){stop("PeerJS could not load. Check your network.");return;}
    link=peer.createCueTest({sessionId:peer.random(),peerFactory:id=>new Peer(id,{debug:0}),channelWaitMs:45000,
      onReady:async id=>{
        if(ticket!==attempt)return;
        $("id").textContent=id;log("Receiver registered with PeerJS.");
        const ctrl=new AbortController();controller=ctrl;
        const timeout=setTimeout(()=>ctrl.abort(),65000);
        try{
          requested=true;status("Starting the sender on rigler.org through SSH…");
          const result=await request({MSIE,signaling,fetcher,controller:ctrl,id});
          if(ticket!==attempt)return;
          log("Server signaling: "+(result.signaling?"OK":"failed"));
          log("Server data channel: "+(result.channelOpen?"open":"not open"));
          log("Text sent: "+(result.textSent?"yes":"no")+"; acknowledged: "+(result.ackReceived?"yes":"no"));
          stop(result.ackReceived&&received&&ack?"PASS · SSH started the sender; WebRTC text confirmed in both directions.":
            result.channelOpen?"PARTIAL · channel opened, but text round-trip was not confirmed.":
            "FAILED · "+result.phase+"; no open WebRTC data channel.");
        }catch(e){if(ticket===attempt)stop(e?.name==="AbortError"?"Timed out waiting for SSH sender result.":e?.message||"Test failed.");}
        finally{clearTimeout(timeout);}
      },
      onRequest:(_,respond)=>{if(ticket!==attempt||!requested){respond(false);return;}log("Incoming test offer.");respond(true);},
      onOpen:()=>{if(ticket===attempt){log("Receiver data channel open.");status("Waiting for fixed test text…");}},
      onMessage:raw=>{if(ticket!==attempt||raw!==PING||received)return;received=true;log("Received fixed test text.");try{link.send(ACK);ack=true;log("Acknowledgment sent.");}catch{log("Acknowledgment failed.");}},
      onStatus:m=>{if(ticket===attempt)status(m);},
      onClose:m=>{if(ticket!==attempt)return;if(requested){log("Peer closed; waiting for server result.");}else stop(m);}
    });
    link.start();
  }
  $("start").onclick=start;$("stop").onclick=()=>stop();window.addEventListener("pagehide",()=>stop());
}
const api={valid,signed,request,bind,PING,ACK};
if(typeof module==="object"&&module.exports)module.exports=api;
else bind({document:root.document,window:root,MSIE:root.MogwaiMSIE,signaling:root.MogwaiSSHSignaling,fetcher:root.fetch.bind(root),peer:root.MogwaiPeer,Peer:root.Peer});
})(globalThis);
