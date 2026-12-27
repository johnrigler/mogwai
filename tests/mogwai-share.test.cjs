const assert = require("node:assert/strict");
const {readFileSync, existsSync} = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const base = path.join(__dirname, "../app");
const core = readFileSync(path.join(base, "core.js"), "utf8");
const app = readFileSync(path.join(base, "app.js"), "utf8");
const userData = readFileSync(path.join(base, "user-data.js"), "utf8");
const inbox = readFileSync(path.join(base,"inbox.js"),"utf8");
const daisyStorage = readFileSync(path.join(base,"../tools/recast/storage.js"),"utf8");
const {webcrypto} = require("node:crypto");
const context = vm.createContext({URL, URLSearchParams, TextEncoder});
vm.runInContext(core, context);
const C = context.MogwaiShare;
const id = "jNQXAC9IVRw", short = "https://youtu.be/" + id;

test("Android text and ChromeOS URL shares identify the same YouTube video", () => {
  for (const input of [
    {text: "Me at the zoo " + short + "?si=tracking"},
    {url: "https://www.youtube.com/watch?v=" + id + "&feature=shared"},
    {title: "https://m.youtube.com/shorts/" + id},
    {text: "https://www.youtube.com/live/" + id + "?si=tracking"},
    {url: "https://www.youtube-nocookie.com/embed/" + id}
  ]) {
    const result = C.fromShare(input);
    assert.equal(result.url, short); assert.equal(result.youtube, true);
    assert.ok(Buffer.byteLength(result.url) <= 80);
  }
});
test("valid start times survive short-link conversion", () => {
  for (const [value, expected] of [["1m30s", "90"], ["90", "90"], ["90s", "90"], ["1h2m3s", "3723"]]) {
    assert.equal(C.fromShare({text: short + "?t=" + value + "&si=x"}).url, short + "?t=" + expected);
  }
  assert.equal(C.fromShare({url: "https://youtube.com/watch?v=" + id + "&start=12"}).url, short + "?t=12");
  assert.equal(C.fromShare({url: short + "?t=garbage"}).url, short);
});
test("URL extraction rejects executable schemes and embedded credentials and checks YouTube's exact hostname", () => {
  for (const value of ["javascript:alert(1)", "data:text/html,x", "https://user:password@example.test/"]) assert.throws(() => C.fromShare({text: value}));
  assert.equal(C.fromShare({url: "https://youtube.com.attacker.test/watch?v=" + id}).youtube, false);
  assert.equal(C.fromShare({text: "A video (" + short + ")."}).url, short);
  assert.equal(C.fromShare({text: "https://example.test/ " + short}).url, short);
});
test("the Chisel handoff preserves the selected base and supplies only OP_RETURN plus Send mode", () => {
  const target = new URL(C.chiselURL("https://gateway.example/ipfs/bafyfixture/index.html?coin=ltc#keep=here", short + "?t=90"));
  assert.equal(target.pathname, "/ipfs/bafyfixture/index.html");
  assert.equal(target.searchParams.get("coin"), "ltc"); assert.equal(target.searchParams.get("mode"), "send");
  assert.equal(new URLSearchParams(target.hash.slice(1)).get("opreturn"), short + "?t=90");
  assert.equal(new URLSearchParams(target.hash.slice(1)).get("keep"), "here");
  assert.throws(() => C.chiselURL("javascript:alert(1)", short));
});

function controller(share, options = {}) {
  const nodes = new Map();
  const ids = [...readFileSync(path.join(base, "index.html"), "utf8").matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  for (const name of ids) nodes.set(name, {value: "", textContent: "", disabled: false, hidden: false, listeners: {}, children:[], replaceChildren(){this.children=[];},appendChild(child){this.children.push(child);}, prepend(child) {this.firstChild = child;}, addEventListener(type, handler) {this.listeners[type] = handler;}});
  const storage = new Map(options.storage || []), session = new Map(options.session || []), navigations = [], events = {}, history = [];
  const makeStorage = map => ({getItem(key) {if (options.noStorage) throw Error("blocked"); return map.get(key) || null;}, setItem(key, value) {if (options.noStorage) throw Error("blocked"); map.set(key, value);}, removeItem(key) {if (options.noStorage) throw Error("blocked"); map.delete(key);}});
  const location = {protocol: "https:", pathname: "/mogwai/app/", search: options.search || "", hash: options.hash ?? (share !== null && share !== undefined ? (options.review ? "#review=1&share=" : "#share=") + encodeURIComponent(JSON.stringify(share)) : ""), replace(target) {navigations.push(target);}, assign(target) {navigations.push(target);}};
  location.href = (options.origin || "https://example.test") + location.pathname + location.search + location.hash;
  const ctx = vm.createContext({document: {cookie: options.cookie || "", createElement(){return {value:"",textContent:""};}, getElementById(id) {assert.ok(nodes.has(id), id); return nodes.get(id);}}, crypto: webcrypto, URL, URLSearchParams, TextEncoder, AbortController, setTimeout, clearTimeout, fetch: options.fetch || (async () => {throw Error("Offline");}), location, navigator: options.navigator || {}, history: {replaceState(...args) {history.push(args); location.href = new URL(args[2], location.href).href; location.hash = new URL(location.href).hash; location.search = new URL(location.href).search;}},
    localStorage: makeStorage(storage), sessionStorage: makeStorage(session), addEventListener(type, handler) {events[type] = handler;}});
  ctx.window = ctx;
  if(options.shareAuth)ctx.MogwaiShareAuth=options.shareAuth;
  if(options.watch) {
    ctx.Event=Event;
    ctx.MogwaiSections={navigate:hash=>options.watch.push(hash)};
    nodes.get("cue-video-url").dispatchEvent=()=>{};
    nodes.get("cue-video-form").requestSubmit=()=>options.watch.push("local");
    nodes.get("headless-video-load").click=()=>options.watch.push("remote");
  }
  vm.runInContext(core + "\n" + userData + "\n" + daisyStorage + "\n" + inbox + "\n" + app, ctx);
  return {nodes, navigations, storage, session, history, events, location};
}
test("ordinary launch keeps Home first; incoming shares put the share panel first", () => {
  const home = controller(null);
  assert.equal(home.nodes.get("mogwai-main").firstChild, undefined);
  const incoming = controller({text: "plain fixture"}, {review: true});
  assert.equal(incoming.nodes.get("mogwai-main").firstChild, incoming.nodes.get("share-panel"));
});
test("a fresh YouTube share stays in Mogwai before metadata, and never redispatches", () => {
  const shared={text:"Watch this "+short+"?si=tracking"};
  const ui=controller(shared,{fetch:()=>assert.fail("Automatic intake must not upload metadata")});
  assert.equal(ui.navigations.length,0);
  assert.deepEqual(ui.history[0],[null,"","/mogwai/app/"]);
  assert.equal(ui.nodes.get("shared-url").value,short);
  const entries=JSON.parse(ui.storage.get("mogwai.share-inbox.v1"));
  assert.deepEqual(entries[0].fields,shared);
  ui.events.hashchange();
  assert.equal(JSON.parse(ui.storage.get("mogwai.share-inbox.v1")).length,1);
  assert.equal(controller(null,{storage:[...ui.storage]}).nodes.get("inbox-count").textContent,"1");
});

test("YouTube shares offer both watch destinations without dispatching on receipt", () => {
  const watch=[],shared={text:"Title "+short+"?t=1m30s&si=tracking"};
  const ui=controller(shared,{watch,fetch:()=>assert.fail("No metadata request")});
  const get=id=>ui.nodes.get(id);
  assert.equal(get("watch-actions").hidden,false);
  assert.deepEqual(watch,[]);
  get("watch-remote").listeners.click();
  assert.deepEqual(watch,["#watch","remote"]);
  assert.equal(get("cue-video-url").value,short+"?t=90");
  get("watch-here").listeners.click();
  assert.deepEqual(watch,["#watch","remote","#watch","local"]);
  assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields,shared);
  assert.equal(ui.navigations.length,0);
  get("shared-url").value="https://youtube.com.example.test/watch?v="+id;
  get("shared-url").listeners.input();
  assert.equal(get("watch-actions").hidden,true);
  get("watch-remote").listeners.click();
  assert.equal(watch.length,4);
});
const metadataFixture = {
  ok: true, cached: false,
  metadata: {videoId: id, title: "Synthetic video <script>text</script>", authorName: "Synthetic channel", thumbnailUrl: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg", provider: "YouTube", metadataSource: "https://www.youtube.com/oembed", fetchedAt: "2026-10-31T12:00:00+00:00"},
  mediaCards: [{kind: "youtube", url: "https://www.youtube.com/watch?v=" + id + "&t=90s", sourceUrl: short + "?t=90", title: "Synthetic video <script>text</script>", videoId: id, authorName: "Synthetic channel"}]
};
const settleMetadata = () => new Promise(resolve => setImmediate(resolve));
test("metadata travels only through rigler.org and the portal preview retains exact ledger bytes", async () => {
  const calls = [];
  let copied;
  const shared = {title: "Private receipt title", text: short + "?t=1m30s&si=tracking", custom: "Not uploaded"};
  const ui = controller(shared, {review: true, navigator: {clipboard: {async writeText(value) {copied = value;}}}, fetch: async (url, options) => {
    calls.push({url, options});
    return {ok: true, json: async () => metadataFixture};
  }});
  await settleMetadata();
  assert.equal(calls.length, 1);
  const request = new URL(calls[0].url);
  assert.equal(request.origin + request.pathname, "https://rigler.org/fileproxy/youtube-metadata");
  assert.deepEqual([...request.searchParams], [["url", short + "?t=90"]]);
  assert.equal(calls[0].options.credentials, "omit");
  assert.equal(calls[0].options.cache, "no-store");
  assert.equal(ui.nodes.get("metadata-title").textContent, metadataFixture.metadata.title);
  assert.equal(ui.nodes.get("metadata-author").textContent, "Synthetic channel");
  assert.equal(ui.nodes.get("metadata-image").hidden, false);
  const draft = JSON.parse(ui.nodes.get("portal-data").textContent);
  assert.equal(draft.portal.txid, null); assert.equal(draft.portal.coin, null);
  assert.equal(draft.ledger.opReturnText, short + "?t=90");
  assert.equal(draft.ledger.opReturnHex, Buffer.from(short + "?t=90").toString("hex"));
  assert.deepEqual(draft.portal.summary.mediaCards, metadataFixture.mediaCards);
  await ui.nodes.get("copy-portal").listeners.click();
  assert.deepEqual(JSON.parse(copied), draft);
  assert.equal(ui.navigations.length, 0);
  ui.nodes.get("share-form").listeners.submit({preventDefault() {}});
  const handoff = new URLSearchParams(new URL(ui.navigations[0]).hash.slice(1));
  assert.equal(handoff.get("opreturn"), short + "?t=90");
  const rich = JSON.parse(handoff.get("record"));
  assert.equal(rich.schema, "chisel-shared-record-v1");
  assert.equal(rich.opReturnText, short + "?t=90");
  assert.equal(rich.summary.opReturnText, rich.opReturnText);
  assert.equal(rich.summary.title, metadataFixture.metadata.title);
  assert.deepEqual(rich.summary.mediaCards, metadataFixture.mediaCards);
  assert.deepEqual(rich.metadata, metadataFixture.metadata);
  assert.doesNotMatch(handoff.get("record"), /Private receipt title|Not uploaded|currentHash|savedHash|cookie/);
  assert.equal(new URL(ui.navigations[0]).searchParams.has("record"), false);
});

test("rich handoffs retain pictures and full text without enlarging OP_RETURN, reject oversize records and erase stale fragment metadata", () => {
  const description = {kind: "youtube", content: short + "?t=90"};
  const record = C.sharedRecord(description, metadataFixture.metadata, metadataFixture.mediaCards);
  const target = new URL(C.chiselURL("https://gateway.example/ipfs/bafyfixture/#keep=here&record=stale", description.content, record));
  const fragment = new URLSearchParams(target.hash.slice(1));
  assert.equal(fragment.get("opreturn"), description.content);
  assert.equal(fragment.get("keep"), "here");
  assert.equal(JSON.parse(fragment.get("record")).metadata.thumbnailUrl, metadataFixture.metadata.thumbnailUrl);
  assert.throws(() => C.chiselURL(target.href, description.content, {...record, extra: "é".repeat(32769)}), /65,536/);
  assert.equal(new URLSearchParams(new URL(C.chiselURL(target.href, "Another note")).hash.slice(1)).has("record"), false);
  assert.equal(C.sharedRecord({kind: "text", content: "Line one\nLine two\n"}).opReturnText, "Line one\nLine two\n");
});
test("a failed lookup leaves an explicit error, no invented metadata, and a working retry", async () => {
  let calls = 0;
  const ui = controller({url: short}, {review: true, fetch: async () => ++calls === 1 ? {ok: false, status: 503} : {ok: true, json: async () => metadataFixture}});
  await settleMetadata();
  assert.match(ui.nodes.get("metadata-status").textContent, /HTTP 503/);
  assert.equal(ui.nodes.get("metadata-title").textContent, "");
  const cards = JSON.parse(ui.nodes.get("portal-data").textContent).portal.summary.mediaCards;
  assert.equal(cards.length, 1);
  assert.equal(Object.hasOwn(cards[0], "metadataSource"), false);
  assert.equal(cards[0].sourceUrl, short);
  assert.equal(ui.nodes.get("open-chisel").disabled, false);
  ui.nodes.get("retry-metadata").listeners.click(); await settleMetadata();
  assert.equal(calls, 2);
  assert.equal(ui.nodes.get("metadata-title").textContent, metadataFixture.metadata.title);
});
test("late metadata cannot replace the preview after an edit or a new share", async () => {
  let finish;
  const ui = controller({url: short}, {review: true, fetch: () => new Promise(resolve => {finish = resolve;})});
  ui.nodes.get("shared-url").value = "A different note\n";
  ui.nodes.get("shared-url").listeners.input();
  finish({ok: true, json: async () => metadataFixture}); await settleMetadata();
  assert.equal(ui.nodes.get("youtube-preview").hidden, true);
  assert.deepEqual(JSON.parse(ui.nodes.get("portal-data").textContent).portal.summary.mediaCards, []);
  assert.equal(JSON.parse(ui.nodes.get("portal-data").textContent).ledger.opReturnText, "A different note\n");
});
test("plain text and other web links never trigger a metadata upload", () => {
  for (const shared of [{text: "Private note"}, {url: "https://example.test/path"}]) {
    const ui = controller(shared, {fetch: () => assert.fail("Unexpected metadata request")});
    assert.equal(ui.nodes.get("youtube-preview").hidden, true);
    assert.equal(ui.nodes.get("tx-preview").hidden, false);
  }
});
test("the visible data check preserves a changed baseline until the user accepts it", async () => {
  let changed = false;
  const calls = [];
  const ui = controller({url: short}, {review: true, fetch: async url => {
    calls.push(url);
    return {ok: true, json: async () => ({...metadataFixture, metadata: {...metadataFixture.metadata, title: changed ? "Changed synthetic title" : metadataFixture.metadata.title}})};
  }});
  const waitFor = async pattern => {
    for (let attempt = 0; attempt < 100 && !pattern.test(ui.nodes.get("check-status").textContent); attempt++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.match(ui.nodes.get("check-status").textContent, pattern);
  };
  await waitFor(/First lookup/);
  const original = JSON.parse(ui.storage.get("mogwai.user-data.v1"))[0].hash;
  changed = true; ui.nodes.get("retry-metadata").listeners.click();
  await waitFor(/Changed:/);
  assert.equal(new URL(calls[1]).searchParams.get("refresh"), "1");
  assert.equal(JSON.parse(ui.storage.get("mogwai.user-data.v1"))[0].hash, original);
  assert.equal(ui.nodes.get("accept-check").hidden, false);
  ui.nodes.get("accept-check").listeners.click();
  assert.match(ui.nodes.get("check-status").textContent, /Matches/);
  assert.notEqual(JSON.parse(ui.storage.get("mogwai.user-data.v1"))[0].hash, original);
  ui.nodes.get("erase-data").listeners.click();
  assert.equal(ui.nodes.get("saved-count").textContent, "0");
  assert.equal(ui.storage.has("mogwai.user-data.v1"), false);
});
test("the share console records a fresh YouTube receipt alongside the persistent inbox", () => {
  const shared={text:"Watch "+short,custom:"<script>synthetic</script>"};
  const ui=controller(shared,{storage:[["mogwai.share-console.v1","1"]]});
  assert.equal(ui.nodes.get("share-console").hidden,false);
  assert.equal(ui.navigations.length,0);
  assert.deepEqual(JSON.parse(ui.session.get("mogwai.share-console-log.v1"))[0].fields,shared);
  assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields,shared);
  assert.match(ui.nodes.get("status").textContent,/Saved in Mogwai/);
});
test("Tools enables the console, remembers the setting, and receives further shares in the same window", () => {
  const ui = controller({text: "First note"});
  const toggle = ui.nodes.get("console-enabled");
  toggle.checked = true; toggle.listeners.change();
  assert.equal(ui.storage.get("mogwai.share-console.v1"), "1");
  assert.equal(ui.nodes.get("console-count").textContent, "1");
  const second = {title: "Second note", text: "Another share", additional_fields: [{name: "custom", value: "Kept"}]};
  ui.location.hash = "#share=" + encodeURIComponent(JSON.stringify(second));
  ui.events.hashchange();
  const entries = JSON.parse(ui.session.get("mogwai.share-console-log.v1"));
  assert.equal(entries.length, 2);assert.deepEqual(entries[1].fields, second);
  assert.equal(ui.nodes.get("shared-url").value, "Another share");
  const restored = controller(null, {storage: [...ui.storage], session: [...ui.session]});
  assert.equal(restored.nodes.get("console-count").textContent, "2");
  toggle.checked = false;toggle.listeners.change();
  assert.equal(ui.nodes.get("share-console").hidden, true);
  assert.equal(ui.session.has("mogwai.share-console-log.v1"), false);
});
test("console history is bounded, includes receiver errors, and clears independently of the current receipt", () => {
  const ui = controller(null, {storage: [["mogwai.share-console.v1", "1"]]});
  for (let i = 0; i < 25; i++) {
    ui.location.hash = "#share=" + encodeURIComponent(JSON.stringify({text: "Note " + i}));
    ui.events.hashchange();
  }
  assert.equal(JSON.parse(ui.session.get("mogwai.share-console-log.v1")).length, 20);
  ui.location.hash = "#share-error=Could+not+decode";ui.events.hashchange();
  const entries = JSON.parse(ui.session.get("mogwai.share-console-log.v1"));
  assert.equal(entries.at(-1).error, "Could not decode");
  ui.nodes.get("clear-console").listeners.click();
  assert.equal(ui.nodes.get("console-data").textContent, "");
  assert.equal(ui.nodes.get("received-share").hidden, false);
  assert.equal(ui.session.has("mogwai.share-console-log.v1"), false);
});
test("large receipts respect the console byte limit, updates do not duplicate logs, and clearing removes them", async () => {
  const shared = {text: "é".repeat(30000)};
  const ui = controller(shared, {storage: [["mogwai.share-console.v1", "1"]]});
  for (let i = 0; i < 5; i++) {
    ui.location.hash = "#share=" + encodeURIComponent(JSON.stringify(shared));ui.events.hashchange();
  }
  assert.ok(Buffer.byteLength(ui.session.get("mogwai.share-console-log.v1")) <= 200000);
  await ui.nodes.get("update-app").listeners.click();
  const updated = controller(null, {storage: [...ui.storage], session: [...ui.session], hash: new URL(ui.navigations[0]).hash});
  assert.equal(updated.nodes.get("console-count").textContent, ui.nodes.get("console-count").textContent);
  updated.nodes.get("clear-received").listeners.click();
  assert.equal(updated.session.has("mogwai.share-console-log.v1"), false);
  assert.equal(updated.nodes.get("console-data").textContent, "");
});
test("manual paste uses the same handoff and still works with browser storage blocked", () => {
  const ui = controller(null, {noStorage: true});
  assert.equal(ui.navigations.length, 0);
  ui.nodes.get("shared-url").value = "https://youtube.com/watch?v=" + id;
  ui.nodes.get("shared-url").listeners.input();
  assert.equal(ui.nodes.get("open-chisel").disabled, false);
  ui.nodes.get("share-form").listeners.submit({preventDefault() {}});
  assert.equal(ui.navigations.length, 1);
});
test("plain text stays for review and reaches Chisel byte-for-byte without a YouTube URL", () => {
  const text = "A note about a conversation.\nKeep café, spaces, and the final newline.\n";
  const shared = {title: "A note", text};
  const ui = controller(shared);
  assert.equal(ui.navigations.length, 0);
  assert.equal(ui.nodes.get("received-kind").textContent, "Plain text");
  assert.equal(ui.nodes.get("shared-url").value, text);
  assert.deepEqual(JSON.parse(ui.nodes.get("received-data").textContent), shared);
  ui.nodes.get("share-form").listeners.submit({preventDefault() {}});
  assert.equal(new URLSearchParams(new URL(ui.navigations[0]).hash.slice(1)).get("opreturn"), text);
  assert.equal(ui.session.has("mogwai.shared-link.v1"), false);
});
test("non-YouTube links preserve their original received fields and wait for a deliberate handoff", () => {
  const shared = {title: "A shared conversation", text: "An explanation", url: "https://chatgpt.com/share/synthetic-test"};
  const ui = controller(shared);
  assert.equal(ui.navigations.length, 0);
  assert.equal(ui.nodes.get("received-kind").textContent, "Web link");
  assert.deepEqual(JSON.parse(ui.nodes.get("received-data").textContent), shared);
  ui.nodes.get("share-form").listeners.submit({preventDefault() {}});
  assert.equal(new URLSearchParams(new URL(ui.navigations[0]).hash.slice(1)).get("opreturn"), shared.url);
});
test("unrecognized fields remain visible and cannot send a stale previous link", () => {
  const shared = {unexpected: {message: "<img src=x onerror=alert(1)>"}, additional_fields: [{name: "attachment", file: {name: "note.txt", type: "text/plain", size: 12}}]};
  const ui = controller(shared, {session: [["mogwai.shared-link.v1", short]]});
  assert.equal(ui.navigations.length, 0);
  assert.equal(ui.nodes.get("received-kind").textContent, "Not recognized");
  assert.equal(ui.nodes.get("open-chisel").disabled, true);
  assert.equal(ui.nodes.get("shared-url").value, "");
  assert.equal(ui.session.has("mogwai.shared-link.v1"), false);
  assert.deepEqual(JSON.parse(ui.nodes.get("received-data").textContent), shared);
  assert.match(ui.nodes.get("status").textContent, /Saved in Mogwai/);
  assert.deepEqual(ui.history[0], [null, "", "/mogwai/app/"]);
});
test("invalid and oversized share envelopes produce an explicit bounded preview", () => {
  const broken = controller(null, {hash: "#share=" + encodeURIComponent("{broken")});
  assert.equal(broken.nodes.get("received-kind").textContent, "Could not process this share");
  assert.equal(JSON.parse(broken.nodes.get("received-data").textContent).unparsed, "{broken");
  const large = controller({text: "x".repeat(70001)});
  const shown = JSON.parse(large.nodes.get("received-data").textContent);
  assert.equal(shown.unparsed.length, 2500);
  assert.equal(shown.preview_truncated, true);
  assert.equal(large.navigations.length, 0);
  assert.match(large.nodes.get("status").textContent, /70,000-byte/);
});
test("query shares and title-only shares are inspectable even with blocked browser storage", () => {
  const ui = controller(null, {noStorage: true, search: "?title=An+observation&text=Plain+words"});
  assert.equal(ui.nodes.get("received-kind").textContent, "Plain text");
  assert.deepEqual(JSON.parse(ui.nodes.get("received-data").textContent), {title: "An observation", text: "Plain words"});
  assert.equal(controller({title: "Title only"}).nodes.get("shared-url").value, "Title only");
});
test("the 80-byte OP_RETURN limit enables exact-fit text and blocks overflow without truncating the receipt", () => {
  for (const text of ["a".repeat(80), "é".repeat(40), "😀".repeat(20), "a".repeat(79) + "\n"]) {
    const ui = controller({text});
    assert.equal(ui.nodes.get("open-chisel").disabled, false);
    assert.match(ui.nodes.get("detected").textContent, /80 \/ 80 bytes/);
    ui.nodes.get("share-form").listeners.submit({preventDefault() {}});
    assert.equal(new URLSearchParams(new URL(ui.navigations[0]).hash.slice(1)).get("opreturn"), text);
  }
  for (const text of ["a".repeat(81), "é".repeat(41), "😀".repeat(21), "é".repeat(2049)]) {
    const shared = {text};
    const ui = controller(shared);
    assert.equal(ui.nodes.get("open-chisel").disabled, true);
    assert.deepEqual(JSON.parse(ui.nodes.get("received-data").textContent), shared);
    assert.match(ui.nodes.get("detected").textContent, /limit is 80 UTF-8 bytes/);
    assert.equal(ui.nodes.get("shared-url").value, text);
    ui.nodes.get("share-form").listeners.submit({preventDefault() {}});
    assert.equal(ui.navigations.length, 0);
  }
});

test("the URL builder enforces the payload limit even when called outside the form", () => {
  assert.equal(C.opReturnBytes("é".repeat(40)), 80);
  assert.throws(() => C.chiselURL("https://chisel.example/", "é".repeat(41)), /82 bytes.*80 UTF-8 bytes/);
  assert.throws(() => C.chiselURL("https://chisel.example/", " "), /needs text/);
  const content = "x".repeat(80);
  const record = C.sharedRecord({kind: "text", content}, {title: "Metadata beyond the on-chain byte budget"});
  const url = new URL(C.chiselURL("https://chisel.example/", content, record));
  assert.equal(new URLSearchParams(url.hash.slice(1)).get("opreturn"), content);
  assert.equal(JSON.parse(new URLSearchParams(url.hash.slice(1)).get("record")).metadata.title, record.metadata.title);
});
test("system share testing uses a plain-text payload and reports cancellation without claiming receipt", async () => {
  const shared = [];
  const ui = controller(null, {navigator: {async share(value) {shared.push(JSON.parse(JSON.stringify(value))); const error = new Error("Canceled"); error.name = "AbortError"; throw error;}}});
  await ui.nodes.get("system-share-test").listeners.click();
  assert.equal(shared.length, 1);
  assert.equal(shared[0].title, "Mogwai sharing test");
  assert.match(shared[0].text, /plain text/);
  assert.equal(Object.hasOwn(shared[0], "url"), false);
  assert.match(ui.nodes.get("system-share-status").textContent, /canceled/);
  assert.equal(ui.nodes.get("system-share-test").disabled, false);
  const unavailable = controller(null);
  assert.equal(unavailable.nodes.get("system-share-test").disabled, true);
  assert.match(unavailable.nodes.get("system-share-status").textContent, /may still receive/);
});
test("a received record can be copied unchanged and cleared while retaining its inbox copy", async () => {
  let copied;
  const shared = {text: "Synthetic diagnostic note", extra: "unhandled"};
  const ui = controller(shared, {navigator: {clipboard: {async writeText(value) {copied = value;}}}});
  await ui.nodes.get("copy-received").listeners.click();
  assert.deepEqual(JSON.parse(copied), shared);
  assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields,shared);
  ui.nodes.get("clear-received").listeners.click();
  assert.equal(ui.nodes.get("received-share").hidden, true);
  assert.equal(ui.nodes.get("received-data").textContent, "");
  assert.equal(ui.nodes.get("open-chisel").disabled, true);
});
test("updating uses a fresh page request and restores the receipt and edited draft without an automatic handoff", async () => {
  let updates = 0;
  const shared = {text: "Original shared note", custom: "Keep this field"};
  const ui = controller(shared, {navigator: {serviceWorker: {async getRegistration() {return {async update() {updates++;}};}}}});
  const edited = "An edited note\nwith another line.";
  ui.nodes.get("shared-url").value = edited;
  await ui.nodes.get("update-app").listeners.click();
  assert.equal(updates, 1);
  const next = new URL(ui.navigations[0]);
  assert.ok(next.searchParams.get("update"));
  assert.equal(next.pathname, "/mogwai/app/");
  const restored = controller(null, {hash: next.hash});
  assert.deepEqual(JSON.parse(restored.nodes.get("received-data").textContent), shared);
  assert.equal(restored.nodes.get("shared-url").value, edited);
  assert.equal(restored.navigations.length, 0);
  assert.equal(controller(null, {hash: "#review=1&share=" + encodeURIComponent(JSON.stringify({url: short}))}).navigations.length, 0);
});
test("an update failure leaves content in place and allows retry", async () => {
  const ui = controller({text: "Keep my note"}, {navigator: {serviceWorker: {async getRegistration() {throw Error("Offline");}}}});
  await ui.nodes.get("update-app").listeners.click();
  assert.equal(ui.navigations.length, 0);
  assert.equal(ui.nodes.get("shared-url").value, "Keep my note");
  assert.equal(ui.nodes.get("update-app").disabled, false);
  assert.match(ui.nodes.get("status").textContent, /current content is still here/);
});
test("an unavailable localhost update offers a fixed separate hosted install without moving local data", async () => {
  for (const serviceWorker of [undefined, {async getRegistration() {return {async update() {throw Error("Offline");}};}}]) {
    const ui = controller({text: "Local receipt"}, {origin: "http://127.0.0.1:39692", navigator: {serviceWorker}});
    ui.nodes.get("shared-url").value = "Local draft";
    await ui.nodes.get("update-app").listeners.click();
    assert.equal(ui.navigations.length, 0);
    assert.equal(ui.nodes.get("shared-url").value, "Local draft");
    assert.equal(JSON.parse(ui.nodes.get("received-data").textContent).text, "Local receipt");
    assert.equal(ui.nodes.get("hosted-update-recovery").hidden, false);
    assert.equal(ui.nodes.get("update-app").disabled, false);
  }
  const html = readFileSync(path.join(base, "index.html"), "utf8");
  assert.match(html, /id="hosted-update-recovery"[^>]+hidden><a href="https:\/\/johnrigler\.github\.io\/mogwai\/app\/" target="_blank" rel="noopener noreferrer"/);
});
test("a working local update stays on the local origin", async () => {
  const ui = controller(null, {origin: "http://localhost:39692", fetch: async () => ({ok: true})});
  await ui.nodes.get("update-app").listeners.click();
  assert.equal(new URL(ui.navigations[0]).origin, "http://localhost:39692");
  assert.equal(ui.nodes.get("hosted-update-recovery").hidden, true);
});
test("existing default Chisel settings receive the fresh compatible page without replacing custom hosts", () => {
  const old = controller(null, {storage: [["mogwai.chisel-url.v1", "https://johnrigler.github.io/chisel/"]]});
  assert.equal(old.nodes.get("chisel-url").value, "https://johnrigler.github.io/chisel/?v=2.8.14");
  assert.equal(controller(null, {storage: [["mogwai.chisel-url.v1", "https://johnrigler.github.io/chisel/?v=2.8.13"]]}).nodes.get("chisel-url").value, "https://johnrigler.github.io/chisel/?v=2.8.14");
  assert.equal(controller(null, {storage: [["mogwai.chisel-url.v1", "https://johnrigler.github.io/chisel/?v=2.8.12"]]}).nodes.get("chisel-url").value, "https://johnrigler.github.io/chisel/?v=2.8.14");
  assert.equal(controller(null, {storage: [["mogwai.chisel-url.v1", "https://johnrigler.github.io/chisel/?v=2.8.11"]]}).nodes.get("chisel-url").value, "https://johnrigler.github.io/chisel/?v=2.8.14");
  const custom = "https://local.example/chisel/?coin=ltc";
  assert.equal(controller(null, {storage: [["mogwai.chisel-url.v1", custom]]}).nodes.get("chisel-url").value, custom);
});
test("install stays available for a browser prompt or installation instructions", async () => {
  const ui = controller(null);
  await ui.nodes.get("install").listeners.click();
  assert.equal(ui.nodes.get("install-help").open, true);
  assert.match(ui.nodes.get("install-status").textContent, /Update app/);
  let prompted = 0;
  ui.events.beforeinstallprompt({preventDefault() {}, async prompt() {prompted++;}, userChoice: Promise.resolve({outcome: "accepted"})});
  await ui.nodes.get("install").listeners.click();
  assert.equal(prompted, 1);
  ui.events.appinstalled();
  assert.equal(ui.nodes.get("install").hidden, false);
  assert.equal(ui.nodes.get("install").disabled, false);
});

function worker() {
  const listeners = {}, calls = [], scope = "https://example.test/mogwai/app/";
  const self = {registration: {scope}, addEventListener(name, handler) {listeners[name] = handler;}, skipWaiting() {}, clients: {claim() {}}};
  const caches = {open: async () => ({addAll: async paths => calls.push(...paths), match: async () => new Response("offline shell"), put: async () => {}}), keys: async () => []};
  vm.runInNewContext(readFileSync(path.join(base, "sw.js"), "utf8"), {self, caches, URL, Request, Response, TextEncoder, fetch: async () => {throw Error("offline");}});
  return {listeners, calls, scope};
}
test("the installed POST share receiver redirects locally without forwarding shared content to a server", async () => {
  const w = worker(); let response;
  const request = new Request(w.scope + "share", {method: "POST", body: new URLSearchParams({text: short, title: "A video"})});
  w.listeners.fetch({request, respondWith(value) {response = value;}});
  const result = await response;
  assert.equal(result.status, 303);
  const url = new URL(result.headers.get("location"));
  assert.equal(url.origin + url.pathname, w.scope);
  assert.equal(url.search, "");
  const share = JSON.parse(new URLSearchParams(url.hash.slice(1)).get("share"));
  assert.equal(share.text, short); assert.equal(share.title, "A video");
});
test("POST shares retain duplicate and unknown fields plus unexpected file metadata for inspection", async () => {
  const w = worker(); let response;
  const body = new FormData();
  body.append("text", "First note"); body.append("text", "Second note"); body.append("custom", "An extra field");
  body.append("attachment", new Blob(["SYNTHETIC FILE BYTES"], {type: "text/plain"}), "example.txt");
  w.listeners.fetch({request: new Request(w.scope + "share", {method: "POST", body}), respondWith(value) {response = value;}});
  const redirect = new URL((await response).headers.get("location"));
  const share = JSON.parse(new URLSearchParams(redirect.hash.slice(1)).get("share"));
  assert.equal(share.text, "First note");
  assert.deepEqual(share.additional_fields, [{name: "text", value: "Second note"}, {name: "custom", value: "An extra field"}, {name: "attachment", file: {name: "example.txt", type: "text/plain", size: 20}}]);
  assert.equal(redirect.href.includes("SYNTHETIC FILE BYTES"), false);
  assert.equal(redirect.search, "");
});
test("the worker caches the installable shell and leaves unrelated pages untouched", async () => {
  const w = worker(); let installed;
  w.listeners.install({waitUntil(value) {installed = value;}}); await installed;
  for (const request of w.calls) {
    assert.equal(request.cache, "reload");
    const actual=new URL(request.url).pathname;
    const name=actual.startsWith(new URL(w.scope).pathname)?actual.slice(new URL(w.scope).pathname.length):"../tools/recast/storage.js";
    assert.ok(existsSync(path.join(base,name)),name);
  }
  let response;
  w.listeners.fetch({request: new Request(w.scope), respondWith(value) {response = value;}});
  assert.equal(await (await response).text(), "offline shell");
  w.listeners.fetch({request: new Request("https://example.test/chisel/"), respondWith() {assert.fail("Worker intercepted Chisel");}});
  const manifest = JSON.parse(readFileSync(path.join(base, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.share_target.method, "POST"); assert.equal(manifest.scope, "./");
  for (const size of [192, 512]) {
    const png = readFileSync(path.join(base, "icon-" + size + ".png"));
    assert.equal(png.readUInt32BE(16), size); assert.equal(png.readUInt32BE(20), size);
  }
});

test("only explicit Chisel records auto-forward after original receipt is saved",()=>{
  const record={schema:"chisel-shared-record-v1",opReturnText:"Hello"};
  const shared={text:JSON.stringify(record)};
  const custom="https://gateway.example/ipfs/bafyfixture/index.html";
  const ui=controller(shared,{storage:[["mogwai.chisel-url.v1",custom]]});
  assert.equal(ui.navigations.length,1);
  assert.equal(new URL(ui.navigations[0]).pathname,"/ipfs/bafyfixture/index.html");
  assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields,shared);
  const portal="https://johnrigler.github.io/chisel/?mode=portal&coin=mvc&txid="+"f".repeat(64)+"&data=https://evil.test";
  const link=controller({url:portal});
  assert.equal(new URL(link.navigations[0]).searchParams.has("data"),false);
  assert.equal(new URL(link.navigations[0]).searchParams.get("mode"),"portal");
  const exact=new URL("https://johnrigler.github.io/chisel/?mode=portal&coin=mvc&txid="+"f".repeat(64)+"&block=203803&year=2026");
  const raw="https://raw.githubusercontent.com/johnrigler/chisel_2026/main/mvc/203/203803/"+"f".repeat(64)+".tx";
  exact.searchParams.set("data",raw);
  assert.equal(new URL(controller({url:exact.href}).navigations[0]).searchParams.get("data"),raw);
  assert.equal(new URLSearchParams(new URL(controller({text:"#chisel requested note"}).navigations[0]).hash.slice(1)).get("opreturn"),"requested note");

  assert.equal(C.defaultAction(C.describe({url:short})),null);
  assert.equal(C.explicitChisel({url:portal.replace("johnrigler.github.io","johnrigler.github.io.attacker.test")},custom),null);
  assert.equal(controller(shared,{review:true}).navigations.length,0);
  assert.equal(controller(shared,{noStorage:true}).navigations.length,0);
  const bad=controller(shared,{storage:[["mogwai.chisel-url.v1","javascript:alert(1)"]]});
  assert.equal(bad.navigations.length,0);
  assert.deepEqual(JSON.parse(bad.storage.get("mogwai.share-inbox.v1"))[0].fields,shared);
});
test("oversized OP_RETURN text and unsupported share fields still persist; deleting inbox record is explicit",()=>{
  const shared={text:"x".repeat(1200),url:"unknown:example",additional_fields:[{name:"one",value:"private"}]};
  const ui=controller(shared);
  assert.equal(ui.navigations.length,0);
  assert.equal(ui.nodes.get("open-chisel").disabled,true);
  assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields,shared);
  const again=controller(null,{storage:[...ui.storage]});
  again.nodes.get("inbox-open").listeners.click();
  assert.deepEqual(JSON.parse(again.nodes.get("received-data").textContent),shared);
  again.nodes.get("inbox-remove").listeners.click();
  assert.equal(JSON.parse(again.storage.get("mogwai.share-inbox.v1")).length,0);
});
test("Write to Daisy sends only explicitly selected receipt to authenticated registered annual root",async()=>{
  const calls=[],shared={text:"private synthetic note",custom:"retain exact field"};
  const ui=controller(shared,{fetch:async(url,opts)=>{
    calls.push([url,opts]);
    if(url.endsWith("/v1/health"))return {ok:true,json:async()=>({ok:true,service:"fileproxy",version:1,roots:["daisy"+new Date().getUTCFullYear()]})};
    return {ok:true,json:async()=>({ok:true})};
  }});
  assert.equal(calls.length,0);
  const token=ui.nodes.get("daisy-proxy-token");token.value="synthetic-write-token";
  ui.nodes.get("daisy-proxy-url").value="http://127.0.0.1:7799/";
  await ui.nodes.get("daisy-proxy-write").listeners.click();
  assert.equal(calls.length,2);
  assert.equal(calls[1][0],"http://127.0.0.1:7799/v1/put");
  const body=JSON.parse(calls[1][1].body);
  assert.match(body.path,/^\d{2}\/mogwai\/inbox\/share-.*\.json$/);
  assert.equal(body.overwrite,false);
  assert.deepEqual(JSON.parse(body.text).fields,shared);
  assert.equal(calls[1][1].headers["X-FileProxy-Token"],"synthetic-write-token");
  assert.equal(token.value,"");
  assert.match(ui.nodes.get("daisy-write-status").textContent,/Not committed to GitHub/);
  assert.equal(JSON.parse(ui.storage.get("mogwai.share-inbox.v1")).length,1);
});

test("private Daisy queue sends only selected receipt and never reports it published",async()=>{
  const calls=[],shared={text:"synthetic receipt"};
  const ui=controller(shared,{fetch:async(url,opts)=>{
    calls.push([url,opts]);
    if(url.endsWith("/v1/health"))return {ok:true,json:async()=>({ok:true,service:"fileproxy",version:1,roots:[],capabilities:{mogwaiShareInbox:true}})};
    const item=JSON.parse(opts.body), t=new Date(item.receivedAt);
    const stamp=item.receivedAt.replace(/[-:.]/g,""), day=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth(),t.getUTCDate()));
    day.setUTCDate(day.getUTCDate()+4-(day.getUTCDay()||7));
    const year=day.getUTCFullYear(), week=String(Math.ceil(((day-Date.UTC(year,0,1))/86400000+1)/7)).padStart(2,"0");
    return {ok:true,json:async()=>({ok:true,status:"queued",receiptId:item.id,archiveYear:year,archivePath:week+"/mogwai/inbox/share-"+stamp+"-"+item.id+".json",sha256:"a".repeat(64)})};
  }});
  assert.equal(calls.length,0);
  ui.nodes.get("daisy-proxy-token").value="synthetic-write-token";
  ui.nodes.get("daisy-proxy-url").value="https://rigler.org/fileproxy/";
  await ui.nodes.get("daisy-proxy-write").listeners.click();
  assert.equal(calls.length,2);
  assert.equal(calls[1][0],"https://rigler.org/fileproxy/v1/mogwai-share");
  assert.deepEqual(JSON.parse(calls[1][1].body),JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0]);
  assert.equal(calls[0][1].headers,undefined);
  assert.equal(calls[1][1].redirect,"error");
  assert.match(ui.nodes.get("daisy-write-status").textContent,/Queued.*Not yet confirmed on GitHub/);
  assert.equal(ui.nodes.get("daisy-proxy-token").value,"");
});
test("remote legacy FileProxy root is not used for a private receipt",async()=>{
 const calls=[],ui=controller({text:"synthetic"},{fetch:async(url,opts)=>{calls.push(url);return {ok:true,json:async()=>({ok:true,service:"fileproxy",version:1,roots:["daisy2026"]})};}});
 ui.nodes.get("daisy-proxy-token").value="fixture";
 ui.nodes.get("daisy-proxy-url").value="https://rigler.org/fileproxy/";
 await ui.nodes.get("daisy-proxy-write").listeners.click();
 assert.equal(calls.length,1);
 assert.match(ui.nodes.get("daisy-write-status").textContent,/does not advertise the private Daisy inbox/);
 assert.equal(JSON.parse(ui.storage.get("mogwai.share-inbox.v1")).length,1);
});

const savedTokenKey="mogwai.share-token.v1";
const endpoint="https://rigler.org/fileproxy/";
const credentialFixture="synthetic-share-token-for-tests";
function queuedProxy(calls, {fail=false, capability=true}={}) {
  return async (url,opts={}) => {
    calls.push([url,opts]);
    if(url.endsWith("/v1/health"))return {ok:true,json:async()=>({ok:true,service:"fileproxy",version:1,roots:[],capabilities:{mogwaiShareInbox:capability}})};
    if(fail)return {ok:false,status:403,json:async()=>({ok:false,error:"Denied"})};
    const item=JSON.parse(opts.body),t=new Date(item.receivedAt),stamp=item.receivedAt.replace(/[-:.]/g,"");
    const day=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth(),t.getUTCDate()));
    day.setUTCDate(day.getUTCDate()+4-(day.getUTCDay()||7));
    const year=day.getUTCFullYear(),week=String(Math.ceil(((day-Date.UTC(year,0,1))/86400000+1)/7)).padStart(2,"0");
    return {ok:true,json:async()=>({ok:true,status:"queued",receiptId:item.id,archiveYear:year,archivePath:week+"/mogwai/inbox/share-"+stamp+"-"+item.id+".json",sha256:"b".repeat(64)})};
  };
}
function setDaisyURL(ui,url=endpoint) {
  const field=ui.nodes.get("daisy-proxy-url");field.value=url;field.listeners.change();
}
test("remember is opt-in, stores only after a private queue receipt and reuses without filling password",async()=>{
  const calls=[],ui=controller({text:"synthetic private link"},{fetch:queuedProxy(calls)});
  setDaisyURL(ui);
  const checkbox=ui.nodes.get("daisy-remember-token"),field=ui.nodes.get("daisy-proxy-token");
  assert.equal(checkbox.checked,false);
  checkbox.checked=true;checkbox.listeners.change();field.value=credentialFixture;
  assert.equal(ui.storage.has(savedTokenKey),false);
  await ui.nodes.get("daisy-proxy-write").listeners.click();
  assert.equal(JSON.parse(ui.storage.get(savedTokenKey)).token,credentialFixture);
  assert.equal(field.value,"");
  assert.equal(JSON.stringify(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))).includes(credentialFixture),false);
  assert.match(ui.nodes.get("daisy-token-status").textContent,/Token remembered/);
  const freshCalls=[],fresh=controller(null,{storage:[...ui.storage],fetch:queuedProxy(freshCalls)});
  setDaisyURL(fresh,"https://rigler.org/fileproxy");
  assert.equal(fresh.nodes.get("daisy-proxy-token").value,"");
  assert.equal(fresh.nodes.get("daisy-remember-token").checked,true);
  await fresh.nodes.get("daisy-proxy-write").listeners.click();
  assert.equal(freshCalls.length,2);
  assert.equal(freshCalls[1][1].headers["X-FileProxy-Token"],credentialFixture);
  assert.equal(freshCalls[1][0],"https://rigler.org/fileproxy/v1/mogwai-share");
  fresh.nodes.get("daisy-forget-token").listeners.click();
  assert.equal(fresh.storage.has(savedTokenKey),false);
  assert.equal(fresh.nodes.get("daisy-remember-token").checked,false);
  assert.equal(fresh.nodes.get("daisy-proxy-token").value,"");
});
test("a remembered credential never follows a changed host or endpoint path",async()=>{
  const calls=[],ui=controller({text:"synthetic"},{storage:[[savedTokenKey,JSON.stringify({base:"https://rigler.org/fileproxy",token:credentialFixture})]],fetch:queuedProxy(calls)});
  for(const url of ["https://rigler.org/different/","https://another.test/fileproxy/","http://127.0.0.1:7799/"]){
    setDaisyURL(ui,url);
    assert.equal(ui.nodes.get("daisy-remember-token").checked,false);
    assert.equal(ui.nodes.get("daisy-proxy-token").value,"");
    await ui.nodes.get("daisy-proxy-write").listeners.click();
    assert.equal(calls.length,0);
  }
  setDaisyURL(ui);
  assert.equal(ui.nodes.get("daisy-remember-token").checked,true);
  ui.nodes.get("daisy-remember-token").checked=false;ui.nodes.get("daisy-remember-token").listeners.change();
  assert.equal(ui.storage.has(savedTokenKey),false);
});
test("failed or non-opted-in writes never remember credentials",async()=>{
  for(const [remember,fail] of [[true,true],[false,false]]){
    const calls=[],ui=controller({text:"synthetic"},{fetch:queuedProxy(calls,{fail})});
    setDaisyURL(ui);ui.nodes.get("daisy-remember-token").checked=remember;
    ui.nodes.get("daisy-proxy-token").value=credentialFixture;
    await ui.nodes.get("daisy-proxy-write").listeners.click();
    assert.equal(ui.storage.has(savedTokenKey),false);
    assert.equal(ui.nodes.get("daisy-proxy-token").value,"");
  }
});
test("remembered token fails closed if server stops advertising private inbox",async()=>{
  const calls=[],ui=controller({text:"synthetic"},{storage:[[savedTokenKey,JSON.stringify({base:"https://rigler.org/fileproxy",token:credentialFixture})]],fetch:queuedProxy(calls,{capability:false})});
  setDaisyURL(ui);
  await ui.nodes.get("daisy-proxy-write").listeners.click();
  assert.equal(calls.length,1);
  assert.equal(calls[0][1].headers,undefined);
  assert.match(ui.nodes.get("daisy-write-status").textContent,/does not advertise the private Daisy inbox/);
});

test('Mogwai uses the shared Chisel identity client and fixed local signer entry point',()=>{
 const html=readFileSync(path.join(__dirname,'../app/index.html'),'utf8');
 assert.match(html,/src="\.\.\/\.\.\/chisel\/js\/chisel\.identity-session\.js\?rev=/);
 assert.match(html,/data-chisel-client-identity aria-label="Shared Chisel identity"/);
 assert.match(html,/href="https:\/\/johnrigler\.github\.io\/chisel\/identity\.html\?mogwaiSession=1"/);
 assert.match(html,/data-identity-clear hidden>Sign out/);
 assert.doesNotMatch(html,/id="(?:seed|wif|privateKey)"|name="(?:seed|wif|privateKey)"/i);
});

// The shared Chisel library uses the global CHISEL constructor. A lexical
// storage-key name would shadow it and break the verifier when loaded later.
test("Mogwai does not shadow the Chisel global",()=>{
  assert.doesNotMatch(app,/\b(?:const|let|var)\s+CHISEL\b/);
  assert.match(app,/const CHISEL_URL_KEY = "mogwai.chisel-url.v1"/);
});


test("Bada's encoded share_url retains GitHub query, fragment and full original value", () => {
  const url = "https://github.com/example/repo/issues?q=a+b&state=open#discussion";
  for (const options of [
    {search: "?mode=send&share_url=" + encodeURIComponent(url)},
    {search: "?mode=send", hash: "#share_url=" + encodeURIComponent(url)}
  ]) {
    const ui = controller(null, {...options, fetch: () => assert.fail("No upload during intake")});
    assert.equal(ui.nodes.get("shared-url").value, url);
    assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields, {share_url: url});
    assert.equal(ui.navigations.length, 0);
    assert.deepEqual(ui.history[0], [null, "", "/mogwai/app/"]);
    ui.events.hashchange();
    assert.equal(JSON.parse(ui.storage.get("mogwai.share-inbox.v1")).length, 1);
  }
});
test("Bada YouTube links become a compact draft but original share_url is saved", () => {
  const url = "https://www.youtube.com/watch?v=" + id + "&t=1m30s&si=fixture";
  const ui = controller(null, {search: "?mode=send&share_url=" + encodeURIComponent(url), fetch: () => assert.fail("No upload during intake")});
  assert.equal(ui.nodes.get("shared-url").value, short + "?t=90");
  assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields, {share_url: url});
  assert.equal(ui.navigations.length, 0);
});
test("literal nested URL receives its query and fragment, including a literal plus", () => {
  const url = "https://example.test/path?q=a+b&x=2#review=1";
  const ui = controller(null, {search: "?mode=send&share_url=" + url.split("#")[0], hash: "#review=1"});
  assert.equal(ui.nodes.get("shared-url").value, url);
  assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields, {share_url: url});
  assert.equal(ui.navigations.length, 0);
  const raw = controller(null, {search: "?mode=send&" + url.split("#")[0], hash: "#review=1"});
  assert.deepEqual(JSON.parse(raw.storage.get("mogwai.share-inbox.v1"))[0].fields, {share_url: url});
});
test("unknown, duplicate and malformed incoming data survives without automatic forwarding", () => {
  const search = "?mode=send&alien=%FF&alien=second&custom=%3Cscript%3E";
  const ui = controller(null, {search, session: [["mogwai.shared-link.v1", short]], fetch: () => assert.fail("Unexpected upload")});
  const fields = JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields;
  assert.deepEqual(fields.additional_fields, [{name:"alien",value:"�"}, {name:"alien",value:"second"}, {name:"custom",value:"<script>"}]);
  assert.equal(fields.raw_query, search);
  assert.equal(ui.nodes.get("shared-url").value, "");
  assert.equal(ui.nodes.get("open-chisel").disabled, true);
  assert.equal(ui.navigations.length, 0);
  const malformed = "{broken " + "x".repeat(3500);
  const malformedUI = controller(null,{hash:"#share=" + encodeURIComponent(malformed)});
  assert.deepEqual(JSON.parse(malformedUI.storage.get("mogwai.share-inbox.v1"))[0].fields, {unparsed: malformed, preview_truncated: false});
  const unsafe = controller(null,{search:"?mode=send&share_url=" + encodeURIComponent("javascript:alert(1)")});
  assert.equal(unsafe.navigations.length,0);
  assert.equal(unsafe.nodes.get("open-chisel").disabled,true);
  assert.equal(JSON.parse(unsafe.storage.get("mogwai.share-inbox.v1"))[0].fields.share_url,"javascript:alert(1)");
  const blocked = controller(null,{search:"?mode=send&share_url=" + encodeURIComponent("https://example.test/"), noStorage:true});
  assert.equal(blocked.history.length,0);
  assert.equal(blocked.navigations.length,0);
});
test("deployed root redirect preserves Bada query and fragment to the fixed app path", () => {
  const workflow = readFileSync(path.join(__dirname,"../.github/workflows/mogwai-pages.yml"), "utf8");
  const script = /<script>([^<]+)<\/script><a href="app\/">/.exec(workflow)[1];
  const incoming = new URL("https://johnrigler.github.io/mogwai/?mode=send&share_url=" + encodeURIComponent("https://github.com/example/repo?x=1&y=2#readme") + "#custom=fixture");
  let redirected;
  vm.runInNewContext(script, {location:{search:incoming.search,hash:incoming.hash,replace(value){redirected=new URL(value,incoming.href);}}});
  assert.equal(redirected.origin,incoming.origin);
  assert.equal(redirected.pathname,"/mogwai/app/");
  assert.equal(redirected.search,incoming.search);
  assert.equal(redirected.hash,incoming.hash);
});
test("Bada receipt can be explicitly submitted remotely without local Termux", async () => {
  const calls=[], url="https://github.com/example/repo?x=1#readme";
  const ui=controller(null,{search:"?mode=send&share_url="+encodeURIComponent(url),fetch:queuedProxy(calls)});
  assert.equal(calls.length,0);
  ui.nodes.get("daisy-proxy-token").value=credentialFixture;
  ui.nodes.get("daisy-proxy-url").value=endpoint;
  await ui.nodes.get("daisy-proxy-write").listeners.click();
  assert.equal(calls.length,2);
  assert.equal(calls[1][0],endpoint+"v1/mogwai-share");
  assert.deepEqual(JSON.parse(calls[1][1].body).fields,{share_url:url});
  assert.match(ui.nodes.get("daisy-write-status").textContent,/Queued.*Not yet confirmed on GitHub/);
});


test("oversized malformed share keeps its complete incoming URL for recovery", () => {
  const raw="{broken " + "x".repeat(71000);
  const ui=controller(null,{hash:"#share="+encodeURIComponent(raw)});
  assert.equal(ui.history.length,0);
  assert.equal(ui.navigations.length,0);
  assert.equal(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields.preview_truncated,true);
});


test("manual review preserves terminal punctuation in explicit Bada URL", () => {
  const url="https://example.test/path;";
  const ui=controller(null,{search:"?mode=send&share_url="+encodeURIComponent(url)});
  assert.equal(ui.nodes.get("shared-url").value,url);
  assert.equal(JSON.parse(ui.nodes.get("portal-data").textContent).ledger.opReturnText,url);
});


test("legacy nested Bada receipt renders the normalized video but preserves every original field",()=>{
  const original={schema:"mogwai-share-v1",fields:{share_url:"https://youtube.com/watch?v="+id+"&t=20s&si=fixture",other:["original"]}};
  const ui=controller(original,{fetch:()=>assert.fail("Automatic intake must remain local")});
  assert.equal(ui.nodes.get("shared-url").value,short+"?t=20");
  assert.match(ui.nodes.get("detected").textContent,/YouTube video/);
  assert.deepEqual(JSON.parse(ui.storage.get("mogwai.share-inbox.v1"))[0].fields,original);
  assert.match(ui.nodes.get("inbox-select").children[0].textContent,/YouTube video/);
  assert.equal(ui.navigations.length,0);
  const reopened=controller(null,{storage:[...ui.storage]});
  reopened.nodes.get("inbox-open").listeners.click();
  assert.equal(reopened.nodes.get("shared-url").value,short+"?t=20");
  assert.deepEqual(JSON.parse(reopened.nodes.get("received-data").textContent),original);
});

test("prominent Daisy action saves current draft, opens advanced instead of submitting without credentials",async()=>{
  let calls=0;
  const ui=controller(null,{fetch:async()=>{calls++;throw Error("Unexpected");}});
  ui.nodes.get("shared-url").value="Current note";
  ui.nodes.get("shared-url").listeners.input();
  await ui.nodes.get("send-daisy").listeners.click();
  assert.equal(calls,0);
  assert.equal(ui.nodes.get("daisy-write-panel").open,true);
  assert.match(ui.nodes.get("share-remote-status").textContent,/dedicated share token/);
  const rows=JSON.parse(ui.storage.get("mogwai.share-inbox.v1"));
  assert.equal(rows.length,1);assert.deepEqual(rows[0].fields,{text:"Current note"});
  await ui.nodes.get("send-daisy").listeners.click();
  assert.equal(JSON.parse(ui.storage.get("mogwai.share-inbox.v1")).length,1);
});

test("queue, retry, blocked and verified private publication stay distinct; original bytes are unchanged",async()=>{
  const calls=[],statuses=["retrying","blocked","published"];
  let queuedItem,archivePath;
  const fetch=async(url,options={})=>{
    calls.push([url,options]);
    if(url.endsWith("/v1/mogwai-share/status")){
      const body=JSON.parse(options.body),state=statuses.shift();
      assert.deepEqual(body,{id:queuedItem.id,receiptProof:"b".repeat(64)});
      assert.equal(options.headers["X-FileProxy-Token"],credentialFixture);
      assert.equal(options.redirect,"error");assert.equal(options.credentials,"omit");
      assert.equal(url,"https://rigler.org/fileproxy/v1/mogwai-share/status");
      return {ok:true,json:async()=>({ok:true,status:state,...(state==="published"?{archivePath,commit:"c".repeat(40)}:{})})};
    }
    const result=await queuedProxy([])(url,options);
    if(url.endsWith("/v1/mogwai-share")){
      queuedItem=JSON.parse(options.body);
      archivePath=(await result.json()).archivePath;
    }
    return result;
  };
  const ui=controller({share_url:"https://example.test/item"},{fetch});
  setDaisyURL(ui);
  ui.nodes.get("daisy-remember-token").checked=true;
  ui.nodes.get("daisy-proxy-token").value=credentialFixture;
  const original=ui.storage.get("mogwai.share-inbox.v1");
  await ui.nodes.get("send-daisy").listeners.click();
  assert.equal(ui.storage.get("mogwai.share-inbox.v1"),original);
  assert.match(ui.nodes.get("share-remote-status").textContent,/Queued.*Not yet confirmed/);
  assert.equal(ui.nodes.get("share-confirmed-link").hidden,true);
  assert.equal(ui.nodes.get("share-check-status").hidden,false);
  await ui.nodes.get("share-check-status").listeners.click();
  assert.match(ui.nodes.get("share-remote-status").textContent,/retrying/);
  assert.equal(ui.nodes.get("share-confirmed-link").hidden,true);
  await ui.nodes.get("share-check-status").listeners.click();
  assert.match(ui.nodes.get("share-remote-status").textContent,/blocked/);
  assert.equal(ui.nodes.get("share-confirmed-link").hidden,true);
  await ui.nodes.get("share-check-status").listeners.click();
  assert.match(ui.nodes.get("share-remote-status").textContent,/GitHub commit confirmed/);
  const link=ui.nodes.get("share-confirmed-link");
  assert.equal(link.hidden,false);assert.match(link.href,/^https:\/\/github.com\/johnrigler\/daisy_\d{4}\/blob\/c{40}\/\d{2}\/mogwai\/inbox\/share-/);
  assert.equal(ui.storage.get("mogwai.share-inbox.v1"),original);
  assert.equal(ui.storage.get("mogwai.share-remote-status.v1").includes(credentialFixture),false);
  const restored=controller(null,{storage:[...ui.storage],session:[...ui.session],fetch:()=>assert.fail("Restore may not submit")});
  assert.match(restored.nodes.get("share-remote-status").textContent,/GitHub commit confirmed/);
  assert.equal(restored.nodes.get("share-confirmed-link").href,link.href);
  const count=calls.length;
  await ui.nodes.get("send-daisy").listeners.click();
  assert.equal(calls.length,count);
});

test("wrong publication path or URL cannot become confirmed; no proof sent to a different host",async()=>{
  const calls=[],mock=queuedProxy([]);
  let response={};
  const ui=controller({text:"Safe fixture"},{fetch:async(url,options)=>{
    calls.push(url);
    if(url.endsWith("/status"))return {ok:true,json:async()=>({ok:true,status:"published",...response})};
    return mock(url,options);
  }});
  setDaisyURL(ui);ui.nodes.get("daisy-remember-token").checked=true;ui.nodes.get("daisy-proxy-token").value=credentialFixture;
  await ui.nodes.get("send-daisy").listeners.click();
  response={archivePath:"../wrong",commit:"a".repeat(40),url:"https://attacker.test/"};
  await ui.nodes.get("share-check-status").listeners.click();
  assert.match(ui.nodes.get("share-remote-status").textContent,/did not match/);
  assert.equal(ui.nodes.get("share-confirmed-link").hidden,true);
  const count=calls.length;
  setDaisyURL(ui,"https://another.test/fileproxy");ui.nodes.get("daisy-proxy-token").value=credentialFixture;
  await ui.nodes.get("share-check-status").listeners.click();
  assert.equal(calls.length,count);
  assert.match(ui.nodes.get("share-remote-status").textContent,/only for the configured rigler.org/);
});

test("enrolled owner can send and check Daisy from the prominent button without a token",async()=>{
  const calls=[],signs=[];
  let queued,place;
  const shareAuth={authorization:async(base,operation,body)=>{assert.equal(base,"https://rigler.org/fileproxy");signs.push([operation,JSON.parse(body)]);return "MSIE synthetic-signed-header";}};
  const ui=controller({text:"signed fixture"},{shareAuth,fetch:async(url,options={})=>{
    calls.push(url);
    if(url.endsWith("/v1/health"))return {ok:true,json:async()=>({ok:true,service:"fileproxy",version:1,capabilities:{mogwaiSignedShare:true}})};
    assert.equal(options.headers.Authorization,"MSIE synthetic-signed-header");assert.equal(options.headers["X-FileProxy-Token"],undefined);
    if(url.endsWith("/v1/mogwai-share/status")){
      assert.equal(JSON.parse(options.body).id,queued.id);
      return {ok:true,json:async()=>({ok:true,status:"published",archivePath:place,commit:"d".repeat(40)})};
    }
    queued=JSON.parse(options.body);
    const date=new Date(queued.receivedAt);const thurs=new Date(date);thurs.setUTCDate(thurs.getUTCDate()+4-(thurs.getUTCDay()||7));
    const year=thurs.getUTCFullYear(),week=Math.ceil(((thurs-Date.UTC(year,0,1))/86400000+1)/7);
    place=String(week).padStart(2,"0")+"/mogwai/inbox/share-"+queued.receivedAt.replace(/[-:.]/g,"")+"-"+queued.id+".json";
    return {ok:true,json:async()=>({ok:true,status:"queued",receiptId:queued.id,archiveYear:year,archivePath:place,sha256:"b".repeat(64)})};
  }});
  setDaisyURL(ui);
  await ui.nodes.get("send-daisy").listeners.click();
  assert.equal(ui.nodes.get("daisy-write-panel").open,undefined);
  assert.equal(ui.nodes.get("daisy-proxy-token").value,"");
  assert.match(ui.nodes.get("share-remote-status").textContent,/Queued/);
  await ui.nodes.get("share-check-status").listeners.click();
  assert.match(ui.nodes.get("share-remote-status").textContent,/GitHub commit confirmed/);
  assert.deepEqual(signs.map(x=>x[0]),["submit","status"]);
  assert.equal(JSON.parse(ui.storage.get("mogwai.share-inbox.v1")).length,1);
});
