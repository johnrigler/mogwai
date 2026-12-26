"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = path => fs.readFileSync(require("node:path").join(__dirname, "..", path), "utf8");
const source = read("app/menu.js");

function fixture(home = true, matches = true) {
  class Element extends EventTarget {
    attrs = new Map();
    setAttribute(k, v) { this.attrs.set(k, v); }
    getAttribute(k) { return this.attrs.get(k); }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    toggleAttribute(k, enabled) { enabled ? this.setAttribute(k, "") : this.removeAttribute(k); }
    emit(type, fields = {}) { this.dispatchEvent(Object.assign(new Event(type), fields)); }
    setPointerCapture() {}
    focus() { document.activeElement = this; }
  }
  const header = new Element(), actions = new Element(), tools = new Element();
  const link = {href: "https://example.org/ipfs/cid/app/"};
  const phone = new Element(), document = new Element(), window = new Element();
  phone.matches = matches;
  document.createElement = () => new Element();
  document.querySelector = () => header;
  header.querySelector = () => actions;
  header.prepend = button => { header.button = button; };
  header.contains = el => el === header.button || el === actions;
  actions.querySelector = selector => ({"#update-app": home, "#tools": home && tools, a: link})[selector];
  actions.insertBefore = el => { actions.update = el; };
  actions.prepend = el => { actions.scan = el; };
  const context = vm.createContext({document, window, URL, scrollY: 0, matchMedia: () => phone});
  vm.runInContext(source, context);
  const button = header.button;
  const open = () => button.getAttribute("aria-expanded") === "true";
  function swipe(x, y) {
    const pointer = {isPrimary: true, button: 0, pointerId: 1};
    button.emit("pointerdown", {...pointer, clientX: 80, clientY: 30});
    button.emit("pointerup", {...pointer, clientX: 80 + x, clientY: 30 + y});
    button.emit("click", {detail: 1});
  }
  return {header, actions, tools, phone, document, window, context, button, open, swipe};
}

test("Home starts open, collapses on scroll, and reopens without scrolling back", () => {
  const ui = fixture();
  assert.ok(ui.open());
  assert.ok(ui.header.hasAttribute("data-initial"));
  ui.context.scrollY = 700;
  ui.window.emit("scroll");
  assert.equal(ui.open(), false);
  ui.swipe(3, 42);
  assert.ok(ui.open());
  assert.equal(ui.header.hasAttribute("data-initial"), false);
  assert.equal(ui.context.scrollY, 700);
  ui.swipe(2, -27);
  assert.equal(ui.open(), false);
  ui.swipe(55, 11);
  assert.equal(ui.open(), false);
  ui.swipe(1, 1);
  assert.ok(ui.open());
  ui.tools.open = true;
  ui.document.emit("pointerdown");
  assert.equal(ui.open(), false);
  assert.equal(ui.tools.open, false);
});

test("tool menu retains its Home link, scans locally and opens updates separately", () => {
  const ui = fixture(false);
  assert.equal(ui.open(), false);
  assert.equal(ui.actions.update.target, "_blank");
  assert.equal(ui.actions.update.rel, "noopener");
  assert.equal(ui.actions.update.href.href, "https://example.org/ipfs/cid/app/?update=1");
  assert.ok(ui.actions.scan.hasAttribute("data-mogwai-qr"));
  ui.swipe(0, 36);
  assert.ok(ui.open());
  ui.document.emit("keydown", {key: "Escape"});
  assert.equal(ui.open(), false);
  assert.equal(ui.document.activeElement, ui.button);
  ui.button.emit("click", {detail: 0});
  assert.ok(ui.open());
});

test("desktop keeps the original controls and resizing resets the phone menu", () => {
  const ui = fixture(true, false);
  assert.equal(ui.header.hasAttribute("data-mobile"), false);
  ui.phone.matches = true;
  ui.phone.emit("change");
  assert.ok(ui.header.hasAttribute("data-mobile"));
  assert.ok(ui.open());
  ui.phone.matches = false;
  ui.phone.emit("change");
  assert.equal(ui.header.hasAttribute("data-mobile"), false);
});

test("the menu ships offline and its version follows the share receiver", () => {
  const home = read("app/index.html");
  const version = home.match(/Share receiver · ([\d.]+)/)[1];
  assert.ok(source.includes("v" + version));
  for (const asset of ["menu.js", "menu.css"]) {
    assert.ok(read("app/sw.js").includes('"' + asset + '"'));
    assert.ok(read(".github/workflows/mogwai-pages.yml").includes("app/" + asset));
  }
  assert.ok(read("tools/bump_mogwai_version.py").includes('"menu.js"'));
  for (const path of ["", "recorder/", "tools/email/", "tools/arcade/", "tools/remote-services/", "tools/media-notes/", "tools/cue-receiver/", "tools/image-factory/"]) {
    const html = read("app/" + path + "index.html");
    assert.match(html, /class="(?:toolbar )?mogwai-menu"/);
    assert.match(html, /class="header-actions"/);
    assert.ok(html.indexOf("menu.js") >= 0 && html.indexOf("menu.js") < html.indexOf("qr-scan.js"));
  }
});
