(function(root){
  "use strict";
  const doc=root.document, $=id=>doc.getElementById(id);
  const tile=$("lantern-launch"), frame=$("lantern-screen"), pad=$("lantern-pad");
  if(!tile||!frame||!pad)return;
  const origin=new URL(tile.href).origin, type="lantern-control-v1";
  const title=$("lantern-title"), status=$("lantern-status"), input=$("lantern-input"), connect=$("lantern-connect");
  let room=false, game=null, pair=null, send=null, live=false, remote=false;
  let lastDelivery=null, localTurn=0, outstanding=null, waiting=null, lastShown=null, retryAt=0;
  const transmit=m=>pair?.lantern && send?.(m,pair.pairEpoch);
  const host=()=>room&&!remote&&game;
  function show(){
    const state=pair?.lantern, controller=state?.role==="controller";
    connect.textContent=live?"Disconnect":"Connect";
    frame.hidden=remote;
    pad.hidden=!remote;
    pad.disabled=!controller||state.status==="pending"||!!waiting;
    const name=remote?state?.game:game?.game;
    title.textContent=name?"Zork "+name.slice(-1):"Lantern";
    if(!room)return;
    if(!remote){
      if(!frame.src){
        const url=new URL(tile.href);
        if(url.origin!==origin)return;
        url.searchParams.set("mogwaiControl","1");
        url.searchParams.set("v","20261227-phone-control1");
        frame.src=url.href;
      }
      status.textContent=state?.role==="host"?"Phone connected.":state?.role==="controller"?"The other device is hosting.":state?"Choose a game to use the phone.":pair?"Game control unavailable on this connection.":live?"Waiting for the other device.":"Connect both devices for phone control.";
      return;
    }
    status.textContent=!pair?"Disconnected. Reconnect both devices.":!state?"Game control unavailable on this connection.":!controller?"Choose a game on the Chromebook.":waiting||state.status==="pending"?"Waiting for the Chromebook…":
      state.status==="failed"?"Not completed. Check the Chromebook.":state.status==="expired"?"No confirmation. Check the Chromebook before retrying.":state.status==="ok"?"Confirmed on the Chromebook.":"Phone connected.";
  }
  function stop(){
    if(host()&&pair?.lantern?.key===game.key)transmit({op:"stop",key:game.key});
  }
  function section(name){
    if(room&&name!=="lantern-room"){stop();waiting=null;remote=false;}
    room=name==="lantern-room";
    if(room)remote=pair?.lantern?.role==="controller"&&!game;
    sync();
  }
  function sync(){
    const state=pair?.lantern;
    if(host()&&state?.role==="none"&&Date.now()>=retryAt){
      if(transmit({op:"start",game:game.game,key:game.key}))retryAt=Date.now()+1500;
    }
    if(host()&&state?.role==="host"&&state.key===game.key&&state.input&&!(lastDelivery?.epoch===pair.pairEpoch&&lastDelivery.key===game.key&&lastDelivery.sequence>=state.sequence)){
      lastDelivery={epoch:pair.pairEpoch,key:game.key,sequence:state.sequence,turn:++localTurn};
      outstanding=lastDelivery;
      frame.contentWindow.postMessage({type,op:"input",key:game.key,sequence:localTurn,...state.input},origin);
    }
    show();
  }
  function observe(next,transport,wanted){
    const prev=pair?.lantern;
    if(pair?.pairEpoch!==next?.pairEpoch||prev?.key!==next?.lantern?.key){
      if(next?.pairEpoch&&outstanding?.epoch!==next.pairEpoch)outstanding=null;
      waiting=null;retryAt=0;
    }
    pair=next;send=transport;live=wanted;
    const state=pair?.lantern;
    if(waiting&&state?.sequence>=waiting.sequence){
      if(waiting.command&&input.value.trim()===waiting.command)input.value="";
      waiting=null;
    }
    if(state?.role==="controller"&&state.key!==lastShown&&!game){
      lastShown=state.key;
      if(["home","watch","communication","lantern-room"].includes($("mogwai-main").dataset.section)){
        remote=true;
        if(!room)root.MogwaiSections?.navigate("#lantern-room");
      }
    }else if(state?.role==="none")lastShown=null;
    sync();
  }
  function press(action,command=""){
    const state=pair?.lantern;
    if(!room||!remote||pad.disabled||state?.role!=="controller")return;
    if(action==="move"&&!/^[ -~]{1,200}$/.test(command)){status.textContent="Enter a plain text game command.";return;}
    const sequence=state.sequence+1;
    if(!transmit({op:"press",key:state.key,sequence,action,command})){
      status.textContent="Not sent. Check the connection.";return;
    }
    const press={sequence,command};
    waiting=press;show();
    setTimeout(()=>{
      if(waiting!==press)return;
      waiting=null;show();status.textContent="No confirmation. Check the Chromebook before retrying.";
    },12000);
  }
  root.addEventListener("message",event=>{
    if(event.source!==frame.contentWindow||event.origin!==origin||event.data?.type!==type)return;
    const m=event.data;
    if(m.op==="game"){
      stop();
      game=/^zork[123]$/.test(m.game)&&/^[a-f0-9]{32}$/.test(m.key)?{game:m.game,key:m.key}:null;
      retryAt=0;sync();
    }else if(m.op==="ack"&&outstanding&&m.key===outstanding.key&&m.sequence===outstanding.turn&&outstanding.epoch===pair?.pairEpoch){
      transmit({op:"ack",key:m.key,sequence:outstanding.sequence,ok:m.ok===true});
      outstanding=null;
    }
  });
  tile.addEventListener("click",event=>{
    if(event.button!==0||event.ctrlKey||event.shiftKey||event.altKey||event.metaKey)return;
    event.preventDefault();root.MogwaiSections.navigate("#lantern-room");
  });
  connect.onclick=()=>$(live?"headless-stop":"headless-heartbeat").click();
  pad.addEventListener("click",event=>{
    const button=event.target.closest("button");
    if(button?.dataset.move)press("move",button.dataset.move);
    else if(button?.dataset.action)press(button.dataset.action);
  });
  $("lantern-command").onsubmit=event=>{event.preventDefault();press("move",input.value.trim());};
  root.MogwaiLantern=Object.freeze({observe,section});
})(globalThis);
