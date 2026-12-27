(function(root){
  "use strict";
  const store="mogwai.watch.modules.v1", schema="mogwai.watch.module.v1";
  const ensure=(ok,msg="Invalid Watch module.")=>{if(!ok)throw Error(msg);};
  function link(value){
    const url=new URL(value);
    ensure(url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&url.href.length<=2048&&
      /^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/.test(url.hostname)&&!url.hostname.endsWith(".local")&&
      !url.href.includes("\\"),"Use a public HTTPS link without credentials.");
    return url;
  }
  function validate(m){
    ensure(m?.schema===schema&&typeof m.name==="string"&&m.name.trim()&&m.name.length<=64&&
      typeof m.host==="string"&&link("https://"+m.host).hostname===m.host&&
      typeof m.prefix==="string"&&/^\/[a-zA-Z0-9_./-]*$/.test(m.prefix)&&
      ["video","page","embed"].includes(m.kind));
    if(m.kind==="embed"){
      ensure(typeof m.player==="string"&&m.player.split("{id}").length===2&&m.player.includes("/{id}"));
      const url=link(m.player.replace("{id}","sample"));
      ensure(url.origin!==root.location?.origin&&url.hostname!=="johnrigler.github.io");
      for(const op of ["play","pause"])ensure(m[op]&&typeof m[op]==="object"&&!Array.isArray(m[op]));
      ensure(typeof m.field==="string"&&/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(m.field)&&
        ["playing","paused","ready"].every(k=>typeof m.events?.[k]==="string"));
    }
    return m;
  }
  function resolve(value,modules=[]){
    const url=link(value);
    for(const m of modules){
      if(m.host!==url.hostname||!url.pathname.startsWith(m.prefix))continue;
      if(m.kind!=="embed")return {kind:m.kind,url:url.href};
      const id=url.pathname.slice(m.prefix.length);
      if(!/^[a-zA-Z0-9_-]{1,120}$/.test(id))continue;
      return {kind:m.kind,url:link(m.player.replace("{id}",id)).href,module:m};
    }
    const file=/\.(mp4|m4v|webm|ogv|ogg|mov|m3u8|mpd|ts)$/i.test(url.pathname);
    return {kind:file?"video":"page",url:url.href};
  }
  if(typeof module==="object"&&module.exports){module.exports={validate,resolve,link};return;}
  const doc=root.document, $=id=>doc.getElementById(id), file=$("watch-module-file");
  if(!file)return;
  const list=$("watch-module-list"), status=$("watch-module-status");
  let modules=[];
  function render(){
    list.replaceChildren();
    for(const m of modules){
      const button=doc.createElement("button");
      button.type="button";button.textContent="Remove "+m.name+" · "+m.host+m.prefix;
      button.onclick=()=>save(modules.filter(x=>x!==m));
      list.append(button);
    }
  }
  function save(next){
    try{
      ensure(next.length<=24,"Remove a module before adding another.");
      root.localStorage.setItem(store,JSON.stringify(next));modules=next;
      render();status.textContent="Saved on this device.";
    }catch(err){status.textContent=err.message;}
  }
  try{modules=JSON.parse(root.localStorage.getItem(store)||"[]").map(validate);render();}
  catch{status.textContent="Saved modules could not be loaded.";}
  file.onchange=async()=>{
    const selected=file.files[0];file.value="";
    if(!selected)return;
    try{
      ensure(selected.size<=16384,"Module exceeds 16 KB.");
      const m=validate(JSON.parse(await selected.text()));
      save([m,...modules.filter(x=>x.host!==m.host||x.prefix!==m.prefix)]);
    }catch(err){status.textContent=err.message;}
  };
  root.MogwaiWatchModules=Object.freeze({link,resolve:value=>resolve(value,modules)});
})(globalThis);
