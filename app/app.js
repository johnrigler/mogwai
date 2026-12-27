"use strict";
const $ = id => document.getElementById(id);
const CHISEL_URL_KEY = "mogwai.chisel-url.v1";
const LAST = "mogwai.shared-link.v1";
const LAST_ITEM = "mogwai.active-inbox-id.v1";
const CONSOLE = "mogwai.share-console.v1";
const CONSOLE_LOG = "mogwai.share-console-log.v1";
const DEFAULT_CHISEL = "https://johnrigler.github.io/chisel/?v=2.8.14";
const METADATA_URL = "https://rigler.org/fileproxy/youtube-metadata";
function metadataEndpoint() {
  return window.MogwaiTargets ? window.MogwaiTargets.metadataURL() : METADATA_URL;
}
function updateChiselHome() {
  const home = $("chisel-home");
  if (!home) return;
  try {
    const url = new URL($("chisel-url").value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw Error("Invalid address");
    url.searchParams.set("from", "mogwai");
    home.href = url.href;
  } catch { home.removeAttribute?.("href"); }
}
const SYSTEM_TEST = {title: "Mogwai sharing test", text: "Mogwai system-share test: this is plain text, with no YouTube link."};
let selected = null, installPrompt = null, receiptText = "";
let consoleEnabled = false, consoleEntries = [];
let activeInboxItem = null, activeInboxDraft = "", inboxSelection = "";
let currentReceipt = null, storageProblem = "", daisyWriteInFlight = false;
let cancelDaisyWatch = null, daisyCheckInFlight = false;
const daisyNotices = new Map();
function stopDaisyWatch() { cancelDaisyWatch?.();cancelDaisyWatch=null; }
function showShareFirst() { $("mogwai-main").prepend($("inbox-panel"));$("mogwai-main").prepend($("share-panel")); }
function activeSavedItem() {
  return activeInboxItem && $("shared-url").value===activeInboxDraft ?
    listInbox().find(item=>item.id===activeInboxItem.id) || null : null;
}
function remoteStateMessage(state) {
  return {
    queued:"Queued for private Daisy. Not yet confirmed on GitHub. The original remains in Mogwai.",
    retrying:"Daisy is retrying publication. Not yet confirmed on GitHub.",
    blocked:"Daisy publication is blocked. Not confirmed on GitHub. Your original stays in Mogwai.",
    published:"Saved in Daisy · GitHub commit confirmed."
  }[state] || "Saved in Mogwai. Remote save not yet confirmed.";
}
function renderDaisyState(item,statusId,linkId,checkId) {
  const el=$(statusId),link=$(linkId),check=$(checkId);
  const remote=MogwaiInbox.remoteStatus(localStorage,item);
  const notice=item && daisyNotices.get(item.id);
  el.textContent=item ? (notice || remoteStateMessage(remote?.status)) : "";
  if(el.dataset)el.dataset.state=remote?.status||"local";
  link.hidden=remote?.status!=="published";
  if(!link.hidden)link.href=remote.url;
  else {link.href="";link.removeAttribute?.("href");}
  check.hidden=!remote || remote.status==="published";
  check.disabled=daisyCheckInFlight || daisyWriteInFlight;
}
function renderShareState() {
  const item=activeSavedItem();
  $("share-state").hidden=!item;
  renderDaisyState(item,"share-remote-status","share-confirmed-link","share-check-status");
  $("send-daisy").disabled=daisyWriteInFlight || (!item && !$("shared-url").value.trim() && !currentReceipt);
}

function listInbox() {
  try { return MogwaiInbox.read(localStorage); }
  catch (error) { storageProblem = error.message; return []; }
}
function selectedInboxItem() { return listInbox().find(item=>item.id === inboxSelection) || null; }
function renderInbox() {
  const items=listInbox(), select=$("inbox-select");
  $("inbox-count").textContent=String(items.length);
  if (!items.some(item=>item.id===inboxSelection)) inboxSelection=items.at(-1)?.id || "";
  select.replaceChildren();
  for (const item of [...items].reverse()) {
    const option=document.createElement("option");
    option.value=item.id;
    const description=MogwaiShare.describe(item.fields);
    const title=(description.kind==="youtube" || description.kind==="link") ? description.label+" · "+description.content :
      item.fields?.title || item.fields?.text || description.content || "Received fields";
    option.textContent=item.receivedAt.slice(0,16).replace("T"," ")+" UTC · "+String(title).replace(/\s+/g," ").slice(0,110);
    select.appendChild(option);
  }
  select.value=inboxSelection;
  const selected=items.find(item=>item.id===inboxSelection);
  $("inbox-preview").textContent=selected ? MogwaiInbox.content(selected) : "";
  $("inbox-open").disabled=$("inbox-remove").disabled=!selected;
  $("daisy-proxy-write").disabled=!selected || daisyWriteInFlight;
  $("daisy-folder-write").disabled=!selected || daisyWriteInFlight || typeof window.showDirectoryPicker !== "function";
  $("inbox-export").disabled=!items.length;
  $("inbox-status").textContent=storageProblem ? "Inbox storage unavailable: "+storageProblem+" Current received fields remain visible; copy them before leaving." : "Kept on this browser. Select, export, or remove individual shares; nothing is published automatically.";
  if (selected) {
    const place=MogwaiInbox.destination(selected);
    $("daisy-destination").textContent=place.directory+"/"+place.folder+"/"+place.file;
  } else $("daisy-destination").textContent="Choose an inbox item first.";
  renderDaisyState(selected,"daisy-write-status","inbox-confirmed-link","inbox-check-status");
  renderShareState();
}
function retainShare(fields) {
  try {
    const item=MogwaiInbox.save(localStorage,fields);
    storageProblem="";
    inboxSelection=item.id;activeInboxItem=item;
    try { sessionStorage.setItem(LAST_ITEM,item.id); } catch {}
    renderInbox();
    return item;
  } catch(error) {
    storageProblem=error.message;
    renderInbox();
    return null;
  }
}
function showInboxItem(item) {
  inboxSelection=item.id;activeInboxItem=item;
  const description=MogwaiShare.explicitChisel(item.fields,$("chisel-url").value) || MogwaiShare.describe(item.fields);
  receipt(item.fields,description,"",false);
  $("shared-url").value=description.content || "";
  activeInboxDraft=$("shared-url").value;
  currentReceipt=item.fields;
  try { sessionStorage.setItem(LAST_ITEM,item.id); } catch {}
  showShareFirst();
  preview(true);renderInbox();
  status("Opened saved Mogwai item. Nothing was forwarded.");
}
$("inbox-select").addEventListener("change",()=>{inboxSelection=$("inbox-select").value;const item=selectedInboxItem();if(item)showInboxItem(item);else renderInbox();});
$("inbox-open").addEventListener("click",()=>{const item=selectedInboxItem();if(item)showInboxItem(item);});
$("inbox-remove").addEventListener("click",()=>{
  const item=selectedInboxItem();if(!item)return;
  try { MogwaiInbox.remove(localStorage,item.id);storageProblem="";if(activeInboxItem?.id===item.id){activeInboxItem=null;try{sessionStorage.removeItem(LAST_ITEM);}catch{}}daisyNotices.delete(item.id);renderInbox();status("Selected inbox item removed from this browser."); }
  catch(error){storageProblem=error.message;renderInbox();}
});
$("inbox-export").addEventListener("click",()=>{
  const items=listInbox();if(!items.length)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(items,null,2)+"\n"],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="mogwai-inbox.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),0);
});
function saveCurrentDraft() {
  const draft=$("shared-url").value, existing=activeSavedItem();
  if(existing){inboxSelection=existing.id;renderInbox();status("Already saved in Mogwai.");return existing;}
  const fields=currentReceipt && draft===activeInboxDraft ? currentReceipt : {text:draft};
  if(!draft.trim() && !currentReceipt){status("Paste a note or share something first.",true);return null;}
  const item=retainShare(fields);
  if(item){activeInboxDraft=draft;currentReceipt=fields;renderInbox();status("Saved in Mogwai.");}
  else status("Could not retain this item. Copy the received fields before leaving.",true);
  return item;
}
$("save-mogwai").addEventListener("click",saveCurrentDraft);
function syncDaisyTokenUI({reset=false}={}) {
  const url=$("daisy-proxy-url").value, saved=MogwaiInbox.rememberedToken(localStorage,url);
  const remember=$("daisy-remember-token"), input=$("daisy-proxy-token");
  remember.disabled=!MogwaiInbox.credentialEndpoint(url);
  if(reset || remember.disabled)remember.checked=!!saved;
  input.placeholder=saved && remember.checked ? "Remembered for this FileProxy" : "";
  $("daisy-forget-token").disabled=!MogwaiInbox.hasRememberedToken(localStorage);
  $("daisy-token-status").textContent=saved && remember.checked ? "Token remembered on this device. No need to re-enter it." :
    remember.disabled ? "Remembering requires an HTTPS FileProxy." : remember.checked ? "The token will be remembered after a confirmed private queue write." : (window.MogwaiShareAuth && MogwaiInbox.credentialEndpoint(url)===MogwaiInbox.REMOTE_BASE ? "Send to Daisy uses your enrolled Mogwai device signature. No token needed." : "Token not remembered for this server.");
}
function forgetDaisyToken() {
  stopDaisyWatch();
  $("daisy-remember-token").checked=false;
  $("daisy-proxy-token").value="";
  try {MogwaiInbox.forgetToken(localStorage);syncDaisyTokenUI();}
  catch { $("daisy-token-status").textContent="Could not erase the saved token. Clear browser site data to remove it."; }
}
$("daisy-remember-token").addEventListener("change",()=>{
  if(!$("daisy-remember-token").checked && MogwaiInbox.hasRememberedToken(localStorage))forgetDaisyToken();
  else syncDaisyTokenUI();
});
$("daisy-forget-token").addEventListener("click",forgetDaisyToken);
function daisyTargetChanged() {
  stopDaisyWatch();
  $("daisy-proxy-token").value="";
  syncDaisyTokenUI({reset:true});
}
$("daisy-proxy-url").addEventListener("input",daisyTargetChanged);
$("daisy-proxy-url").addEventListener("change",daisyTargetChanged);
function daisyCredential() {
  const url=$("daisy-proxy-url").value,base=MogwaiInbox.credentialEndpoint(url);
  const remember=$("daisy-remember-token").checked===true && !!base;
  const entered=$("daisy-proxy-token").value;
  const token=entered || (remember ? MogwaiInbox.rememberedToken(localStorage,url) : "");
  return {url,base,remember,entered,token,signed:!token && base===MogwaiInbox.REMOTE_BASE && !!window.MogwaiShareAuth};
}
function showDaisySetup(item,message) {
  $("daisy-write-panel").open=true;
  $("daisy-token-status").textContent=message;
  daisyNotices.set(item.id,message);
  renderInbox();
  status(message,true);
  $("daisy-proxy-token").focus?.();
}
function startDaisyWatch(item,url,token) {
  stopDaisyWatch();
  cancelDaisyWatch=MogwaiInbox.watchRemoteStatus({storage:localStorage,item,url,token,
    isCurrent:()=>MogwaiInbox.credentialEndpoint($("daisy-proxy-url").value)===MogwaiInbox.REMOTE_BASE &&
      !!listInbox().find(row=>row.id===item.id) && (activeSavedItem()?.id===item.id || inboxSelection===item.id),
    onUpdate:(value,error)=>{
      if(value)daisyNotices.delete(item.id);
      else daisyNotices.set(item.id,remoteStateMessage(MogwaiInbox.remoteStatus(localStorage,item)?.status)+" Status could not be refreshed.");
      renderInbox();
    }});
}
async function checkDaisy(item) {
  if(!item || daisyCheckInFlight || daisyWriteInFlight)return;
  const {url,token,signed}=daisyCredential();
  if(!token&&!signed){showDaisySetup(item,"Enter the dedicated share token under Advanced to check Daisy status.");return;}
  daisyCheckInFlight=true;daisyNotices.set(item.id,"Checking Daisy publication…");renderInbox();
  try {
    await MogwaiInbox.checkRemoteStatus(localStorage,item,url,token);
    daisyNotices.delete(item.id);
  } catch(error) {
    daisyNotices.set(item.id,remoteStateMessage(MogwaiInbox.remoteStatus(localStorage,item)?.status)+" "+error.message);
  } finally { daisyCheckInFlight=false;$("daisy-proxy-token").value="";renderInbox();syncDaisyTokenUI(); }
}
async function writeDaisy(mode,item=selectedInboxItem(),privateOnly=false) {
  if(!item || daisyWriteInFlight || daisyCheckInFlight)return;
  if(item.fields?.preview_truncated===true){
    daisyNotices.set(item.id,"Only a truncated preview was retained. Copy the complete original location before sending.");renderInbox();return;
  }
  let credential;
  if(mode==="proxy"){
    credential=daisyCredential();
    if(!credential.token&&!credential.signed){showDaisySetup(item,"Enter the dedicated share token under Advanced, then Send to Daisy again.");return;}
    if(MogwaiInbox.remoteStatus(localStorage,item)?.status==="published" && credential.base===MogwaiInbox.REMOTE_BASE) {
      daisyNotices.delete(item.id);renderInbox();return;
    }
  }
  stopDaisyWatch();daisyWriteInFlight=true;
  daisyNotices.set(item.id,"Writing the selected receipt…");renderInbox();
  let retentionWarning="";
  try {
    let result;
    if(mode==="folder") {
      const handle=await window.showDirectoryPicker({mode:"readwrite"});
      result={state:"local",target:await MogwaiInbox.writeFolder(item,handle)};
    } else {
      const {url,base,remember,entered,token}=credential;
      result=await MogwaiInbox.writeFileProxy(item,url,token,undefined,remember || privateOnly);
      // Persist only after the exact private queue accepts the receipt, and
      // only if the user has not changed server or unticked remember meanwhile.
      if(result.state==="queued" && remember && entered && $("daisy-remember-token").checked &&
          MogwaiInbox.credentialEndpoint($("daisy-proxy-url").value)===base) {
        try {MogwaiInbox.rememberToken(localStorage,url,entered);}
        catch {retentionWarning="Queued successfully, but the browser could not remember this token.";}
      }
      if(result.state==="queued" && base===MogwaiInbox.REMOTE_BASE) {
        try {
          const value=MogwaiInbox.rememberRemoteStatus(localStorage,item,result.receiptProof,{status:"queued"});
          daisyNotices.delete(item.id);
          if(value.status!=="published")startDaisyWatch(item,url,token);
        } catch {
          daisyNotices.set(item.id,remoteStateMessage("queued")+" The browser could not retain the confirmation proof; you may explicitly retry the same saved receipt.");
        }
      } else if(result.state==="queued") daisyNotices.set(item.id,remoteStateMessage("queued"));
    }
    if(result.state==="local")daisyNotices.set(item.id,"Saved to the selected local Daisy folder. Not committed to GitHub. Sync private Daisy to make it available to other agents.");
  } catch(error) {
    daisyNotices.set(item.id,(error.name==="AbortError"?"Canceled.":"Daisy write not confirmed: "+error.message)+" Item remains in Mogwai.");
  }
  finally {
    $("daisy-proxy-token").value="";daisyWriteInFlight=false;renderInbox();syncDaisyTokenUI();
    if(retentionWarning)$("daisy-token-status").textContent=retentionWarning;
  }
}
$("daisy-folder-write").addEventListener("click",()=>writeDaisy("folder"));
$("daisy-proxy-write").addEventListener("click",()=>writeDaisy("proxy"));
$("send-daisy").addEventListener("click",()=>{const item=saveCurrentDraft();if(item)return writeDaisy("proxy",item,true);});
$("share-check-status").addEventListener("click",()=>checkDaisy(activeSavedItem()));
$("inbox-check-status").addEventListener("click",()=>checkDaisy(selectedInboxItem()));

let media = null, metadataRequest = null, metadataSerial = 0;
const userData = MogwaiUserData.create();
let currentCheck = null, checkSerial = 0;

function renderUserData() {
  $("saved-data").textContent = JSON.stringify(userData.exportData(), null, 2);
  const state = userData.state();
  $("remember-data").checked = state.enabled;
  $("saved-count").textContent = String(state.count);
  $("accept-check").hidden = currentCheck?.status !== "changed";
  $("forget-check").hidden = !currentCheck?.savedHash;
  $("check-hashes").textContent = currentCheck?.currentHash ? "Current SHA-256: " + currentCheck.currentHash + "\nSaved SHA-256:   " + (currentCheck.savedHash || "none") : "";
  const labels = {
    saved: "First lookup: saved this SHA-256 as the baseline on this device.",
    match: "Matches this device’s saved SHA-256. The compared data is unchanged.",
    changed: "Changed: the returned data differs from this device’s saved hash. The saved baseline has been kept.",
    off: "Remembering is disabled. This lookup will not save a cookie or baseline.",
    forgotten: "Saved check erased. A later lookup can establish a new baseline."
  };
  $("check-status").textContent = currentCheck?.error || labels[currentCheck?.status] || (media?.state === "ready" ? "Computing SHA-256…" : "A data check becomes available after a successful metadata lookup.");
  $("check-status").className = currentCheck?.status === "changed" || currentCheck?.error ? "hint error" : "hint";
  if (currentCheck?.status === "changed" || currentCheck?.error) $("metadata-details").open = true;
  $("storage-note").textContent = !state.enabled ? "Remembering is off; its saved checks and cookie are erased." : !state.indexSaved && !state.cookieSaved ? "Storage is unavailable. Checks last only in this window." : "At most 100 SHA-256 baselines stay in this browser. One first-party cookie remembers the most recent accepted check for 180 days. Export checks to carry them to another host or device.";
}
async function syncIntegrity() {
  const serial = ++checkSerial;
  currentCheck = null;
  renderPortal();
  if (media?.state !== "ready" || selected?.kind !== "youtube") return;
  const content = selected.content, metadata = media.metadata;
  try {
    let check = await userData.inspect(content, MogwaiShare.integrityData(content, metadata, media.cards));
    if (serial !== checkSerial || media?.content !== content || media?.metadata !== metadata) return;
    if (check.status === "new" || check.status === "match") check = userData.remember(check);
    currentCheck = check;
  } catch (error) {
    if (serial !== checkSerial) return;
    currentCheck = {error: error.message};
  }
  renderPortal();
}
$("remember-data").addEventListener("change", () => {
  userData.setEnabled($("remember-data").checked);
  syncIntegrity();
});
$("accept-check").addEventListener("click", () => {
  if (currentCheck?.status !== "changed") return;
  currentCheck = userData.remember(currentCheck, true);
  renderPortal();
});
$("forget-check").addEventListener("click", () => {
  if (!currentCheck?.subjectHash) return;
  checkSerial++;
  userData.forget(currentCheck.subjectHash);
  currentCheck = {...currentCheck, status: "forgotten", savedHash: null};
  renderPortal();
});
$("erase-data").addEventListener("click", () => {
  checkSerial++;
  userData.clear();
  currentCheck = currentCheck ? {...currentCheck, status: "forgotten", savedHash: null} : null;
  $("data-status").textContent = "Saved data checks and their cookie erased.";
  renderPortal();
});
$("export-data").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(userData.exportData(), null, 2) + "\n"], {type: "application/json"});
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = "mogwai-data-checks.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  $("data-status").textContent = "Export contains hashes and saved times, with no video titles, URLs, receipt text, or keys.";
});
$("import-data").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    if (file.size > 256000) throw new Error("Data-check export is too large");
    const count = userData.importData(JSON.parse(await file.text()));
    $("data-status").textContent = count + " saved checks available. Imported hashes are user-supplied baselines.";
    await syncIntegrity();
  } catch (error) { $("data-status").textContent = "Could not import checks: " + error.message; }
  finally { event.target.value = ""; }
});

function renderPortal() {
  $("tx-preview").hidden = !selected || selected.kind === "chisel-link";
  $("portal-data").textContent = selected && selected.kind !== "chisel-link" ? JSON.stringify(MogwaiShare.portalPreview(selected, media?.state === "ready" ? media.cards : []), null, 2) : "";
  $("watch-actions").hidden = !watchable();
  $("youtube-preview").hidden = selected?.kind !== "youtube";
  $("metadata-details").hidden = selected?.kind !== "youtube";
  $("metadata-image").hidden = true;
  $("metadata-title").textContent = "";
  $("metadata-author").textContent = "";
  $("metadata-source").textContent = "";
  renderUserData();
  if (!media || selected?.kind !== "youtube") return;
  $("metadata-status").textContent = media.state === "loading" ? "Loading preview…" : media.state === "ready" ? "" : media.error;
  $("metadata-status").className = media.state === "error" ? "hint error" : "hint";
  $("retry-metadata").disabled = media.state === "loading";
  if (media.state !== "ready") return;
  $("metadata-title").textContent = media.metadata.title;
  $("metadata-author").textContent = media.metadata.authorName || "Channel not supplied";
  $("metadata-source").textContent = "YouTube · " + media.metadata.videoId + " · fetched " + media.metadata.fetchedAt + " via " + (media.endpoint || METADATA_URL) + " · " + (media.cached ? "cached lookup" : "fresh lookup");
  try {
    const thumbnail = new URL(media.metadata.thumbnailUrl);
    if (thumbnail.protocol === "https:" && ["i.ytimg.com", "img.youtube.com"].includes(thumbnail.hostname) && !thumbnail.username && !thumbnail.password) {
      $("metadata-image").src = thumbnail.href;
      $("metadata-image").hidden = false;
    }
  } catch {}
}
function syncMetadata(force = false) {
  const content = selected?.kind === "youtube" ? selected.content : "";
  if (!force && content && content === media?.content) { renderPortal(); return; }
  metadataSerial++;
  checkSerial++;
  currentCheck = null;
  metadataRequest?.abort();
  metadataRequest = null;
  media = null;
  if (!content) { renderPortal(); return; }
  const serial = metadataSerial;
  const abort = new AbortController();
  metadataRequest = abort;
  media = {content, state: "loading"};
  renderPortal();
  const timeout = setTimeout(() => abort.abort(), 12000);
  (async () => {
    try {
      const endpoint = new URL(metadataEndpoint());
      endpoint.searchParams.set("url", content);
      if (force) endpoint.searchParams.set("refresh", "1");
      const response = await fetch(endpoint.href, {signal: abort.signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", ...(window.MogwaiTargets?.fetchOptions(endpoint) || {})});
      if (!response.ok) throw new Error(endpoint.hostname + " returned HTTP " + response.status);
      const data = await response.json();
      if (!data.ok || data.metadata?.videoId !== new URL(content).pathname.slice(1) || typeof data.metadata?.title !== "string" || !Array.isArray(data.mediaCards) || !data.mediaCards.every(card => card && typeof card === "object" && !Array.isArray(card))) throw new Error(data.error || "Invalid metadata response");
      if (serial !== metadataSerial) return;
      media = {content, state: "ready", metadata: data.metadata, cards: data.mediaCards, cached: !!data.cached, endpoint: endpoint.origin + endpoint.pathname};
    } catch (error) {
      if (serial !== metadataSerial) return;
      media = {content, state: "error", error: "Preview unavailable: " + (error.name === "AbortError" ? "request timed out" : error.message) + ". Send the link, or retry in Metadata details."};
    } finally {
      clearTimeout(timeout);
      if (serial === metadataSerial) {
        metadataRequest = null;
        if (media?.state === "ready") syncIntegrity();
        else renderPortal();
      }
    }
  })();
}
$("retry-metadata").addEventListener("click", () => syncMetadata(true));
$("copy-portal").addEventListener("click", async () => {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText($("portal-data").textContent);
    status("TX portal preview copied.");
  } catch { status("Select and copy the TX portal preview directly.", true); }
});

function renderConsole() {
  $("console-enabled").checked = consoleEnabled;
  $("share-console").hidden = !consoleEnabled;
  $("console-data").textContent = consoleEntries.map(entry => JSON.stringify(entry, null, 2)).join("\n\n");
  $("console-count").textContent = String(consoleEntries.length);
  $("console-data").scrollTop = $("console-data").scrollHeight;
}
function clearConsole() {
  consoleEntries = [];
  try { sessionStorage.removeItem(CONSOLE_LOG); } catch {}
  renderConsole();
}
function recordConsole(fields, error = "") {
  if (!consoleEnabled) return;
  consoleEntries.push({received_at: new Date().toISOString(), ...(error ? {error} : {}), fields});
  while (consoleEntries.length > 20 || (consoleEntries.length > 1 && new TextEncoder().encode(JSON.stringify(consoleEntries)).byteLength > 200000)) consoleEntries.shift();
  try { sessionStorage.setItem(CONSOLE_LOG, JSON.stringify(consoleEntries)); } catch {}
  renderConsole();
}
try {
  consoleEnabled = localStorage.getItem(CONSOLE) === "1";
  if (!consoleEnabled) sessionStorage.removeItem(CONSOLE_LOG);
  const saved = consoleEnabled ? sessionStorage.getItem(CONSOLE_LOG) : null;
  if (saved && new TextEncoder().encode(saved).byteLength <= 200000) {
    const parsed = JSON.parse(saved);
    if (Array.isArray(parsed)) consoleEntries = parsed.slice(-20);
  }
} catch {}
renderConsole();
$("console-enabled").addEventListener("change", () => {
  consoleEnabled = $("console-enabled").checked;
  try { localStorage.setItem(CONSOLE, consoleEnabled ? "1" : "0"); } catch {}
  if (!consoleEnabled) clearConsole();
  else if (receiptText && !consoleEntries.length) recordConsole(JSON.parse(receiptText));
  renderConsole();
  status(consoleEnabled ? "Share console enabled. Incoming shares stay here for inspection." : "Share console disabled and its log cleared.");
});
$("clear-console").addEventListener("click", clearConsole);
$("copy-console").addEventListener("click", async () => {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText($("console-data").textContent);
    status("Console copied.");
  } catch { status("Select and copy the console text directly.", true); }
});

function status(message = "", error = false) {
  $("status").textContent = message;
  $("status").className = error ? "error" : "";
}
function receipt(value, description, error = "", logReceipt = true) {
  receiptText = JSON.stringify(value, null, 2);
  $("received-share").hidden = false;
  if (error || description?.kind === "unknown") $("received-share").open = true;
  $("received-kind").textContent = error ? "Could not process this share" : description.label;
  $("received-note").textContent = error || description.reason || "These are the original fields Mogwai received. Review the content below before opening Chisel.";
  $("received-data").textContent = receiptText;
  if (logReceipt) recordConsole(value, error);
}
function preview(localOnly = false) {
  selected = null; $("open-chisel").disabled = true;
  try {
    const draft=$("shared-url").value;
    const description = MogwaiShare.explicitChisel({text:draft},$("chisel-url").value) ||
      (currentReceipt && draft===activeInboxDraft ? MogwaiShare.explicitChisel(currentReceipt,$("chisel-url").value) : null) ||
      (currentReceipt && draft===activeInboxDraft ? MogwaiShare.describe(currentReceipt) : MogwaiShare.describe({text:draft}));
    if (!description.content) throw new Error("Share or paste text or an HTTP(S) link.");
    const bytes = description.kind==="chisel-link" ? null : MogwaiShare.opReturnBytes(description.content);
    if(bytes!==null) MogwaiShare.chiselURL($("chisel-url").value, description.content);
    selected = description;
    $("detected").textContent = selected.label + (bytes===null ? " · Open the existing Chisel record" : " · " + bytes + " / " + MogwaiShare.MAX_OP_RETURN_BYTES + " bytes if sent to Chisel");
    $("open-chisel").disabled = false;
    try {
      if (selected.kind === "youtube" || selected.kind === "link") sessionStorage.setItem(LAST, selected.content);
      else sessionStorage.removeItem(LAST);
    } catch {}
  } catch (error) {
    $("detected").textContent = $("shared-url").value.trim() ? error.message : "Text and web links are supported. YouTube links are shortened automatically.";
  }
  if (localOnly && selected?.kind === "youtube") {
    metadataRequest?.abort();metadataSerial++;checkSerial++;media=null;currentCheck=null;renderPortal();
    $("metadata-status").textContent="Saved in Mogwai. Use Metadata details → Retry metadata lookup if you want a preview.";
  } else syncMetadata();
  renderShareState();
}
function openChisel(event) {
  if (event) event.preventDefault();
  preview(); if (!selected || $("open-chisel").disabled) return;
  try {
    const ready = media?.state === "ready";
    const record = selected.record || MogwaiShare.sharedRecord(selected, ready ? media.metadata : {}, ready ? media.cards : []);
    const target = selected.href || MogwaiShare.chiselURL($("chisel-url").value, selected.content, record);
    try { localStorage.setItem(CHISEL_URL_KEY, $("chisel-url").value); } catch {}
    status("Opening Chisel…");
    const launch = new URL(target);
    launch.searchParams.set("from", "mogwai");
    location.assign(launch.href);
  } catch (error) { status(error.message, true); }
}
function watchable(){
  if(selected?.kind==="youtube")return true;
  if(selected?.kind!=="link")return false;
  try{return !!window.MogwaiWatchModules?.link(selected.content);}catch{return false;}
}
function watchShare(remote) {
  if (!watchable()) return;
  const input = $("cue-video-url");
  input.value = selected.content;
  input.dispatchEvent(new Event("input"));
  window.MogwaiSections.navigate("#watch");
  if (remote) {
    // A disabled button leaves the link ready for an explicit tap after reconnect.
    $("headless-video-load").click();
  } else {
    $("cue-video-form").requestSubmit();
  }
}
$("watch-here").addEventListener("click", () => watchShare(false));
$("watch-remote").addEventListener("click", () => watchShare(true));
$("share-form").addEventListener("submit", openChisel);
$("shared-url").addEventListener("input", () => { status(); preview(); });
$("chisel-url").addEventListener("input", () => { updateChiselHome(); preview(); });
$("chisel-url").addEventListener("change", () => {
  try { MogwaiShare.chiselURL($("chisel-url").value, "test"); localStorage.setItem(CHISEL_URL_KEY, $("chisel-url").value); } catch {}
});
$("copy-received").addEventListener("click", async () => {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(receiptText);
    status("Received fields copied. Review them before sharing them with someone else.");
  } catch { status("Select and copy the received fields directly below the heading.", true); }
});
$("clear-received").addEventListener("click", () => {
  currentReceipt=null;activeInboxItem=null;activeInboxDraft="";
  receiptText = ""; $("received-data").textContent = ""; $("received-share").hidden = true;
  $("shared-url").value = "";
  try { sessionStorage.removeItem(LAST);sessionStorage.removeItem(LAST_ITEM); } catch {}
  clearConsole();
  status(); preview();
});
$("system-share-test").addEventListener("click", async () => {
  if (typeof navigator.share !== "function") return;
  $("system-share-test").disabled = true;
  $("system-share-status").textContent = "Choose Mogwai in the system chooser. The receiver should show Plain text and the test message.";
  try {
    await navigator.share(SYSTEM_TEST);
    $("system-share-status").textContent = "Share request completed. Check the receiving Mogwai window for the test message.";
  } catch (error) {
    $("system-share-status").textContent = error.name === "AbortError" ? "Sharing canceled or no destination selected. You can try again." : "System sharing could not open: " + error.message;
  } finally { $("system-share-test").disabled = false; }
});
if (typeof navigator.share !== "function") {
  $("system-share-test").disabled = true;
  $("system-share-status").textContent = "This browser cannot open system sharing from a page. Mogwai may still receive shares from other apps.";
}
// The existing updater also exposes the last verified native APK. It never
// installs a package silently or assumes Android is present in this browser.
const updateQuery = new URLSearchParams(location.search);
if (updateQuery.has("update") || updateQuery.has("native-update")) {
  $("install-help").open = true;
  $("native-update-status").textContent = "Checking native Mogwai APK version…";
  const checkNativeVersion = new AbortController();
  const nativeVersionTimeout = setTimeout(() => checkNativeVersion.abort(), 5000);
  fetch("https://johnrigler.github.io/mogwai/app/android/VERSION", {
    cache: "no-store", credentials: "omit", signal: checkNativeVersion.signal
  }).then(response => {
    if (!response.ok) throw Error("APK version unavailable");
    return response.text();
  }).then(value => {
    const version = value.trim();
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Invalid APK version");
    $("native-update-status").textContent = "Published native APK: " + version + " · Download below if needed.";
  }).catch(() => {
    $("native-update-status").textContent = "Native APK version unavailable. The direct download is below.";
  }).finally(() => clearTimeout(nativeVersionTimeout));
  if (updateQuery.has("native-update")) {
    $("install-help").scrollIntoView({block: "start"});
  }
}

$("update-app").addEventListener("click", async () => {
  const recovery = $("hosted-update-recovery");
  recovery.hidden = true;
  const current = new URL(location.href);
  const loopback = ["localhost", "localhost.", "[::1]"].includes(current.hostname) || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(current.hostname);
  let checkingWorker = false;
  $("update-app").disabled = true;
  status("Checking for the latest Mogwai app…");
  try {
    const draft = $("shared-url").value;
    if (new TextEncoder().encode(draft).byteLength > 70000) throw new Error("Copy this large draft before updating; it cannot be restored automatically.");
    checkingWorker = true;
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) await registration.update();
    else if (loopback) {
      // With no registration, don't navigate away from a recoverable cached draft
      // until this local server has answered on the expected worker path.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const worker = await fetch(new URL("sw.js", current), {
          cache: "no-store", mode: "same-origin", redirect: "error", signal: controller.signal,
        });
        if (!worker.ok) throw new Error("The local service worker did not respond.");
      } finally { clearTimeout(timer); }
    }
    checkingWorker = false;
    const target = new URL(location.pathname, location.href);
    target.searchParams.set("update", String(Date.now()));
    const restore = new URLSearchParams({review: "1"});
    if (receiptText) restore.set("share", JSON.stringify(JSON.parse(receiptText)));
    if (draft) restore.set("draft", draft);
    target.hash = restore.toString();
    location.replace(target.href);
  } catch (error) {
    if (loopback && checkingWorker) {
      status("Could not update this local copy. Your current content is still here.", true);
      recovery.hidden = false;
    } else {
      status("Could not update: " + error.message + " Your current content is still here.", true);
    }
    $("update-app").disabled = false;
  }
});
window.addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event; });
$("install").addEventListener("click", async () => {
  if (!installPrompt) {
    $("install-help").open = true;
    $("install-status").textContent = "Chrome is not offering an install prompt here. If Mogwai is already installed, use Update app. Otherwise use Chrome’s menu to install this page as an app.";
    return;
  }
  const prompt = installPrompt; installPrompt = null; $("install").disabled = true;
  try { await prompt.prompt(); await prompt.userChoice; }
  finally { $("install").disabled = false; }
});
window.addEventListener("appinstalled", () => { installPrompt = null; $("install-status").textContent = "Mogwai was installed. Use Update app whenever you need a fresh load."; });

$("chisel-url").value = DEFAULT_CHISEL;
try {
  const savedChisel = localStorage.getItem(CHISEL_URL_KEY);
  $("chisel-url").value = !savedChisel || ["https://johnrigler.github.io/chisel/", "https://johnrigler.github.io/chisel/?v=2.8.10", "https://johnrigler.github.io/chisel/?v=2.8.11", "https://johnrigler.github.io/chisel/?v=2.8.12", "https://johnrigler.github.io/chisel/?v=2.8.13"].includes(savedChisel) ? DEFAULT_CHISEL : savedChisel;
  $("shared-url").value = sessionStorage.getItem(LAST) || "";
  const previous=listInbox().find(item=>item.id===sessionStorage.getItem(LAST_ITEM));
  if(previous) {
    const description=MogwaiShare.explicitChisel(previous.fields,$("chisel-url").value) || MogwaiShare.describe(previous.fields);
    activeInboxItem=previous;inboxSelection=previous.id;currentReceipt=previous.fields;
    activeInboxDraft=description.content || "";
    $("shared-url").value=activeInboxDraft;
    receipt(previous.fields,description,"",false);
  }
} catch {}
// Dispatch only a fresh incoming share, never a restored draft, an ordinary
// homepage launch, or a manual paste. No network lookup is required to route.
function dispatchDefaultShare(description) {
  if (MogwaiShare.defaultAction(description) !== "chisel") return false;
  try {
    const record = description.record || MogwaiShare.sharedRecord(description);
    const target = description.href || MogwaiShare.chiselURL($("chisel-url").value, description.content, record);
    // Original fields are already retained in the local inbox. History is
    // clean, so Back opens the launcher without redispatching this receipt.
    $("shared-url").value = "";activeInboxItem=null;currentReceipt=null;activeInboxDraft="";
    try { sessionStorage.removeItem(LAST);sessionStorage.removeItem(LAST_ITEM); } catch {}
    preview();
    status("Opening Chisel…");
    const launch = new URL(target);
    launch.searchParams.set("from", "mogwai");
    location.assign(launch.href);
    return true;
  } catch (error) {
    $("shared-url").value = description.content;
    status("Could not open Chisel automatically: " + error.message, true);
    return false;
  }
}
function receiveFromLocation() {
  const payload = MogwaiShare.locationShare(location.search, location.hash);
  const fragment = new URLSearchParams(payload?.hashConsumed ? "" : location.hash.slice(1));
  const hasShare = payload !== null;
  let incoming = null, received = null, saved = null, completeReceipt = true;
  if (hasShare || fragment.has("share-error") || fragment.has("draft")) {
    showShareFirst();
  }
  if (hasShare) {
    // A new receipt must not inherit a previous link from this browser session.
    $("shared-url").value = "";activeInboxItem=null;currentReceipt=null;activeInboxDraft="";
    try { sessionStorage.removeItem(LAST);sessionStorage.removeItem(LAST_ITEM); } catch {}
    const raw = payload.raw;
    try {
      if (new TextEncoder().encode(raw).byteLength > 70000) throw new Error("Shared data exceeds the 70,000-byte receiver limit. Only a preview is shown.");
      incoming = JSON.parse(raw);
      received = MogwaiShare.explicitChisel(incoming,$("chisel-url").value) || MogwaiShare.describe(incoming);
      receipt(incoming, received, "", !fragment.has("review"));
      $("shared-url").value = received.content;
      currentReceipt=incoming;activeInboxDraft=received.content;
      if (!fragment.has("review")) {
        saved=retainShare(incoming);
        status(saved ? "Saved in Mogwai. "+(received.reason||"") : "Inbox could not save this receipt. Original fields remain here; automatic forwarding was skipped.",!saved);
      } else {
        activeInboxItem=listInbox().findLast(item=>JSON.stringify(item.fields)===JSON.stringify(incoming))||null;
        if(activeInboxItem)inboxSelection=activeInboxItem.id;
      }
    } catch (error) {
      const bounded = new TextEncoder().encode(raw).byteLength <= 70000;
      completeReceipt = bounded;
      const fields={unparsed: bounded ? raw : raw.slice(0,2500),preview_truncated:!bounded};
      receipt(fields,null,error.message,!fragment.has("review"));
      currentReceipt=fields;activeInboxDraft="";
      if(!fragment.has("review")) saved=retainShare(fields);
      status(error.message + (bounded ? "" : " The original remains in the address bar; copy it before leaving."), true);
    }
  }
  if (fragment.has("share-error")) {
    $("shared-url").value = "";
    const error = fragment.get("share-error").slice(0, 2500);
    receipt({receiver_error: error}, null, error); currentReceipt={receiver_error:error};activeInboxDraft="";retainShare(currentReceipt);
    status(error, true);
  }
  if (fragment.has("draft")) $("shared-url").value = fragment.get("draft");
  // Do not scrub an unsaved incoming URL on a full/blocked inbox: retain
  // the original location as a recovery copy. Normal successful shares are
  // scrubbed to avoid duplicate intake on refresh or Back.
  if ((!hasShare || (saved && completeReceipt) || fragment.has("review")) && (hasShare || fragment.has("share-error") || fragment.has("draft") || fragment.has("review"))) history.replaceState(null, "", location.pathname);
  if (hasShare && saved && received && !fragment.has("review") && !fragment.has("draft") &&
      !fragment.has("share-error") && dispatchDefaultShare(received)) return;
  preview(!fragment.has("review") && (hasShare || !!activeSavedItem()));
  renderInbox();
}
if (window.MogwaiTargets?.active()?.fileproxy) $("daisy-proxy-url").value=window.MogwaiTargets.active().fileproxy;
syncDaisyTokenUI({reset:true});
updateChiselHome();
receiveFromLocation();
window.addEventListener("mogwai-target-change", () => { if(window.MogwaiTargets?.active()?.fileproxy) {$("daisy-proxy-url").value=window.MogwaiTargets.active().fileproxy; daisyTargetChanged();} syncMetadata(true); });
window.addEventListener("hashchange", receiveFromLocation);
if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(() => { $("offline-status").textContent = "Share receiver ready · 0.4.278. Installed Mogwai can receive shared text and links."; }).catch(() => { $("offline-status").textContent = "Share setup failed. Reload this page online."; });
} else $("offline-status").textContent = "Use HTTPS or localhost to install the share receiver.";
