"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const read=p=>fs.readFileSync(require("node:path").join(__dirname,"..",p),"utf8");
const {sectionFor}=require("../app/sections.js");
test("only explicit section hashes select a screen; normal share and settings fragments remain home",()=>{
  for(const v of ["communication","watch","identity"])assert.equal(sectionFor("#"+v),v);
  for(const v of ["", "#home", "#lantern", "#target-settings", "#share=payload", "#share-error=bad", "#inbox-panel"])assert.equal(sectionFor(v),"home");
});
test("switches sections and Back without replacing DOM or reloading the document",()=>{
  const homeSlot={append(el){el.parentNode=this;}},watchSlot={append:homeSlot.append};
  const connection={parentNode:homeSlot};
  const doc={getElementById:id=>({"mogwai-main":main,"cue-connection":connection,"watch-connection":watchSlot})[id]};
  const events={},main={dataset:{},addEventListener:(name,handler)=>events[name]=handler};
  const page={document:doc,location:{hash:""},scrollTo(){},addEventListener:(k,fn)=>events[k]=fn};let stack=[{hash:"",state:null}];
  page.history={state:null,pushState(state,_,hash){stack.push({hash,state});this.state=state;page.location.hash=hash;},replaceState(state,_,hash){page.location.hash=hash;this.state=state;},back(){stack.pop();const last=stack.at(-1);page.location.hash=last.hash;this.state=last.state;events.popstate();}};
  vm.runInNewContext(read("app/sections.js"),page);
  const click=(href,back=false)=>{const link={getAttribute:()=>href,hasAttribute:k=>k==="data-section-back"&&back};let prevented=false;events.click({button:0,target:{closest:()=>link},preventDefault(){prevented=true;}});assert.equal(prevented,true);};
  assert.equal(main.dataset.section,"home");click("#communication");assert.equal(main.dataset.section,"communication");const retained=main;
  page.MogwaiSections.navigate("#watch");assert.equal(main.dataset.section,"watch");assert.equal(connection.parentNode,watchSlot);
  click("#home",true);assert.equal(main.dataset.section,"communication");assert.equal(connection.parentNode,homeSlot);
  click("#identity");assert.equal(main.dataset.section,"identity");click("#home",true);assert.equal(main.dataset.section,"communication");assert.equal(main,retained);
  click("#home",true);assert.equal(main.dataset.section,"home");
  const url = "https://johnrigler.github.io/lantern/lantern.html?server=local";
  const lookup = doc.getElementById;
  doc.getElementById = id => id==="lantern-launch" ? {href:url} : lookup(id);
  page.location.replace = href => {page.replaced = href;};
  page.location.hash = "#lantern";events.hashchange();
  assert.equal(page.replaced,url);
});
test("home uses existing peer controller, one toggle, and direct large section links; ships offline",()=>{
 const html=read("app/index.html");
 for(const id of ["communication","watch","identity"])assert.match(html,new RegExp('href="#'+id+'"'));
 assert.match(html,/id="lantern-launch"[^>]*href="https:\/\/johnrigler\.github\.io\/lantern\/lantern\.html"[^>]*><strong>Lantern<\/strong><\/a>/);
 assert.doesNotMatch(html,/data-view="lantern"|lantern-game-previews|href="#lantern"/);
 const panel=html.match(/<section[^>]*id="communication"[\s\S]*?<\/section>/)[0];
 assert.match(panel,/id="headless-cue-toggle"/);assert.doesNotMatch(panel,/id="headless-cue-(go|standby)"/);
 assert.match(html,/tools\/media-notes\/ssh-peer-ui\.js/);assert.match(html,/tools\/media-notes\/ssh-peer\.js/);
 assert.match(read("app/app.css"),/min-height:84px/);assert.match(read("app/sw.js"),/"sections\.js"/);assert.match(read(".github/workflows/mogwai-pages.yml"),/app\/sections\.js/);
});
