(function (root) {
  "use strict";
  const KEY = "mogwai.media-notes.v1";
  const MAX_LINES = 2000;
  const YOUTUBE = /^[A-Za-z0-9_-]{11}$/;
  const VOCAROO = /^[A-Za-z0-9]{6,32}$/;
  const REACTIONS = ["+", "?", "!"];
  const MAX_TIME = 2147483647;

  function time(v) { return Number.isSafeInteger(v) && v >= 0 && v <= MAX_TIME; }
  function isoWeek(date = new Date()) {
    const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
    const year = day.getUTCFullYear();
    const week = Math.ceil(((day - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
    return year + "-W" + String(week).padStart(2, "0");
  }
  function youtubeId(value) {
    const input = String(value || "").trim();
    if (YOUTUBE.test(input)) return input;
    const u = new URL(input);
    if (u.protocol !== "https:" || u.username || u.password || u.port) throw Error("Use a public HTTPS YouTube link.");
    let id = "";
    if (u.hostname === "youtu.be") id = u.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
    else if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(u.hostname)) {
      if (u.pathname === "/watch") id = u.searchParams.get("v");
      else id = u.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
    }
    if (!YOUTUBE.test(id || "")) throw Error("That is not a supported YouTube video link.");
    return id;
  }
  function row(value) {
    const fields = String(value).split(":");
    const [type,id,start,end,reaction] = fields;
    if (!(type === "Y" && YOUTUBE.test(id || "") || type === "V" && VOCAROO.test(id || ""))) throw Error("Unsupported media line.");
    if (fields.length === 2) return type + ":" + id;
    const validNum = s => /^(?:0|[1-9]\d*)$/.test(s || "") && time(Number(s));
    if (!validNum(start) || fields.length > 5) throw Error("Invalid start time.");
    if (fields.length === 3) return fields.join(":");
    if (end !== "" && (!validNum(end) || Number(end) < Number(start))) throw Error("Invalid ending time.");
    if (fields.length === 4 && end !== "") return fields.join(":");
    if (fields.length !== 5 || !REACTIONS.includes(reaction)) throw Error("Invalid reaction.");
    return fields.join(":");
  }
  function timed(id, seconds, reaction, rangeStart = null) {
    if (!YOUTUBE.test(id) || !time(seconds) || !REACTIONS.includes(reaction)) throw Error("Invalid media reaction.");
    if (rangeStart === null) return row("Y:" + id + ":" + seconds + "::" + reaction);
    if (!time(rangeStart) || rangeStart > seconds) throw Error("Playback is before the marked start.");
    return row("Y:" + id + ":" + rangeStart + ":" + seconds + ":" + reaction);
  }
  function parse(text) {
    if (typeof text !== "string" || text.length > 256000) throw Error("Draft too large.");
    const out = [];
    let inside = false, closed = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      if (!inside && !closed && /^fiona\s*\(\)\s*\{$/.test(line)) { inside = true; continue; }
      if (inside && line === "}") { inside = false; closed = true; continue; }
      if (!inside || !line.startsWith(": ")) throw Error("Only an inert Fiona media function can be imported.");
      out.push(row(line.slice(2)));
      if (out.length > MAX_LINES) throw Error("Too many entries.");
    }
    if (!closed || inside) throw Error("Missing Fiona function.");
    return [...new Set(out)];
  }
  function merge(a, b) {
    const next = [...new Set([...a,...b].map(row))];
    if (next.length > MAX_LINES) throw Error("Weekly draft is full; export it first.");
    return next;
  }
  function format(week, rows) {
    if (!/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(week)) throw Error("Invalid week.");
    return "# Daisy " + week + ": Chisel Fiona media batch.\n# Pending review; unsigned and unpublished.\nfiona() {\n" +
      merge([], rows).map(x => "    : " + x + "\n").join("") + "}\n";
  }
  function appendToFile(text, entries, week) {
    const existing = parse(text);
    const header = text.match(/Daisy (\d{4}-W\d\d)/);
    if (!header || header[1] !== week) throw Error("The selected file is not from " + week + ".");
    const fresh = merge(existing, entries).filter(x => !existing.includes(x));
    if (!fresh.length) return text;
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const match = /^([ \t]*\})[ \t]*\r?$/m.exec(text);
    if (!match) throw Error("Cannot find the Fiona closing brace.");
    return text.slice(0,match.index) + fresh.map(x => "    : " + x + newline).join("") + text.slice(match.index);
  }
  const api = {isoWeek,youtubeId,row,timed,parse,merge,format,appendToFile};
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  if (!root.document) return;
  const $ = id => document.getElementById(id);
  const btns = [...document.querySelectorAll("[data-reaction]")];
  let state = {}, storageOK = true, player = null, ready = false, selected = "", start = null, fileHandle = null, linkedWeek = "", generation = 0;
  let week = isoWeek();
  const noteStatus = message => {
    $("notes-status").textContent = message;
    $("landscape-feedback").textContent = message.split(" · ")[0];
  };
  // CSS responds to viewport orientation; these controls never replace or
  // pause the iframe, and they stay outside YouTube's native player.
  $("cinema-options").addEventListener("click", () => { document.body.dataset.cinemaOptions="true"; });
  $("cinema-return").addEventListener("click", () => { delete document.body.dataset.cinemaOptions; });
  $("cinema-hide").addEventListener("click", () => {
    const hide=document.body.dataset.cinemaControls!=="hidden";
    document.body.dataset.cinemaControls=hide?"hidden":"shown";
    $("cinema-hide").textContent=hide?"Show":"Hide";
    $("cinema-hide").setAttribute("aria-label",hide?"Show reaction controls":"Hide reaction controls");
    $("cinema-hide").setAttribute("aria-expanded",String(!hide));
  });
  const playerStatus = message => { $("player-status").textContent = message; };
  function read() {
    const raw = localStorage.getItem(KEY);
    const obj = raw === null ? {} : JSON.parse(raw);
    if (!obj || Array.isArray(obj) || typeof obj !== "object") throw Error("Invalid saved draft.");
    for (const [key,rows] of Object.entries(obj)) format(key,rows);
    return obj;
  }
  try { state = read(); } catch { storageOK = false; noteStatus("Browser storage is unavailable or contains an invalid draft. Existing data was not overwritten; export this session before closing."); }
  function persist(next) {
    state = next;
    if (storageOK) {
      try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
      catch { storageOK = false; }
    }
    return false;
  }
  function render() {
    const weeks = [...new Set([isoWeek(),week,...Object.keys(state)])].sort().reverse();
    $("week-select").replaceChildren(...weeks.map(v => { const option = document.createElement("option"); option.value = option.textContent = v; return option; }));
    $("week-select").value = week;
    $("fiona-preview").textContent = format(week,state[week] || []);
    $("undo-note").disabled = !(state[week] || []).length;
    $("clear-week").disabled = !(state[week] || []).length;
    $("save-daisy").disabled = !fileHandle || linkedWeek !== week;
  }
  function add(rows, message) {
    if (storageOK) { try { state = read(); } catch { storageOK = false; } }
    const entries = merge(state[week] || [],rows);
    const saved = persist({...state,[week]:entries});
    render();
    noteStatus(message + (saved ? " · saved on this device." : " · session only; download before closing."));
    return saved;
  }
  function clocks(n) { return Math.floor(n / 60) + ":" + String(n % 60).padStart(2,"0"); }
  function enabled(value) {
    ready = value; btns.forEach(b => b.disabled = !value); $("mark-start").disabled = !value;
    document.body.dataset.videoActive=String(value);
  }
  function clearStart() { start = null; $("clear-start").hidden = true; $("mark-start").textContent = "Mark start of passage"; }
  function current() {
    if (!ready || !player || !selected) throw Error("Wait for the player.");
    if (youtubeId(player.getVideoUrl()) !== selected) throw Error("The player changed videos.");
    const seconds = Math.floor(player.getCurrentTime());
    if (!time(seconds)) throw Error("Playback position unavailable.");
    return seconds;
  }
  let playerAPI;
  function loadAPI() {
    if (root.YT?.Player) return Promise.resolve();
    if (!playerAPI) playerAPI = new Promise((resolve,reject) => {
      const timer = setTimeout(() => reject(Error("YouTube player did not load.")),15000);
      root.onYouTubeIframeAPIReady = () => { clearTimeout(timer); resolve(); };
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = () => { clearTimeout(timer); reject(Error("YouTube player could not load.")); };
      document.head.append(script);
    }).catch(e => { playerAPI = null; throw e; });
    return playerAPI;
  }
  async function openVideo(id) {
    const token = ++generation;
    enabled(false); clearStart();
    if (player) { try { player.destroy(); } catch {} player = null; }
    selected = id;
    $("youtube-link").href = "https://www.youtube.com/watch?v=" + id;
    $("youtube-link").hidden = false;
    $("player-shell").replaceChildren();
    const node = document.createElement("div"); $("player-shell").append(node);
    playerStatus("Loading YouTube player…");
    try {
      await loadAPI();
      if (token !== generation) return;
      player = new root.YT.Player(node,{videoId:id,width:"100%",height:"100%",playerVars:{playsinline:1, origin:location.origin},events:{
        onReady: e => { if (token !== generation) return; player = e.target; enabled(true); playerStatus("Tap a reaction while the video plays."); },
        onError: () => { if (token !== generation) return; enabled(false); playerStatus("This video cannot play here. Use Open on YouTube."); }
      }});
    } catch(e) { if (token === generation) playerStatus(e.message + " Use Open on YouTube."); }
  }
  $("video-form").addEventListener("submit", e => {
    e.preventDefault();
    try { const id = youtubeId($("video-url").value); openVideo(id); }
    catch(e) { playerStatus(e.message); }
  });
  // The host player is authoritative for both local and paired reactions.
  // Use exactly the same weekly Fiona storage and rendering path.
  function snapshot() {
    try {
      const seconds = current(), playerState = player.getPlayerState();
      if (![-1,0,1,2,3,5].includes(playerState)) throw Error("Playback state unavailable.");
      return {videoId:selected,seconds,playerState};
    } catch { return {videoId:null,seconds:null,playerState:null}; }
  }
  function capture(reaction, expectedVideo, rangeStart = null) {
    if (!expectedVideo || selected !== expectedVideo) throw Error("The player changed videos.");
    const seconds = current(), line = timed(selected,seconds,reaction,rangeStart);
    const activeWeek = isoWeek(); if (week !== activeWeek) { week = activeWeek; fileHandle = null; linkedWeek = ""; }
    const saved = add([line], "Marked " + (rangeStart === null ? clocks(seconds) : clocks(rangeStart) + "–" + clocks(seconds)));
    return {videoId:selected,seconds,start:rangeStart,saved};
  }
  root.MogwaiMediaNotes = Object.freeze({snapshot,capture,pause(){try{player?.pauseVideo();}catch{}}});
  btns.forEach(b => b.addEventListener("click", () => {
    try { capture(b.dataset.reaction,selected,start); clearStart(); }
    catch(e) { noteStatus(e.message); }
  }));
  $("mark-start").addEventListener("click", () => {
    try { start = current(); $("mark-start").textContent = "Start: " + clocks(start); $("clear-start").hidden = false; playerStatus("Tap a reaction at the end of this passage."); }
    catch(e){ playerStatus(e.message); }
  });
  $("clear-start").addEventListener("click",clearStart);
  $("week-select").addEventListener("change", () => { week = $("week-select").value; fileHandle=null; linkedWeek=""; render(); noteStatus("Viewing " + week + ". New reactions go into the current week."); });
  $("undo-note").addEventListener("click", () => {
    try { if (storageOK) state=read(); const list=state[week]||[]; const saved=persist({...state,[week]:list.slice(0,-1)}); render(); noteStatus(saved?"Last local entry removed.":"Entry removed for this session only."); } catch(e){noteStatus(e.message);}
  });
  $("clear-week").addEventListener("click", () => {
    if (!root.confirm("Clear local drafts for " + week + "? Export first if you need them.")) return;
    try { if(storageOK)state=read(); const next={...state}; delete next[week]; const saved=persist(next); render(); noteStatus(saved?"Local week cleared.":"Cleared from this session only."); } catch(e){noteStatus(e.message);}
  });
  $("copy-fiona").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(format(week,state[week]||[])); noteStatus("Fiona copied."); } catch { noteStatus("Clipboard unavailable; select and copy the displayed draft."); }
  });
  $("download-fiona").addEventListener("click", () => {
    const href=URL.createObjectURL(new Blob([format(week,state[week]||[])],{type:"text/plain"}));
    const a=document.createElement("a"); a.href=href; a.download=week+"-chisel-fiona.bash"; a.click(); setTimeout(()=>URL.revokeObjectURL(href),1000); noteStatus("Draft downloaded. Merge into your Daisy weekly file.");
  });
  async function importFile(file) {
    if (file.size>256000) throw Error("Draft too large.");
    const text=await file.text();
    const header=text.match(/Daisy (\d{4}-W\d\d)/);
    if(!header||header[1]!==week)throw Error("Select a Fiona draft for "+week+".");
    add(parse(text),"Imported weekly draft");
  }
  $("file-picker").addEventListener("change",async e=>{
    try { if(e.target.files[0]) await importFile(e.target.files[0]); } catch(err){noteStatus(err.message);} finally{e.target.value="";}
  });
  if (root.showOpenFilePicker) {
    $("open-daisy").hidden = $("save-daisy").hidden = false;
    $("open-daisy").addEventListener("click",async()=>{
      try {
        const requested=week; const [handle]=await root.showOpenFilePicker({multiple:false,types:[{description:"Fiona draft",accept:{"text/plain":[".bash",".sh",".txt"]}}]});
        if(week!==requested)throw Error("The week changed; select the file again.");
        await importFile(await handle.getFile());
        if(week!==requested)throw Error("The week changed; select the file again.");
        fileHandle=handle; linkedWeek=week; render(); noteStatus("Selected "+handle.name+". Reactions stay local until Save.");
      } catch(e){if(e.name!=="AbortError")noteStatus(e.message);}
    });
    $("save-daisy").addEventListener("click",async()=>{
      const handle=fileHandle, requested=week;
      try {
        if(!handle||linkedWeek!==requested)throw Error("Select this week's Fiona file.");
        if(handle.requestPermission && await handle.requestPermission({mode:"readwrite"})!=="granted")throw Error("File write permission not granted.");
        if(fileHandle!==handle||week!==requested)throw Error("Selection changed; save again.");
        const existing=await handle.getFile(); if(existing.size>256000)throw Error("Draft too large.");
        const text=await existing.text();
        const next=appendToFile(text,state[requested]||[],requested);
        const check=await handle.getFile();
        if(check.size!==existing.size||check.lastModified!==existing.lastModified||await check.text()!==text)throw Error("File changed; save again.");
        if(next!==text){const writer=await handle.createWritable({keepExistingData:false}); await writer.write(next); await writer.close();}
        if(await (await handle.getFile()).text()!==next)throw Error("Could not verify the saved file.");
        noteStatus("Saved "+handle.name+"; no Git commit or blockchain transaction.");
      }catch(e){noteStatus(e.message);}
    });
  }
  render();
  const initial=new URLSearchParams(location.search).get("v");
  if(initial){try{const id=youtubeId(initial); $("video-url").value="https://youtu.be/"+id; openVideo(id);}catch(e){playerStatus(e.message);}}
})(typeof window !== "undefined" ? window : globalThis);
