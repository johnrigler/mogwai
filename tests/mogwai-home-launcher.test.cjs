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

test("Orthoverse is a permanent Home tile with local public identity and a clean external launch URL", () => {
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "../app/index.html"), "utf8");
  const home = html.match(/<section class="panel launcher" aria-labelledby="home-heading">([\s\S]*?)<\/section>/)[1];
  // The single grid retains all built-in tiles while imported projects refresh.
  assert.match(home, /<div class="tool-grid" id="home-projects"[^>]*>[\s\S]*id="orthoverse-tile"/);
  const tile = home.match(/<a id="orthoverse-tile"[^>]*>[\s\S]*?<\/a>/)[0];
  assert.match(tile, /data-chisel-client-identity/);
  assert.match(tile, /data-identity-display/);
  const link = tile.match(/href="([^"]+)" target="_blank" rel="noopener noreferrer"/)[1];
  assert.equal(link, "https://orthoverse.land/play/");
  assert.match(tile, /own wallet authorization/);
  assert.doesNotMatch(tile, /<iframe\b|<script\b|\bonclick=/i);
});

test("full launcher choice banners use only fixed local themes, including custom home projects", () => {
  const {bannerTheme} = require("../app/home-launcher.js");
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "../app/index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "../app/app.css"), "utf8");
  const staticChoices = html.match(/<(?:a|div) [^>]*class="tool-tile(?: lantern-tile)?"[^>]*>/g);
  assert.ok(staticChoices.length >= 9);
  assert.ok(staticChoices.every(choice => /data-banner-theme="(?:voxel|world|ledger|archive|network|security|media|studio)"/.test(choice)));
  assert.equal(bannerTheme("Game portal", "https://orthoverse.land/play/"), "voxel");
  assert.equal(bannerTheme("Chisel", "https://johnrigler.github.io/chisel/"), "ledger");
  assert.equal(bannerTheme("Daisy 2026", "https://example.test/daisy/"), "archive");
  assert.equal(bannerTheme("Other custom tool", "https://example.test/other"), "default");
  assert.equal(bannerTheme("x;url(https://remote.test/x)", "https://example.test/other"), "default");
  assert.match(css, /\.launcher \.tool-tile\s*\{[\s\S]*?background:linear-gradient/);
  assert.match(css, /@media\(max-width:420px\)[\s\S]*?grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css, /@media\(orientation:landscape\).*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
});

test("one home launcher retains built-ins and routes local-only services through Remote Services", () => {
  const fs = require("node:fs");
  const read = p => fs.readFileSync(require("node:path").join(__dirname, "..", p), "utf8");
  const home = read("app/index.html"), remote = read("app/tools/remote-services/index.html"), media = read("app/tools/media-notes/index.html");
  assert.equal((home.match(/class="tool-grid"/g)||[]).length, 1);
  assert.doesNotMatch(home, /content-guard\.html|Content Guard|Mogwai tools|127\.0\.0\.1:(1132|39692|39693)|Peer-to-Peer-Cue-System/);
  assert.match(home, /href="\.\/tools\/remote-services\/">Remote Services/);
  assert.match(home, /<details id="tools">[^]*?href="\.\/tools\/arcade\/">ARCADE Network/);
  assert.match(home, /href="#communication"><strong>Communication<\/strong>/);
  assert.doesNotMatch(home.match(/<section[^>]+id="communication"[\s\S]*?<\/section>/)[0], /ARCADE/);
  assert.match(home, /href="\.\/tools\/email\/"><strong>Email/);
  assert.match(home, /href="\.\/tools\/media-notes\/#media-pairing">Connect devices/);
  assert.match(home, /href="\.\/tools\/media-notes\/"><strong>Media Notes/);
  const local = remote.match(/<section id="local-panel" class="panel" hidden>[\s\S]+?<\/section>/)[0];
  for (const route of ["1132/", "1132/ssh", "1132/rigler-inbox", "1132/mail", "39692/", "39693/"]) {
    assert.ok(local.includes("http://127.0.0.1:"+route));
    assert.ok(!remote.slice(0,remote.indexOf(local)).includes("http://127.0.0.1:"+route));
  }
  assert.match(media, /id="media-pairing"[\s\S]*?id="cue-transport-test"[\s\S]*?https:\/\/johnrigler\.github\.io\/Peer-to-Peer-Cue-System\/peer\.html/);
  assert.match(read("app/home-launcher.js"), /querySelectorAll\("\[data-home-project\]"\)\.forEach\(tile => tile\.remove\(\)\)/);
});

test("only equivalent builtin destinations are deduplicated; custom links and deep links survive", () => {
  const {isBuiltInHomeLink} = require("../app/home-launcher.js");
  const here = "https://johnrigler.github.io/mogwai/app/?x=1";
  for (const path of ["/chisel/", "/chisel/content-guard.html", "/chisel-v1/", "/chisel-v1/index.html", "/lantern/lantern.html", "/Peer-to-Peer-Cue-System/", "/mogwai/app/recorder/index.html", "/mogwai/app/tools/arcade/", "/mogwai/app/tools/image-factory/", "/mogwai/app/tools/media-notes/"])
    assert.equal(isBuiltInHomeLink("https://johnrigler.github.io"+path,here),true);
  assert.equal(isBuiltInHomeLink("https://orthoverse.land/play/",here),true);
  for (const value of ["https://example.org/chisel/", "https://example.org/chisel-v1/", "https://johnrigler.github.io/chisel-v1/?record=example", "https://johnrigler.github.io/chisel/?coin=bsv", "https://johnrigler.github.io/mogwai/app/tools/media-notes/?v=abcdefghijk", "https://johnrigler.github.io/darkStar/"])
    assert.equal(isBuiltInHomeLink(value,here),false);
  assert.equal(isBuiltInHomeLink("https://example.org/my/app/tools/email/", "https://example.org/my/app/"),true);
});
