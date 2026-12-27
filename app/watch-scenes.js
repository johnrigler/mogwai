(function(root){
  "use strict";
  const bytes = text => new TextEncoder().encode(text).length;
  const sceneKey = ({id,seconds}) => {
    if(typeof id !== "string" || !/^[a-zA-Z0-9_-]{11}$/.test(id) ||
       !Number.isSafeInteger(seconds) || seconds < 0 || seconds > 2147483647)
      throw Error("No valid playback position.");
    return id + "." + seconds;
  };
  function reaction(value){
    const text = value.trim();
    if(!text || /[\x00-\x1f\x7f\u2028\u2029]/.test(text) || bytes(text) > 160 ||
       /[\ud800-\udfff]/u.test(text))
      throw Error("Use one line, up to 160 UTF-8 bytes.");
    return text;
  }
  function sceneURL(base, scene, reply){
    const url = new URL("./", base);
    const fields = new URLSearchParams({scene:sceneKey(scene)});
    if(reply !== undefined) fields.set("reply", reaction(reply));
    url.hash = fields.toString();
    return url.href;
  }
  function parse(hash){
    if(!hash.startsWith("#scene=") || hash.length > 1500) return null;
    const params = new URLSearchParams(hash.slice(1));
    const match = /^([\w-]{11})\.(0|[1-9]\d{0,9})$/.exec(params.get("scene") || "");
    if(!match || params.size !== (params.has("reply") ? 2 : 1)) return null;
    const scene = {id:match[1],seconds:Number(match[2])};
    try{
      sceneKey(scene);
      if(params.has("reply")) scene.reply = reaction(params.get("reply"));
      return scene;
    }catch{return null;}
  }
  function timedURL(scene){
    sceneKey(scene);
    return "https://youtu.be/" + scene.id + "?t=" + scene.seconds;
  }
  function bundleText(scene, entries){
    return [timedURL(scene), ...entries.map(reaction)].join("\n");
  }
  if(typeof module === "object" && module.exports){
    module.exports = {sceneKey, sceneURL, parse, timedURL, bundleText, reaction, bytes};
    return;
  }
  const doc = root.document, $ = id => doc.getElementById("scene-" + id);
  const panel = $("panel"), field = $("text"), list = $("list");
  const base = new URL("./", root.location.href);
  let scene = null, entries = [], pending = null, outgoing = "";
  const status = text => { $("status").textContent = text; };
  function qr(target, text){
    target.replaceChildren();
    new root.QRCode(target, {text, width:320, height:320, correctLevel:root.QRCode.CorrectLevel.M});
    target.removeAttribute("title");
  }
  function render(){
    const text = bundleText(scene, entries);
    $("bundle").hidden = !entries.length;
    $("preview").textContent = text;
    const size = bytes(text), limit = root.MogwaiShare.MAX_OP_RETURN_BYTES;
    $("draft").disabled = size > limit;
    $("size").textContent = size + " / " + limit + " bytes for Chisel" +
      (size > limit ? ". Download the full bundle or remove a reply." : ". Draft only.");
    list.replaceChildren();
    entries.forEach((item,index) => {
      const row = doc.createElement("li"), remove = doc.createElement("button");
      row.dir = "auto";
      row.textContent = item;
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label","Remove reply " + (index + 1));
      remove.onclick = () => { entries.splice(index,1); render(); status(""); };
      row.append(remove);
      list.append(row);
    });
  }
  function clearReply(){
    outgoing = "";
    $("response").hidden = true;
    $("reply-qr").replaceChildren();
  }
  function review(text){
    pending = text;
    $("review").hidden = !pending;
    $("incoming").textContent = pending || "";
    if(pending) $("review").scrollIntoView({block:"nearest"});
  }
  function show(value, hosting){
    if(!scene || sceneKey(scene) !== sceneKey(value)){
      if((entries.length || field.value.trim() || pending) &&
         !root.confirm("Start a different scene? This clears the current draft.")) return;
      scene = {id:value.id,seconds:value.seconds};
      entries = [];
      field.value = "";
      clearReply();
      review(null);
    }
    const seconds = scene.seconds;
    $("heading").textContent = "Scene · " + Math.floor(seconds/60) + ":" + String(seconds%60).padStart(2,"0");
    $("link").href = timedURL(scene);
    $("link").textContent = "Open at this moment on YouTube";
    $("invite").hidden = !hosting;
    $("new").hidden = !hosting || doc.getElementById("cue-video-player").hidden;
    $("add").hidden = !hosting;
    $("show").hidden = hosting;
    panel.hidden = false;
    render();
    status("");
    if(hosting) qr($("qr"), sceneURL(base, scene));
    panel.scrollIntoView({block:"nearest"});
    if(value.reply) review(value.reply);
  }
  // Handle reply codes in place. A scan must not reload or replace the player.
  function scan(raw){
    let url;
    try{url = new URL(raw);}catch{return false;}
    const local = new URL(url.href);
    local.hash = "";
    if(local.href !== base.href || !url.hash.startsWith("#scene="))return false;
    const value = parse(url.hash);
    if(!value?.reply || panel.hidden || $("invite").hidden)return false;
    if(!scene || sceneKey(scene) !== sceneKey(value)){
      status("Scan a reply for this scene.");
      return true;
    }
    if(pending && pending !== value.reply){status("Review the current reply first.");return true;}
    status("");
    review(value.reply);
    return true;
  }
  function add(text){
    if(entries.length >= 100){status("Bundle full. Download it before starting another scene.");return false;}
    entries.push(text);
    render();
    status("Added to this draft only. Download before reloading.");
    return true;
  }
  $("mark").onclick = () => {
    if(panel.hidden && scene && (entries.length || field.value.trim() || pending)){
      panel.hidden = false;
      panel.scrollIntoView({block:"nearest"});
      return;
    }
    try{show(root.MogwaiCueViewer.scene(),true);}
    catch(error){doc.getElementById("cue-video-window-status").textContent = error.message;}
  };
  $("close").onclick = () => {panel.hidden = true;};
  $("new").onclick = () => {
    try{show(root.MogwaiCueViewer.scene(),true);}
    catch(error){status(error.message);}
  };
  $("paste").onsubmit = event => {
    event.preventDefault();
    if(!scan($("url").value.trim()))status("Use a Mogwai scene reply link.");
    $("url").value = "";
  };
  $("accept").onclick = () => {if(pending && add(pending))review(null);};
  $("reject").onclick = () => {review(null);status("");};
  field.oninput = () => {clearReply();status("");};
  $("form").onsubmit = event => {
    event.preventDefault();
    if($("add").hidden){$("show").click();return;}
    try{if(add(reaction(field.value)))field.value = "";}
    catch(error){status(error.message);}
  };
  $("show").onclick = () => {
    try{
      outgoing = sceneURL(base,scene,reaction(field.value));
      qr($("reply-qr"),outgoing);
      $("response").hidden = false;
      $("response").scrollIntoView({block:"nearest"});
      status("");
    }catch(error){clearReply();status(error.message);}
  };
  $("copy").onclick = async () => {
    try{await root.navigator.clipboard.writeText(outgoing);status("Reply link copied.");}
    catch{status("Copy unavailable. Show the reply QR instead.");}
  };
  $("export").onclick = () => {
    const data = {schema:"mogwai.watch.bundle.v1",scene,replies:entries};
    const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+"\n"],{type:"application/json"}));
    const a = doc.createElement("a");
    a.href = url; a.download = "scene-" + sceneKey(scene) + ".json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  };
  $("draft").onclick = () => {
    try{
      const target = root.MogwaiShare.chiselURL(doc.getElementById("chisel-url").value, bundleText(scene, entries));
      root.open(target,"_blank","noopener,noreferrer");
    }catch(error){status(error.message);}
  };
  function fromLocation(){
    const hash = root.location.hash;
    if(!hash.startsWith("#scene="))return;
    const value = parse(hash);
    if(value)show(value,!!value.reply);
    else {panel.hidden = false;status("Invalid scene link.");}
  }
  root.MogwaiWatchScenes = Object.freeze({scan});
  root.addEventListener("hashchange",fromLocation);
  fromLocation();
})(globalThis);
