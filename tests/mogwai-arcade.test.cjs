const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const vm = require("node:vm");
const read = path => readFileSync(require("node:path").join(__dirname, "..", path), "utf8");
const page = read("app/tools/arcade/index.html");
const source = read("app/tools/arcade/arcade.js");

function screen(data, online = true) {
  const element = () => ({
    children: [], append(child) { this.children.push(child); },
    insertCell() { const cell = element(); this.append(cell); return cell; }
  });
  const body = {replaceChildren(...rows) { this.rows = rows; }};
  const table = {hidden: true, querySelector: () => body};
  const status = {}, button = {addEventListener(_, fn) {this.click = fn;}};
  const map = {hidden: true, removeAttribute(name) {delete this[name];}};
  const document = {getElementById: id => ({refresh: button, map, feed: status})[id],
    querySelector: () => table, createElement: element};
  const requests = [];
  vm.runInNewContext(source, {document, navigator: {onLine: online}, AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      requests.push({url, options});
      return {ok: !!data, json: async () => data};
    }});
  return {status, table, body, button, map, requests, setData: next => {data = next;}};
}
const snapshot = {updated: 1798309957, arcades_online: 23, chains: [
  {chain: "DigiByte", height: 24805443, arcades: 9, inscriptions: 4707},
  {chain: "Dogecoin testnet", height: null, arcades: 1}
]};

test("the snapshot is anonymous, keeps unknown heights distinct from zero and shows its source time", async () => {
  const ui = screen(snapshot);
  await new Promise(setImmediate);
  assert.equal(ui.requests[0].url, "https://arcade-nodes.com/live/stats.json");
  assert.equal(ui.requests[0].options.credentials, "omit");
  assert.equal(ui.requests[0].options.referrerPolicy, "no-referrer");
  assert.equal(ui.table.hidden, false);
  assert.equal(ui.status.textContent, "23 nodes online · 2 chains · " + new Date(snapshot.updated * 1000).toLocaleString());
  const [dgb, doge] = ui.body.rows;
  assert.equal(dgb.children[0].textContent, "DigiByte");
  assert.equal(dgb.children[0].children[0].textContent, (4707).toLocaleString() + " inscriptions");
  assert.equal(dgb.children[1].textContent, (24805443).toLocaleString());
  assert.equal(doge.children[1].textContent, "—");
  assert.equal(doge.children[0].children.length, 0);
});

test("a failed first load leaves the map available and retry works", async () => {
  const ui = screen(null);
  await new Promise(setImmediate);
  assert.equal(ui.table.hidden, true);
  assert.equal(ui.map.hidden, false);
  assert.equal(ui.map.src, "https://arcade-nodes.com/network.html#@arcade_v1");
  assert.ok(page.includes('sandbox="allow-scripts allow-same-origin"'));
  assert.ok(page.includes('referrerpolicy="no-referrer"'));
  assert.ok(page.includes('href="https://arcade-nodes.com/network.html#@arcade_v1" target="_blank" rel="noopener noreferrer"'));
  ui.setData(snapshot);
  await ui.button.click();
  assert.equal(ui.table.hidden, false);
  assert.equal(ui.button.disabled, false);
  assert.equal(ui.map.hidden, true);
  assert.equal(ui.map.src, undefined);
});

test("offline does not try to display an empty frame", async () => {
  const ui = screen(null, false);
  await new Promise(setImmediate);
  assert.equal(ui.map.hidden, true);
  assert.match(ui.status.textContent, /Offline/);
});

test("a malformed refresh preserves the last complete snapshot and labels it", async () => {
  const ui = screen(snapshot);
  await new Promise(setImmediate);
  const old = ui.body.rows;
  ui.setData({...snapshot, chains: [snapshot.chains[0], null]});
  await ui.button.click();
  assert.equal(ui.body.rows, old);
  assert.match(ui.status.textContent, /^Refresh failed. Last snapshot:/);
  assert.equal(ui.button.disabled, false);
});

test("the offline shell and Pages include the screen, not a cached network response", () => {
  const sw = read("app/sw.js"), pages = read(".github/workflows/mogwai-pages.yml");
  for (const path of ["tools/arcade/", "tools/arcade/index.html", "tools/arcade/arcade.js"])
    assert.ok(sw.includes('"'+path+'"'));
  for (const path of ["tools/arcade/index.html", "tools/arcade/arcade.js"])
    assert.ok(pages.includes("app/"+path));
  assert.ok(!sw.includes("arcade-nodes.com"));
});
