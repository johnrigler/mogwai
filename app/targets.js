(function (root) {
  "use strict";
  const KEY = "mogwai.targets.v1";
  const DEFAULT = {name:"Rigler.org", fileproxy:"https://rigler.org/fileproxy/", lantern:"https://rigler.org/lantern/"};
  const loopback = host => host === "localhost" || host === "[::1]" || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host);
  function endpoint(value) {
    if (!String(value || "").trim()) return "";
    const url = new URL(String(value).trim());
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw Error("Use an HTTP(S) service base without credentials, query or fragment.");
    if (url.protocol === "http:" && !loopback(url.hostname)) throw Error("HTTP is only supported for loopback targets; use HTTPS for remote servers.");
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    return url.href;
  }
  function profile(value) {
    const name = String(value?.name || "").trim();
    if (!name || name.length > 80) throw Error("Enter a profile name (1–80 characters).");
    const fileproxy = endpoint(value.fileproxy), lantern = endpoint(value.lantern);
    if (!fileproxy && !lantern) throw Error("Enter at least one service endpoint.");
    return {name, fileproxy, lantern};
  }
  function config(value) {
    if (!Array.isArray(value?.profiles) || !value.profiles.length || value.profiles.length > 30) throw Error("Use 1–30 server profiles.");
    const profiles = value.profiles.map(profile);
    if (new Set(profiles.map(p => p.name)).size !== profiles.length) throw Error("Profile names must be unique.");
    if (!Number.isInteger(value.active) || value.active < 0 || value.active >= profiles.length) throw Error("Invalid active profile.");
    return {profiles, active:value.active};
  }
  function defaults() { return {profiles:[{...DEFAULT}],active:0}; }
  function fetchOptions(url) { return url.protocol === "http:" && loopback(url.hostname) ? {targetAddressSpace:"loopback"} : {}; }
  const knownGames = [{id:"zork1",title:"Zork I",mark:"I"},{id:"zork2",title:"Zork II",mark:"II"},{id:"zork3",title:"Zork III",mark:"III"}];
  function gamePreviews(games) {
    if (!games || typeof games !== "object") return knownGames.map(g=>({...g,present:null}));
    return Object.entries(games).filter(([id])=>/^[a-z0-9_-]{1,40}$/i.test(id)).slice(0,24).map(([id,game])=>{
      const known=knownGames.find(g=>g.id===id);
      return {...(known || {id,title:id,mark:id.slice(0,3).toUpperCase()}),present:game?.present===true};
    });
  }
  let currentGames=gamePreviews();
  function renderLanternPreview(container) {
    if(!container || !root.document)return;
    container.replaceChildren();
    for(const game of currentGames) {
      const item=root.document.createElement("span");
      item.className="lantern-game-thumb";
      item.dataset.game=game.id;
      if(game.present===false) item.classList.add("unavailable");
      const mark=root.document.createElement("b");
      mark.setAttribute("aria-hidden","true");mark.textContent=game.mark;
      const title=root.document.createElement("small");
      title.textContent=game.title;
      item.append(mark,title);
      if(game.present===false){item.title="Not installed on this server";item.setAttribute("aria-label",game.title+" · unavailable");}
      container.append(item);
    }
  }
  function updateLanternPreviews(games) {
    currentGames=games;
    root.document.querySelectorAll(".lantern-game-previews").forEach(renderLanternPreview);
  }
  function lanternURL(base) {
    const url = new URL("https://johnrigler.github.io/lantern/lantern.html");
    url.searchParams.set("server", endpoint(base));
    return url.href;
  }
  async function health(base, service, fetcher = root.fetch.bind(root)) {
    if (!base) return {ok:false,message:"Not configured"};
    const url = new URL(service === "lantern" ? "health" : "ping", endpoint(base));
    const started = Date.now();
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetcher(url.href,{signal:controller.signal,cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",...fetchOptions(url)});
      if (!response.ok) throw Error("HTTP " + response.status);
      const body = await response.json();
      if (body?.ok !== true || (service === "lantern" && body.service !== "lantern")) throw Error("Unexpected health response");
      if (service === "lantern") {
        const previews=gamePreviews(body.games||{}), games=previews.filter(g=>g.present===true).length;
        return {ok:true,games:previews,message:body.dfrotz && games ? "Available · " + games + " game(s)" : "Server online · game runtime/files not confirmed"};
      }
      return {ok:true,ms:Math.max(0, Date.now() - started),message:"Available"};
    } catch(error) {
      return {ok:false,message:"Not verified · " + (error.name === "AbortError" ? "timeout" : error.message)};
    } finally { clearTimeout(timeout); }
  }
  let state = defaults(), storageOK = true, serial = 0;
  try { const saved = root.localStorage.getItem(KEY); if(saved) state = config(JSON.parse(saved)); } catch { storageOK=false; }
  const active = () => state.profiles[state.active];
  function metadataURL() {
    if (!active().fileproxy) throw Error("No FileProxy configured for this target");
    return new URL("youtube-metadata", active().fileproxy).href;
  }
  // One foreground probe shared by the menu and Home. Only a short-lived
  // result, never a credential or response body, crosses page navigation.
  const interval = 30000, pingKey = "mogwai.ping.v1";
  let last, pending, timer, listener;
  function publish(result) {
    const output = root.document.getElementById("fileproxy-state");
    if (output) output.textContent = "FileProxy · " + result.message;
    listener?.(result);
  }
  function resumePing(force = false) {
    clearTimeout(timer);
    const base = active().fileproxy;
    if (root.document.hidden) return;
    if (!base || root.navigator.onLine === false) {
      pending = null;
      publish({base, message:base ? "Offline" : "Not configured"});
      return;
    }
    if (pending?.base === base) return;
    if (!force && last?.base === base) {
      const age = Date.now() - last.at;
      if (age >= 0 && age < interval) {
        publish(last);
        timer = setTimeout(resumePing, interval - age);
        return;
      }
    }
    const request = pending = {base};
    publish({base, message:"Checking…"});
    health(base, "fileproxy").then(result => {
      if (pending !== request || active().fileproxy !== base) return;
      pending = null;
      last = {...result, base, at:Date.now()};
      try {
        root.sessionStorage.setItem(pingKey, JSON.stringify({base, at:last.at, ms:last.ms}));
      } catch {}
      if (!root.document.hidden) {
        publish(last);
        timer = setTimeout(resumePing, interval);
      }
    });
  }
  function watchPing(callback) {
    listener = callback;
    try {
      const cached = JSON.parse(root.sessionStorage.getItem(pingKey));
      if (cached?.base === active().fileproxy && Number.isSafeInteger(cached.at) && (!last || last.at < cached.at)) {
        const ok = Number.isSafeInteger(cached.ms) && cached.ms >= 0 && cached.ms <= 8000;
        last = {base:cached.base, at:cached.at, ok, ms:ok ? cached.ms : undefined,
          message:ok ? "Available" : "Not verified"};
      }
    } catch {}
    root.document.addEventListener("visibilitychange", () => {
      if (root.document.hidden) { clearTimeout(timer); pending = null; }
      else resumePing();
    });
    root.addEventListener("pagehide", () => { clearTimeout(timer); pending = null; });
    root.addEventListener("pageshow", event => {
      if (event.persisted) {
        try {
          const saved = root.localStorage.getItem(KEY);
          const restored = saved ? config(JSON.parse(saved)) : defaults();
          if (JSON.stringify(restored) !== JSON.stringify(state)) {
            state = restored;
            if (root.document.getElementById("target-select")) { render(); check(); }
          }
        } catch {}
      }
      resumePing();
    });
    root.addEventListener("offline", () => { last = null; resumePing(); });
    root.addEventListener("online", () => resumePing(true));
    resumePing();
  }
  root.MogwaiTargets = {watchPing, ping:() => resumePing(true), endpoint, profile, config, defaults, fetchOptions, lanternURL, health, active, metadataURL, gamePreviews, renderLanternPreview};
  if (!root.document) return;
  const $ = id => root.document.getElementById(id);
  if (!$("target-select")) return;
  function note(text) { $("target-status").textContent = text; }
  function render() {
    const select = $("target-select"); select.replaceChildren();
    state.profiles.forEach((p,i) => { const option = root.document.createElement("option"); option.value=String(i); option.textContent=p.name; select.appendChild(option); });
    select.value=String(state.active);
    const p=active();
    $("target-name").value=p.name; $("target-fileproxy").value=p.fileproxy; $("target-lantern").value=p.lantern;
    $("active-target-name").textContent=p.name;
    $("target-remove").disabled=state.profiles.length===1;
  }
  async function check() {
    const token=++serial, p=active();
    updateLanternPreviews(gamePreviews());
    $("lantern-launch").hidden=true; $("lantern-launch").removeAttribute("href");
    $("lantern-state").textContent=p.lantern?"Checking…":"Not configured";
    resumePing(true);
    await health(p.lantern,"lantern").then(result=>{
      if(token!==serial)return;
      $("lantern-state").textContent=result.message;
      if(result.ok)updateLanternPreviews(result.games);
      if(result.ok){$("lantern-launch").href=lanternURL(p.lantern);$("lantern-launch").hidden=false;}
    });
  }
  function apply(next) {
    state=config(next);
    try { root.localStorage.setItem(KEY,JSON.stringify(state)); storageOK=true; } catch {storageOK=false;}
    render(); note(storageOK?"Saved on this device.":"Browser storage unavailable; changes last for this window.");
    check(); root.dispatchEvent(new Event("mogwai-target-change"));
  }
  function input() {return profile({name:$("target-name").value,fileproxy:$("target-fileproxy").value,lantern:$("target-lantern").value});}
  function attempt(fn) {try{fn();}catch(error){note(error.message);}}
  $("target-select").addEventListener("change",()=>attempt(()=>apply({...state,active:Number($("target-select").value)})));
  $("target-save").addEventListener("click",()=>attempt(()=>apply({...state,profiles:state.profiles.map((p,i)=>i===state.active?input():p)})));
  $("target-add").addEventListener("click",()=>attempt(()=>apply({profiles:[...state.profiles,input()],active:state.profiles.length})));
  $("target-remove").addEventListener("click",()=>attempt(()=>apply({profiles:state.profiles.filter((_,i)=>i!==state.active),active:0})));
  $("target-export").addEventListener("click",()=>{$("target-json").value=JSON.stringify(state,null,2);});
  $("target-import").addEventListener("click",()=>attempt(()=>apply(JSON.parse($("target-json").value))));
  $("target-reset").addEventListener("click",()=>attempt(()=>apply(defaults())));
  $("check-targets").addEventListener("click",check);
  render(); if(!storageOK)note("Saved target configuration unavailable; using the default.");
  check();
})(typeof window!=="undefined"?window:globalThis);
