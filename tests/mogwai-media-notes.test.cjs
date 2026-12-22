const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const m = require("../app/tools/media-notes/media-notes.js");
const id="3KBjOJaS_6g";
test("strict public YouTube URLs retain exact ID; tracking query is discarded",()=>{
  assert.equal(m.youtubeId("https://youtu.be/"+id+"?si=tracking"),id);
  assert.equal(m.youtubeId("https://www.youtube.com/watch?v="+id),id);
  assert.equal(m.youtubeId(id),id);
  for (const bad of ["https://youtu.be.evil.test/"+id,"https://youtube.com@evil.test/watch?v="+id,"http://youtu.be/"+id,"https://youtu.be:444/"+id,"https://youtu.be/"+id+"/more","https://www.youtube.com/watch?v=invalid"])assert.throws(()=>m.youtubeId(bad));
});
test("UTC ISO week and year rollover",()=>{
  assert.equal(m.isoWeek(new Date("2026-12-21T00:01:00Z")),"2026-W52");
  assert.equal(m.isoWeek(new Date("2027-01-03T23:59:59Z")),"2026-W53");
  assert.equal(m.isoWeek(new Date("2027-01-04T00:00:00Z")),"2027-W01");
});
test("whole media, cue and range with reaction; exact ID and no redundant entries",()=>{
  const a="Y:N2FPQvwhSDY", b=m.timed(id,125,"!"), c=m.timed(id,155,"?",120);
  assert.equal(b,"Y:"+id+":125::!");
  assert.equal(c,"Y:"+id+":120:155:?");
  assert.deepEqual(m.parse(m.format("2026-W52",[a,b,c,b,"V:1bBXSoSaOpv8"])),[a,b,c,"V:1bBXSoSaOpv8"]);
  assert.throws(()=>m.timed(id,10,"+",15));
  for(const line of ["Y:"+id+":-1","Y:"+id+":2:1:+","Y:"+id+":1::bad","Y:"+id+":1::+;ls","Y:"+id+":01","Y:"+id+":0::+;","V:$(touch)"])assert.throws(()=>m.row(line));
});
test("imports data rather than executing Bash; refuses arbitrary functions or shell commands",()=>{
  for (const source of ["fiona() {\n echo hi\n}\n","fiona() {\n : Y:"+id+"; echo hi\n}\n","fiona() {\n : Y:"+id+"\n}\nrm -rf /tmp/nope","fiona() {\n : Y:"+id+"\n","foo() {\n : Y:"+id+"\n}"])assert.throws(()=>m.parse(source));
});
test("selected weekly file merge preserves original comments and bytes; repeats are idempotent",()=>{
  const text="# Daisy 2026-W52: Chisel Fiona media batch.\r\n# Private.\r\nfiona() {\r\n    : Y:N2FPQvwhSDY\r\n}\r\n";
  const addition=m.timed(id,42,"+");
  const next=m.appendToFile(text,[addition,"Y:N2FPQvwhSDY"],"2026-W52");
  assert.equal(next,text.replace("}\r\n","    : "+addition+"\r\n}\r\n"));
  assert.equal(m.appendToFile(next,[addition],"2026-W52"),next);
  assert.throws(()=>m.appendToFile(text,[addition],"2026-W53"));
});
test("tool linked, cached and staged without changing share default",()=>{
  const html=fs.readFileSync("app/index.html","utf8");
  const sw=fs.readFileSync("app/sw.js","utf8");
  const pages=fs.readFileSync(".github/workflows/mogwai-pages.yml","utf8");
  assert.ok(html.includes('href="./tools/media-notes/"'));
  assert.ok(sw.includes('"tools/media-notes/media-notes.js"'));
  assert.ok(pages.includes('cp app/tools/media-notes/index.html app/tools/media-notes/media-notes.js'));
});
test("landscape host view uses available viewport with controls beside, not over, the player",()=>{
  const html=fs.readFileSync("app/tools/media-notes/index.html","utf8");
  const js=fs.readFileSync("app/tools/media-notes/media-notes.js","utf8");
  assert.match(html,/@media \(orientation:landscape\) and \(max-height:620px\)/);
  assert.match(html,/grid-template-columns:minmax\(0,1fr\) auto/);
  assert.match(html,/height:100vh;height:100dvh/);
  assert.match(html,/data-media-role="host"\]\[data-video-active="true"\]/);
  assert.match(html,/id="cinema-options"/);
  assert.match(html,/id="cinema-hide"/);
  assert.match(html,/id="cinema-return"/);
  assert.match(js,/document.body.dataset.videoActive=String\(value\)/);
  assert.match(js,/document.body.dataset.cinemaControls=hide\?"hidden":"shown"/);
});
