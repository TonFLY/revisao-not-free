'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const flush=()=>new Promise(r=>setImmediate(r));
test('Gemini coalesces answers for at least 30 seconds without overlapping requests',async()=>{
 const a=html.indexOf('  let geminiSyncTimer='),b=html.indexOf('  function parseMaybeJSON',a);
 let now=0,id=0;const timers=new Map(),calls=[];
 const ctx={currentUid:'wellington',currentExam:'DP-300',Date:{now:()=>now},console,
  setTimeout:(fn,delay)=>{timers.set(++id,{fn,due:now+delay});return id},
  fetch:()=>new Promise(resolve=>calls.push({resolve}))};
 vm.createContext(ctx);vm.runInContext(html.slice(a,b),ctx);
 const step=async ms=>{now+=ms;for(const [key,t] of [...timers])if(t.due<=now){timers.delete(key);void t.fn()}await flush()};
 ctx.scheduleGeminiSync();ctx.scheduleGeminiSync();ctx.scheduleGeminiSync();assert.equal(timers.size,1);
 await step(1500);assert.equal(calls.length,1);
 ctx.scheduleGeminiSync();await step(5000);assert.equal(calls.length,1);
 calls[0].resolve({ok:true});await flush();assert.equal(timers.size,1);
 await step(29999);assert.equal(calls.length,1);await step(1);assert.equal(calls.length,2);
 calls[1].resolve({ok:true});await flush();
});
test('revealing an answer does not fetch comments; expanding a discussion does',()=>{
 const a=html.indexOf('  function revealOptionComments(qid)'),b=html.indexOf('  async function deleteOptionComment',a);
 const events={},root={hidden:true,dataset:{},querySelector:()=>null,closest:()=>null,querySelectorAll:()=>[group]};
 const group={dataset:{option:'A'},open:false,addEventListener:(type,fn)=>{events[type]=fn}};
 const loads=[],ctx={document:{querySelector:()=>root},loadOptionComments:id=>loads.push(id)};
 vm.createContext(ctx);vm.runInContext(html.slice(a,b),ctx);
 ctx.revealOptionComments(7);assert.equal(root.hidden,false);assert.equal(loads.length,0);
 group.open=true;events.toggle();assert.deepEqual(loads,[7]);
 root.dataset.commentsLoading='true';events.toggle();assert.equal(loads.length,1);
 delete root.dataset.commentsLoading;root.dataset.commentsLoaded='true';events.toggle();assert.equal(loads.length,1);
});
test('a mission block cannot finish before all saves are confirmed',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../public/daily-mission.js'),'utf8');
 let finished=0,navigated=0;const messages=[];
 const window={hasPendingAttemptSaves:()=>true,StudyTimer:{blockFinished:()=>finished++}};
 const ctx={window,StudyUI:{message:m=>messages.push(m)},goTab:()=>navigated++};
 vm.runInNewContext(source,ctx);window.DailyMission.finish();assert.equal(finished,0);assert.equal(navigated,0);assert.equal(messages.length,1);
});
