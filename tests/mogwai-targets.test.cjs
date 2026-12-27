const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const context = vm.createContext({URL, AbortController, setTimeout, clearTimeout});
vm.runInContext(fs.readFileSync(path.join(__dirname,"../app/targets.js"),"utf8"),context);
const T=context.MogwaiTargets;
test("target endpoints allow only HTTPS or loopback HTTP, without credentials",()=>{
  for(const url of ["http://localhost:7788","http://127.0.0.1:7788","http://[::1]:7788","https://example.test/lantern"]) assert(T.endpoint(url).endsWith("/"));
  for(const url of ["http://example.test","http://localhost.example.test","https://user:pass@example.test/","https://example.test/?token=x","javascript:alert(1)"]) assert.throws(()=>T.endpoint(url));
});
test("multiple profiles are validated, including local services and unique names",()=>{
  const c=T.config({active:1,profiles:[T.defaults().profiles[0],{name:"Local",lantern:"http://127.0.0.1:7788"}]});
  assert.equal(c.profiles[c.active].lantern,"http://127.0.0.1:7788/");
  assert.throws(()=>T.config({active:0,profiles:[c.profiles[0],c.profiles[0]]}));
  assert.equal(new URL(T.lanternURL(c.profiles[1].lantern)).searchParams.get("server"),c.profiles[1].lantern);
});
test("the picker link carries only the selected server and never auto-starts a game",()=>{
  const plain = "https://johnrigler.github.io/lantern/lantern.html";
  assert.equal(T.lanternURL(""),plain);
  const launch = new URL(T.lanternURL("http://127.0.0.1:7788"));
  assert.equal(launch.origin + launch.pathname,plain);
  assert.deepEqual([...launch.searchParams],[["server","http://127.0.0.1:7788/"]]);
});
test("Lantern discovery requires an actual Lantern response",async()=>{
  const base="https://rigler.org/lantern/";
  let url;
  const healthy=await T.health(base,"lantern",async u=>{url=u;return {ok:true,json:async()=>({ok:true,service:"lantern",dfrotz:"/bin/dfrotz",games:{zork1:{present:true}}})};});
  assert.equal(url,base+"health");assert.equal(healthy.ok,true);assert.match(healthy.message,/1 game/);
  assert.equal((await T.health(base,"lantern",async()=>({ok:true,json:async()=>({ok:true,service:"other"})}))).ok,false);
  assert.equal((await T.health(base,"lantern",async()=>({ok:false,status:503}))).ok,false);
});

test("Lantern previews use the selected server's game catalogue, including additional safe IDs",async()=>{
  const games=T.gamePreviews({zork1:{present:true},zork2:{present:false},new_game:{present:true},"<script>":{present:true}});
  assert.equal(games.length,3);
  assert.equal(games[0].title,"Zork I");
  assert.equal(games[1].present,false);
  assert.equal(games[2].title,"new_game");
  const healthy=await T.health("https://example.test/lantern/","lantern",async()=>({ok:true,json:async()=>({ok:true,service:"lantern",dfrotz:true,games:{zork3:{present:true}}})}));
  assert.equal(healthy.games[0].mark,"III");
  assert.equal(healthy.games.length,1);
});

function monitor(session = new Map(), profile = null, start = 100000) {
  const events = new EventTarget(), document = new EventTarget();
  document.hidden = false;
  document.getElementById = () => null;
  const timers = new Map(), results = [], calls = [];
  let now = start, serial = 0;
  const navigator = {onLine:true};
  const state = vm.createContext({document, navigator, URL, AbortController,
    Date: {now: () => now},
    addEventListener: events.addEventListener.bind(events),
    localStorage: {getItem: () => profile && JSON.stringify({profiles:[profile], active:0})},
    sessionStorage: {getItem: k => session.get(k), setItem: (k,v) => session.set(k,v)},
    setTimeout: (fn, ms) => {timers.set(++serial,{fn, due:now+ms}); return serial;},
    clearTimeout: id => timers.delete(id),
    fetch: async (url, options) => {
      calls.push({url,options});
      now += 53;
      return {ok:true, json:async () => ({ok:true, ignored:"not for storage"})};
    }});
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../app/targets.js"),"utf8"),state);
  const targets = state.MogwaiTargets;
  targets.watchPing(result => results.push(result));
  function advance(ms) {
    now += ms;
    for (const [id,t] of [...timers]) if (t.due <= now) {timers.delete(id); t.fn();}
  }
  function hide(hidden) {
    document.hidden = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  }
  return {events, targets, session, calls, results, advance, hide, navigator, timers};
}
const settle = () => new Promise(setImmediate);

test("same-tab navigation carries the last result and the next check's deadline", async () => {
  const first = monitor();
  first.targets.ping();
  await settle();
  assert.equal(first.calls.length, 1);
  assert.equal(first.calls[0].url, "https://rigler.org/fileproxy/ping");
  assert.equal(first.calls[0].options.credentials, "omit");
  assert.equal(first.calls[0].options.cache, "no-store");
  assert.equal(first.results.at(-1).ms, 53);
  assert.ok(!JSON.stringify([...first.session]).includes("not for storage"));
  first.events.dispatchEvent(new Event("pagehide"));
  assert.equal(first.timers.size, 0);
  const next = monitor(first.session, null, first.results.at(-1).at);
  assert.equal(next.calls.length, 0);
  assert.equal(next.results.at(-1).ms, 53);
  next.advance(30053);
  await settle();
  assert.equal(next.calls.length, 1);
  next.targets.ping();
  await settle();
  assert.equal(next.calls.length, 2);
});

test("hidden tabs pause, waking checks stale data and reconnecting checks immediately", async () => {
  const ui = monitor();
  await settle();
  ui.hide(true);
  ui.advance(120000);
  assert.equal(ui.calls.length, 1);
  ui.hide(false);
  await settle();
  assert.equal(ui.calls.length, 2);
  ui.navigator.onLine = false;
  ui.events.dispatchEvent(new Event("offline"));
  assert.equal(ui.results.at(-1).message, "Offline");
  ui.advance(60000);
  assert.equal(ui.calls.length, 2);
  ui.navigator.onLine = true;
  ui.events.dispatchEvent(new Event("online"));
  await settle();
  assert.equal(ui.calls.length, 3);
  assert.equal(ui.results.at(-1).ok, true);
});

test("a different profile cannot inherit a successful ping from rigler.org", async () => {
  const ui = monitor();
  await settle();
  const next = monitor(ui.session, {name:"New",fileproxy:"https://example.test/api/"});
  assert.equal(next.calls[0].url, "https://example.test/api/ping");
  await settle();
  const none = monitor(next.session, {name:"Lantern only",lantern:"https://example.test/lantern/"});
  assert.equal(none.calls.length, 0);
  assert.equal(none.results.at(-1).message, "Not configured");
});
