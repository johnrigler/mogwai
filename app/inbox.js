(function (root) {
  "use strict";
  const KEY = "mogwai.share-inbox.v1";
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
  async function writeFileProxy(item, url, token, daisy = root.MogwaiRecastStorage) {
    const place = destination(item, daisy);
    const proxy = await daisy.proxy({url,token,root:place.root,folder:place.folder});
    await proxy.write(place.file, content(item));
    return proxy.label + "/" + place.file;
  }
  async function writeFolder(item, handle, daisy = root.MogwaiRecastStorage) {
    const place = destination(item, daisy);
    if (handle.name !== place.directory) throw Error("Select your private " + place.directory + " checkout.");
    const folder = await daisy.directory(handle,place.now);
    await folder.write(place.file,content(item));
    return folder.label + "/" + place.file;
  }
  root.MogwaiInbox = Object.freeze({KEY,read,save,remove,content,destination,writeFileProxy,writeFolder});
})(typeof window === "object" ? window : globalThis);
