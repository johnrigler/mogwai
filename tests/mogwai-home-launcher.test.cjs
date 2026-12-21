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
