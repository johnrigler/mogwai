(function(root){
  "use strict";
  const SCHEMA="mogwai-inbox-v1";
  const TOKEN_KEY="mogwai.mail-header-token.v1:";
  const MAX_BYTES=256*1024, MAX_HEADERS=40, MAX_FIELD=500, MAX_UINT=4294967295;
  const DEFAULT_PROFILE=Object.freeze({id:"rigler",label:"rigler.org",account:"john@rigler.org",base:"https://rigler.org/fileproxy"});
  const DEFAULT_PROFILES=Object.freeze([DEFAULT_PROFILE]);
  const TOKEN=/^[A-Za-z0-9_-]{32,128}$/;
  const UINT=/^[a-z0-9][a-z0-9._-]{0,63}$/i;
  const string=(value,max)=>typeof value==="string" && Array.from(value).length<=max;
  const uint=(value,min=1)=>Number.isSafeInteger(value) && value>=min && value<=MAX_UINT;
  const exact=(value,keys)=>value!==null && typeof value==="object" && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k));

  // Profiles are trusted app configuration, not mailbox/header data, query
  // parameters, user-entered endpoint overrides or the general share target.
  function profile(value){
    if(!exact(value,["id","label","account","base"]) || typeof value.id!=="string" || !UINT.test(value.id) ||
       !string(value.label,80) || !value.label.trim() || !string(value.account,254) ||
       !/^[^\s@<>]+@[^\s@<>]+$/.test(value.account) || typeof value.base!=="string"){
      throw Error("Invalid trusted mail profile.");
    }
    const u=new URL(value.base);
    if(u.protocol!=="https:" || u.username || u.password || u.search || u.hash ||
       !u.hostname.includes(".") || /^(?:\d+\.){3}\d+$/.test(u.hostname) ||
       /(?:^|\.)localhost\.?$/i.test(u.hostname) || u.port){
      throw Error("Mail profiles require a trusted public HTTPS service.");
    }
    const base=u.href.replace(/\/+$/,"");
    return Object.freeze({id:value.id,label:value.label,account:value.account,base});
  }
  function trustedProfiles(values){
    if(!Array.isArray(values) || !values.length || values.length>20) throw Error("No trusted mail profiles.");
    const profiles=values.map(profile);
    if(new Set(profiles.map(p=>p.id)).size!==profiles.length) throw Error("Duplicate mail profile.");
    return Object.freeze(profiles);
  }
  function key(p){
    return TOKEN_KEY+encodeURIComponent(p.base)+"|"+encodeURIComponent(p.account);
  }
  function remembered(storage,p){
    try{const token=storage.getItem(key(p));return TOKEN.test(token || "") ? token : "";}
    catch{return "";}
  }
  function remember(storage,p,token){
    if(!TOKEN.test(token)) throw Error("Invalid dedicated mail token.");
    storage.setItem(key(p),token);
    if(storage.getItem(key(p))!==token) throw Error("Mail token could not be saved.");
  }
  function forget(storage,p){
    storage.removeItem(key(p));
    if(storage.getItem(key(p))!==null) throw Error("Mail token could not be removed.");
  }
  function headers(value,p){
    if(!exact(value,["ok","schema","account","total","validity","messages"]) || value.ok!==true ||
       value.schema!==SCHEMA || value.account!==p.account || !uint(value.total,0) || !uint(value.validity) ||
       !Array.isArray(value.messages) || value.messages.length>MAX_HEADERS || value.messages.length>value.total){
      throw Error("Unexpected mail-header response.");
    }
    const ids=new Set();
    const messages=value.messages.map(row=>{
      if(!exact(row,["uid","seen","from","subject","date"]) || !uint(row.uid) || ids.has(row.uid) ||
         typeof row.seen!=="boolean" || !["from","subject","date"].every(k=>string(row[k],MAX_FIELD))){
        throw Error("Unexpected mail header.");
      }
      ids.add(row.uid);
      return {uid:row.uid,seen:row.seen,from:row.from,subject:row.subject,date:row.date};
    });
    return {total:value.total,validity:value.validity,messages};
  }
  async function boundedJSON(response){
    const type=response.headers?.get("Content-Type") || "";
    if(!/^application\/json(?:\s*;|\s*$)/i.test(type)) throw Error("Unexpected mail-header response.");
    const length=response.headers.get("Content-Length");
    if(length!==null && (!/^\d+$/.test(length) || Number(length)>MAX_BYTES)) throw Error("Mail-header response exceeds limit.");
    if(!response.body || typeof response.body.getReader!=="function") throw Error("Bounded mail response unavailable in this browser.");
    const reader=response.body.getReader(), decoder=new TextDecoder("utf-8",{fatal:true});
    let size=0, text="";
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        if(size>MAX_BYTES) throw Error("Mail-header response exceeds limit.");
        text+=decoder.decode(value,{stream:true});
      }
      text+=decoder.decode();
      return JSON.parse(text);
    }catch{
      void reader.cancel().catch(()=>{});
      throw Error("Invalid or oversized mail-header response.");
    }finally{reader.releaseLock();}
  }
  function createClient(values=DEFAULT_PROFILES,fetcher=root.fetch.bind(root)){
    const profiles=trustedProfiles(values);
    function get(id){
      const p=profiles.find(row=>row.id===id);
      if(!p)throw Error("Unknown trusted mail profile.");
      return p;
    }
    async function refresh(id,token,signal){
      const p=get(id);
      if(typeof token!=="string" || !TOKEN.test(token))throw Error("Enter the dedicated mail-header token.");
      let response;
      try{
        response=await fetcher(p.base+"/v1/mogwai-remote/mail/headers",{
          method:"POST",headers:{"Content-Type":"application/json","X-FileProxy-Token":token},
          body:"{}",credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal
        });
      }catch{
        throw Error("Remote inbox not reachable. No localhost fallback was attempted.");
      }
      if(response.status===401 || response.status===403)throw Error("Mail-header token rejected.");
      if(response.status===404 || response.status===405)throw Error("Remote mail bridge is not deployed.");
      if(!response.ok || response.status!==200)throw Error("Remote inbox unavailable.");
      return headers(await boundedJSON(response),p);
    }
    return Object.freeze({profiles,get,refresh});
  }
  function render(document,list,result){
    const rows=result.messages.map(row=>{
      const item=document.createElement("li");
      item.className="mail-header";
      const subject=document.createElement("strong");
      subject.textContent=row.subject || "(no subject)";
      const sender=document.createElement("p");
      sender.textContent="From: "+(row.from || "(unknown sender)");
      const date=document.createElement("p");
      date.className="hint";
      date.textContent=(row.seen?"Read":"Unread")+(row.date?" · "+row.date:"");
      item.append(subject,sender,date);
      return item;
    });
    // Email strings are inert text. No links, images, HTML or action buttons
    // are generated from the returned headers.
    list.replaceChildren(...rows);
    list.hidden=!rows.length;
  }
  function mount(document,{storage,client=createClient(),onPageHide=fn=>root.addEventListener("pagehide",fn)}={}){
    if(storage===undefined){try{storage=root.localStorage;}catch{storage=null;}}
    const $=id=>document.getElementById(id);
    const mode=$("mail-mode"), picker=$("mail-profile"), token=$("mail-token"), rememberBox=$("mail-remember");
    const list=$("mail-headers"), status=$("mail-status"), button=$("mail-refresh");
    let serial=0,current=null,sessionToken="";
    picker.replaceChildren(...client.profiles.map(p=>{
      const option=document.createElement("option");
      option.value=p.id;option.textContent=p.label+" · "+p.account;return option;
    }));
    picker.value=client.profiles[0].id;
    function clear(message="Select Refresh inbox to load mail headers. Nothing is fetched automatically."){
      ++serial;current?.abort();current=null;
      list.replaceChildren();list.hidden=true;status.textContent=message;
      button.disabled=false;
    }
    function active(){return client.get(picker.value);}
    function credentialState(){
      const p=active(), saved=remembered(storage,p);
      $("mail-account").textContent=p.account+" · "+p.base;
      $("mail-credential-status").textContent=saved?"Dedicated mail token remembered for this mailbox on this device.":
        sessionToken?"Dedicated mail token active on this page only.":"Enter the dedicated mail-header token.";
    }
    function change(){
      clear();sessionToken="";token.value="";
      const selected=mode.value;
      $("mail-remote").hidden=selected!=="remote";
      $("mail-local").hidden=selected!=="local";
      $("mail-native").hidden=selected!=="native";
      rememberBox.checked=!!remembered(storage,active());
      credentialState();
    }
    mode.addEventListener("change",change);
    picker.addEventListener("change",change);
    token.addEventListener("input",()=>{clear();sessionToken="";credentialState();});
    rememberBox.addEventListener("change",()=>{
      if(!rememberBox.checked){
        try{forget(storage,active());credentialState();}
        catch{ $("mail-credential-status").textContent="Could not forget saved mail token. Clear site data if needed."; }
      }
    });
    $("mail-forget").addEventListener("click",()=>{
      clear();sessionToken="";token.value="";rememberBox.checked=false;
      try{forget(storage,active());credentialState();status.textContent="Mail token forgotten and headers cleared.";}
      catch{status.textContent="Could not remove saved mail token. Clear site data if needed.";}
    });
    $("mail-refresh-form").addEventListener("submit",async event=>{
      event.preventDefault();
      if(mode.value!=="remote" || current)return;
      const p=active(), supplied=token.value || sessionToken || (rememberBox.checked?remembered(storage,p):"");
      if(!TOKEN.test(supplied)){status.textContent="Enter the dedicated mail-header token.";return;}
      clear("Refreshing inbox headers…");
      const id=serial, controller=new AbortController();
      current=controller;button.disabled=true;
      const limit=setTimeout(()=>controller.abort(),35000);
      limit?.unref?.();
      try{
        const result=await client.refresh(p.id,supplied,controller.signal);
        if(serial!==id || mode.value!=="remote" || picker.value!==p.id || controller.signal.aborted)return;
        sessionToken=supplied;token.value="";
        render(document,list,result);
        status.textContent=result.messages.length ? "Showing "+result.messages.length+" recent headers ("+result.total+" in inbox). Read only.":"Inbox returned no recent headers.";
        credentialState();
        if(rememberBox.checked){
          try{remember(storage,p,supplied);credentialState();}
          catch{$("mail-credential-status").textContent="Could not remember token. It is active on this page only.";}
        }
      }catch(error){
        if(serial===id){
          sessionToken="";token.value="";
          // Only messages constructed by our own client reach this UI. The
          // raw server response and credentials are never logged or shown.
          status.textContent=controller.signal.aborted?"Remote inbox timed out. Try Refresh again.":error.message;
          credentialState();
        }
      }finally{
        clearTimeout(limit);
        if(serial===id){if(controller.signal.aborted)status.textContent="Remote inbox timed out. Try Refresh again.";current=null;button.disabled=false;}
      }
    });
    onPageHide(()=>{clear();sessionToken="";token.value="";});
    change();
  }
  const api=Object.freeze({DEFAULT_PROFILE,DEFAULT_PROFILES,createClient,headers,remembered,remember,forget,render,mount});
  if(typeof module!=="undefined" && module.exports)module.exports=api;
  else mount(root.document);
})(typeof window!=="undefined"?window:globalThis);
