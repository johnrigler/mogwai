const {test} = require("node:test");
const assert = require("node:assert/strict");
const {httpsURL} = require("../app/home-launcher.js");

test("launcher resolves relative app links against the configured home", () => {
  assert.equal(httpsURL("/chisel/", "https://johnrigler.github.io/"), "https://johnrigler.github.io/chisel/");
  assert.equal(httpsURL("app/", "https://example.org/home/"), "https://example.org/home/app/");
});
test("launcher refuses executable URLs, plain HTTP and credential-bearing links", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,x", "http://example.org", "https://owner:secret@example.org", ""]) {
    assert.throws(() => httpsURL(url, "https://example.org/"));
  }
});

test("launcher omits its own home aliases, not independent Mogwai tools or other projects", () => {
  const {isOwnHome, links} = require("../app/home-launcher.js");
  const here = "https://johnrigler.github.io/mogwai/app/?test=1";
  for (const path of ["/mogwai/", "/mogwai", "/mogwai/app/", "/mogwai/app/index.html", "/mogwai/index.html?x=2"])
    assert.equal(isOwnHome("https://johnrigler.github.io"+path, here), true);
  for (const path of ["/mogwai/app/recorder/", "/mogwai/app/tools/media-notes/", "/mogwai/app/tools/image-factory/", "/chisel/", "/"])
    assert.equal(isOwnHome("https://johnrigler.github.io"+path, here), false);
  assert.equal(isOwnHome("https://example.org/mogwai/app/", here), false);
  assert.equal(isOwnHome("https://example.org/custom/app/index.html", "https://example.org/custom/app/"), true);
  assert.equal(isOwnHome("https://example.org/custom/", "https://example.org/custom/app/"), true);
  const candidates = [["/mogwai/","Mogwai"],["/mogwai/app/recorder/","Recorder"],["/chisel/","Chisel"]]
    .map(([href,name])=>({textContent:name,getAttribute:k=>k==="href"?href:null}));
  const document={createElement:()=>({content:{querySelector:()=>({querySelectorAll:()=>candidates})}})};
  assert.deepEqual(links("", "https://johnrigler.github.io/", document, here).map(row=>row.name), ["Recorder","Chisel"]);
});
