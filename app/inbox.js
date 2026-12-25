(function (root) {
  "use strict";
  const KEY = "mogwai.share-inbox.v1";
  const CREDENTIAL = "mogwai.share-token.v1";
  const REMOTE_KEY = "mogwai.share-remote-status.v1";
  const REMOTE_BASE = "https://rigler.org/fileproxy";
  const PROOF = /^[0-9a-f]{64}$/;
  const COMMIT = /^[0-9a-f]{40}$/;
  const REMOTE_STATES = ["queued", "retrying", "blocked", "published"];
  function read(storage) {
    const raw = storage.getItem(KEY);
    if (raw === null) return [];
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows) || rows.some(row => !row || row.schema !== "mogwai-share-v1" ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(row.id) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.receivedAt) || !Number.isFinite(Date.parse(row.receivedAt)) || !Object.hasOwn(row, "fields"))) throw Error("Saved inbox cannot be read. It has not been overwritten.");
    return rows;
  }
  function save(storage, fields, now = new Date()) {
    const item = {schema:"mogwai-share-v1", id:root.crypto.randomUUID(), receivedAt:now.toISOString(), fields};
    // Do not silently evict old receipts when storage is full. The current
    // item remains visible and exportable; automatic navigation is blocked.
    storage.setItem(KEY, JSON.stringify([...read(storage), item]));
    return item;
  }
  function remove(storage, id) {
    storage.setItem(KEY, JSON.stringify(read(storage).filter(row=>row.id!==id)));
    try {
      const states = remoteStates(storage);
      if (Object.hasOwn(states, id)) { delete states[id]; storage.setItem(REMOTE_KEY, JSON.stringify(states)); }
    } catch {} // Original receipt removal has succeeded even if status cleanup fails.

  }
  function content(item) { return JSON.stringify(item, null, 2) + "\n"; }
  function dateForWeek(item) {
    const date = new Date(item.receivedAt);
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  }
  function destination(item, daisy = root.MogwaiRecastStorage) {
    const now = dateForWeek(item), config = daisy.defaults(now);
    return {...config, now, file:"mogwai/inbox/share-" + item.receivedAt.replace(/[-:.]/g,"") + "-" + item.id + ".json"};
  }
  // This is browser-origin storage, not a password vault. It is separate
  // from inbox records/exports, opt-in, and only usable for the exact HTTPS
  // service base and its advertised private share queue.
  function credentialEndpoint(url, daisy = root.MogwaiRecastStorage) {
    try {
      const base=daisy.endpoint(url);
      return new URL(base).protocol==="https:" ? base : "";
    } catch { return ""; }
  }
  function validRememberedToken(token) {
    return typeof token==="string" && /^[!-~]{16,256}$/.test(token);
  }
  function rememberedToken(storage,url) {
    const base=credentialEndpoint(url);
    if(!base)return "";
    try {
      const saved=JSON.parse(storage.getItem(CREDENTIAL));
      return saved?.base===base && validRememberedToken(saved.token) ? saved.token : "";
    } catch { return ""; }
  }
  function hasRememberedToken(storage) {
    try { return storage.getItem(CREDENTIAL)!==null; } catch { return false; }
  }
  function rememberToken(storage,url,token) {
    const base=credentialEndpoint(url);
    if(!base || !validRememberedToken(token)) throw Error("Only a dedicated HTTPS share token can be remembered.");
    storage.setItem(CREDENTIAL,JSON.stringify({base,token}));
    if(rememberedToken(storage,url)!==token) throw Error("Browser did not retain the token.");
  }
  function forgetToken(storage) {
    storage.removeItem(CREDENTIAL);
    if(storage.getItem(CREDENTIAL)!==null)throw Error("Browser did not remove the saved token.");
  }
  // Publication proofs are kept apart from the original, immutable receipt.
  // The proof is a digest, not the dedicated bearer credential.
  function remoteStates(storage) {
    const raw = storage.getItem(REMOTE_KEY);
    if (raw === null) return {};
    const states = JSON.parse(raw);
    if (!states || typeof states !== "object" || Array.isArray(states)) throw Error("Saved remote statuses cannot be read.");
    return states;
  }
  function remotePath(item, daisy = root.MogwaiRecastStorage) {
    const place = destination(item, daisy);
    return {path:place.folder + "/" + place.file, repo:place.directory};
  }
  function checkedStatus(item, proof, value, daisy = root.MogwaiRecastStorage) {
    if (!PROOF.test(proof || "") || !REMOTE_STATES.includes(value?.status)) throw Error("Unexpected private queue status.");
    const result = {status:value.status, receiptProof:proof};
    if (value.status === "published") {
      const expected = remotePath(item, daisy);
      if (value.archivePath !== expected.path || !COMMIT.test(value.commit || "")) throw Error("Private Daisy publication evidence did not match this receipt.");
      const url = "https://github.com/johnrigler/" + expected.repo + "/blob/" + value.commit + "/" + expected.path;
      // Construct our own known private GitHub link. Never navigate to a URL
      // supplied by an arbitrary server or trust a commit for another receipt.
      if (value.url !== undefined && value.url !== url) throw Error("Private Daisy publication link did not match this receipt.");
      Object.assign(result,{archivePath:expected.path,commit:value.commit,url});
    }
    return result;
  }
  function remoteStatus(storage,item,daisy=root.MogwaiRecastStorage) {
    if (!item) return null;
    try {
      const value = remoteStates(storage)[item.id];
      return value ? checkedStatus(item,value.receiptProof,value,daisy) : null;
    } catch { return null; }
  }
  function rememberRemoteStatus(storage,item,proof,value,daisy=root.MogwaiRecastStorage) {
    const states = remoteStates(storage);
    const next = checkedStatus(item,proof,value,daisy);
    const prior = remoteStatus(storage,item,daisy);
    if (prior && prior.receiptProof !== proof) throw Error("The receipt proof changed; previous confirmation was retained.");
    if (prior?.status === "published" && (next.status !== "published" || next.commit !== prior.commit)) return prior;
    // If the owner removed the item while a request was running, do not
    // recreate a remote history entry for it.
    if (!read(storage).some(row=>row.id === item.id)) return next;
    states[item.id] = next;
    storage.setItem(REMOTE_KEY, JSON.stringify(states));
    return next;
  }
  async function checkRemoteStatus(storage,item,url,token,fetcher=root.fetch,daisy=root.MogwaiRecastStorage) {
    if (credentialEndpoint(url,daisy) !== REMOTE_BASE) throw Error("Receipt confirmation is available only for the configured rigler.org private queue.");
    const signed=!token && root.MogwaiShareAuth;
    if (!signed && !validRememberedToken(token)) throw Error("Enter the dedicated Mogwai share token.");
    const prior = remoteStatus(storage,item,daisy);
    if (!prior) throw Error("No receipt proof is saved. Resubmit the same saved original explicitly if it was already queued.");
    if (prior.status === "published") return prior;
    const controller = new AbortController(), timer=setTimeout(()=>controller.abort(),15000);
    try {
      const body=JSON.stringify({id:item.id,receiptProof:prior.receiptProof});
      const headers={"Content-Type":"application/json",...(signed?{"Authorization":await signed.authorization(REMOTE_BASE,"status",body)}:{"X-FileProxy-Token":token})};
      const response = await fetcher(REMOTE_BASE+"/v1/mogwai-share/status", {
        method:"POST", headers,body,credentials:"omit",
        redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",signal:controller.signal
      });
      if (response.status === 403) throw Error(signed?"This device is not authorized for Daisy. Open Connections to check its identity.":"Rigler.org rejected the dedicated share token.");
      if (response.status === 404) throw Error("Receipt status is unavailable; a GitHub save has not been confirmed.");
      if (!response.ok) throw Error("Receipt status unavailable (HTTP "+response.status+").");
      const value = await response.json();
      if (value?.ok !== true || (value.receiptId !== undefined && value.receiptId !== item.id)) throw Error("Unexpected private queue status response.");
      return rememberRemoteStatus(storage,item,prior.receiptProof,value,daisy);
    } catch (error) {
      if (error.name==="AbortError" || error instanceof TypeError) throw Error("Receipt status unavailable. The original remains saved in Mogwai.");
      throw error;
    } finally { clearTimeout(timer); }
  }
  // Short, finite checks for an accepted submission; stop on terminal status,
  // credential/target changes or navigation away. Manual refresh remains available.
  function watchRemoteStatus({storage,item,url,token,onUpdate,isCurrent=()=>true,delays=[10000,20000,30000,60000]}) {
    let stopped=false, timer, attempt=0;
    const stop=()=>{stopped=true;clearTimeout(timer);};
    const schedule=()=>{
      if (stopped || !isCurrent() || attempt>=delays.length) return;
      timer=setTimeout(async()=>{
        if (stopped || !isCurrent()) return;
        try {
          const value=await checkRemoteStatus(storage,item,url,token);
          if (stopped || !isCurrent()) return;
          onUpdate(value);
          if (["published","blocked"].includes(value.status)) return;
        } catch(error) {
          if (!stopped && isCurrent()) onUpdate(null,error);
        }
        schedule();
      },delays[attempt++]);
      timer?.unref?.(); // Node test harness only; browsers return a timer id.
    };
    schedule();
    return stop;
  }
  async function writeFileProxy(item, url, token, daisy = root.MogwaiRecastStorage, privateQueueOnly=false) {
    const place = destination(item, daisy);
    const sign = !token && credentialEndpoint(url,daisy)===REMOTE_BASE && root.MogwaiShareAuth ? root.MogwaiShareAuth.authorization : null;
    return daisy.shareReceipt({url,token,receipt:item,place,privateQueueOnly,sign});
  }
  async function writeFolder(item, handle, daisy = root.MogwaiRecastStorage) {
    const place = destination(item, daisy);
    if (handle.name !== place.directory) throw Error("Select your private " + place.directory + " checkout.");
    const folder = await daisy.directory(handle,place.now);
    await folder.write(place.file,content(item));
    return folder.label + "/" + place.file;
  }
  root.MogwaiInbox = Object.freeze({KEY,read,save,remove,content,destination,writeFileProxy,writeFolder,credentialEndpoint,rememberedToken,hasRememberedToken,rememberToken,forgetToken,REMOTE_BASE,remoteStatus,rememberRemoteStatus,checkRemoteStatus,watchRemoteStatus});
})(typeof window === "object" ? window : globalThis);
