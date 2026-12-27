const test=require("node:test"),assert=require("node:assert/strict");
const {resolve,link,validate}=require("../app/watch-modules");
const example=require("../app/watch-module-example.json");
test("native video, service links and local module routing",()=>{
  assert.equal(resolve("https://cdn.example.org/movie.webm?t=2").kind,"video");
  assert.equal(resolve("https://www.netflix.com/watch/123").kind,"page");
  assert.equal(resolve("https://video.example.org/videos/42",[validate(example)]).kind,"video");
  assert.equal(resolve("https://video.example.org.other.net/videos/42",[example]).kind,"page");
  for(const url of ["javascript:alert(1)","data:text/html,ok","http://example.org","https://user:x@example.org","https://127.0.0.1/x","https://local.test:1234/x"])assert.throws(()=>link(url));
});
test("embed modules may map only a plain ID to a different HTTPS origin",()=>{
  const m={...example,kind:"embed",player:"https://player.example.org/embed/{id}",play:{action:"play"},pause:{action:"pause"},field:"state",events:{ready:"ready",playing:"playing",paused:"paused"}};
  assert.equal(resolve("https://video.example.org/videos/a1?private=2",[validate(m)]).url,"https://player.example.org/embed/a1");
  assert.equal(resolve("https://video.example.org/videos/a%2Fb",[m]).kind,"page");
  for(const player of ["https://johnrigler.github.io/{id}","https://user@player.example.org/{id}","javascript:/{id}"])assert.throws(()=>validate({...m,player}));
});
