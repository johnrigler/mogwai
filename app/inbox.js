(function (root) {
  "use strict";
  const KEY = "mogwai.share-inbox.v1";
  const CREDENTIAL = "mogwai.share-token.v1";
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
  async function writeFileProxy(item, url, token, daisy = root.MogwaiRecastStorage, privateQueueOnly=false) {
    const place = destination(item, daisy);
    return daisy.shareReceipt({url,token,receipt:item,place,privateQueueOnly});
  }
  async function writeFolder(item, handle, daisy = root.MogwaiRecastStorage) {
    const place = destination(item, daisy);
    if (handle.name !== place.directory) throw Error("Select your private " + place.directory + " checkout.");
    const folder = await daisy.directory(handle,place.now);
    await folder.write(place.file,content(item));
    return folder.label + "/" + place.file;
  }
  root.MogwaiInbox = Object.freeze({KEY,read,save,remove,content,destination,writeFileProxy,writeFolder,credentialEndpoint,rememberedToken,hasRememberedToken,rememberToken,forgetToken});
})(typeof window === "object" ? window : globalThis);
