(function(root){
  "use strict";
  const BASE="https://rigler.org/fileproxy";
  const HOSTNAME=BASE+"/v1/mogwai-remote/hostname";
  function credential(entered, storage, inbox, allowSigned=false){
    const token=entered || inbox.rememberedToken(storage,BASE);
    if(!token && allowSigned && root.MogwaiShareAuth)return "";
    if(typeof token!=="string" || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw Error("Enter the dedicated Mogwai share token.");
    return token;
  }
  async function hostname(token, fetcher=root.fetch){
    if(typeof token!=="string" || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw Error("Enter the dedicated Mogwai share token.");
    const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),15000);
    try {
      const response=await fetcher(HOSTNAME,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:"{}",credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",signal:controller.signal});
      if(response.status===404 || response.status===405) throw Error("Remote hostname bridge is not deployed yet.");
      if(response.status===403) throw Error("Rigler.org rejected the dedicated Mogwai share token.");
      if(!response.ok) throw Error("Remote hostname service unavailable (HTTP "+response.status+").");
      const data=await response.json();
      if(data?.ok!==true || data.operation!=="hostname" || !["https","ssh"].includes(data.transport) || typeof data.hostname!=="string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,253}$/.test(data.hostname)) throw Error("Unexpected remote hostname response.");
      return {hostname:data.hostname,transport:data.transport};
    } catch(e){
      if(e.name==="AbortError" || e instanceof TypeError) throw Error("Remote bridge unavailable. Check Internet access and rigler.org. No localhost fallback was attempted.");
      throw e;
    } finally {clearTimeout(timer);}
  }
  async function queue(item, token, inbox=root.MogwaiInbox, daisy=root.MogwaiRecastStorage){
    if(!item) throw Error("Select a saved share first.");
    if(item.fields?.preview_truncated===true)throw Error("Only a truncated preview was retained; obtain the complete original first.");
    if(!(token==="" && root.MogwaiShareAuth) && (typeof token!=="string" || !/^[A-Za-z0-9_-]{32,128}$/.test(token))) throw Error("Enter the dedicated Mogwai share token.");
    const result=await inbox.writeFileProxy(item,BASE,token,daisy,true);
    if(result.state!=="queued") throw Error("Private queue was not confirmed.");
    return result;
  }
  if(typeof module!=="undefined" && module.exports) module.exports={BASE,HOSTNAME,credential,hostname,queue};
  if(!root.document) return;
  const $=id=>document.getElementById(id), inbox=root.MogwaiInbox;
  let rows=[], busy=false, sessionToken="", cancelWatch=null;
  const notices=new Map();
  function stopWatch(){cancelWatch?.();cancelWatch=null;}
  function remoteMessage(value){
    return {
      queued:"Queued for private Daisy. Not yet confirmed on GitHub.",
      retrying:"Daisy is retrying publication. Not yet confirmed on GitHub.",
      blocked:"Daisy publication is blocked. Not confirmed on GitHub. Original remains in Mogwai.",
      published:"Saved in Daisy · GitHub commit confirmed."
    }[value?.status] || "Saved in Mogwai. Remote save not yet confirmed.";
  }
  function credentials(){
    const saved=inbox.rememberedToken(localStorage,BASE);
    $("credential-status").textContent=saved?"Dedicated token remembered for this rigler.org queue.":sessionToken?"Token active for this page only.":root.MogwaiShareAuth?"Daisy uses the enrolled device signature; no token needed.":"Enter the dedicated share token; never paste an SSH private key or a general operator token.";
    $("forget").disabled=!inbox.hasRememberedToken(localStorage);
  }
  function select(){
    const item=rows.find(row=>row.id===$("receipt").value),value=inbox.remoteStatus(localStorage,item);
    $("receipt-preview").textContent=item?inbox.content(item):"";
    $("queue").disabled=busy || !item || value?.status==="published";
    $("queue-result").textContent=item?(notices.get(item.id)||remoteMessage(value)):"No local shares saved yet.";
    $("confirmed-link").hidden=value?.status!=="published";
    if(!$("confirmed-link").hidden)$("confirmed-link").href=value.url;
    else $("confirmed-link").removeAttribute("href");
    $("check-status").hidden=!value || value.status==="published";
    $("check-status").disabled=busy;
    return item;
  }
  function refresh(){
    const prior=$("receipt").value;
    try{
      rows=inbox.read(localStorage);
      $("receipt").replaceChildren();
      for(const row of [...rows].reverse()){
        const option=document.createElement("option");
        option.value=row.id;
        const description=root.MogwaiShare?.describe(row.fields);
        option.textContent=row.receivedAt+" · "+(description?.content || description?.label || "Saved item").slice(0,110);
        $("receipt").append(option);
      }
      if(rows.some(row=>row.id===prior)) $("receipt").value=prior;
      $("queue-result").textContent=rows.length?"Choose a saved share to submit.":"No local shares saved yet.";
    } catch(e){
      rows=[];$("receipt").replaceChildren();
      $("queue-result").textContent="Could not read saved shares. Original browser data has not been overwritten.";
    }
    select();
  }
  function setBusy(value){
    busy=value;$("mode").disabled=value;$("hostname").disabled=value;
    $("reload").disabled=value;$("receipt").disabled=value;select();
  }
  $("mode").addEventListener("change",()=>{
    const remote=$("mode").value==="remote";
    $("remote-panel").hidden=!remote;$("local-panel").hidden=remote;
    stopWatch();sessionToken="";$("token").value="";$("hostname-result").textContent="";credentials();
  });
  $("receipt").addEventListener("change",()=>{stopWatch();select();});
  $("reload").addEventListener("click",refresh);
  $("forget").addEventListener("click",()=>{
    stopWatch();try{inbox.forgetToken(localStorage);sessionToken="";$("token").value="";$("remember").checked=false;credentials();}
    catch{$("credential-status").textContent="Could not clear saved token; clear site data if needed.";}
  });
  $("hostname").addEventListener("click",async()=>{
    if(busy || $("mode").value!=="remote") return;
    setBusy(true);$("hostname-result").textContent="Connecting securely to rigler.org…";
    try{
      const token=credential($("token").value || sessionToken,localStorage,inbox);
      const result=await hostname(token);sessionToken=token;credentials();
      $("hostname-result").textContent="Remote hostname: "+result.hostname+(result.transport==="ssh"?" (server-side SSH verified)":" (fixed HTTPS diagnostic; SSH is not configured or unavailable)");
    } catch(e){$("hostname-result").textContent=e.message;}
    finally{$("token").value="";setBusy(false);}
  });
  function startWatch(item,token){
    stopWatch();
    cancelWatch=inbox.watchRemoteStatus({storage:localStorage,item,url:BASE,token,
      isCurrent:()=>$("mode").value==="remote" && $("receipt").value===item.id,
      onUpdate:(value,error)=>{
        if(value)notices.delete(item.id);
        else notices.set(item.id,remoteMessage(inbox.remoteStatus(localStorage,item))+" Status could not be refreshed.");
        select();
      }});
  }
  $("check-status").addEventListener("click",async()=>{
    if(busy || $("mode").value!=="remote")return;
    const item=select();if(!item)return;
    setBusy(true);notices.set(item.id,"Checking Daisy publication…");select();
    try{
      const token=credential($("token").value || sessionToken,localStorage,inbox,true);
      await inbox.checkRemoteStatus(localStorage,item,BASE,token);
      sessionToken=token;credentials();notices.delete(item.id);
    }catch(e){notices.set(item.id,remoteMessage(inbox.remoteStatus(localStorage,item))+" "+e.message);}
    finally{$("token").value="";setBusy(false);}
  });
  $("queue").addEventListener("click",async()=>{
    if(busy || $("mode").value!=="remote") return;
    const item=select();if(!item || inbox.remoteStatus(localStorage,item)?.status==="published")return;
    stopWatch();setBusy(true);notices.set(item.id,"Submitting to the authenticated private queue…");select();
    try{
      const entered=$("token").value,token=credential(entered || sessionToken,localStorage,inbox,true);
      const result=await queue(item,token);sessionToken=token;credentials();
      try {
        const value=inbox.rememberRemoteStatus(localStorage,item,result.receiptProof,{status:"queued"});
        notices.delete(item.id);
        if(value.status!=="published")startWatch(item,token);
      } catch {notices.set(item.id,remoteMessage({status:"queued"})+" Browser could not retain proof; explicitly retry the same saved receipt if needed.");}
      if(token && $("remember").checked){
        try{inbox.rememberToken(localStorage,BASE,token);credentials();}
        catch{$("credential-status").textContent="Queued, but browser could not remember the token.";}
      }
    } catch(e){notices.set(item.id,e.message+" The original share stays in Mogwai.");}
    finally{$("token").value="";setBusy(false);}
  });
  $("remember").checked=!!inbox.rememberedToken(localStorage,BASE);
  credentials();refresh();
})(typeof window==="object"?window:globalThis);
