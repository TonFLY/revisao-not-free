'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../public/attempt-saves');
const flush=()=>new Promise(r=>setImmediate(r));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const entry=(id=1,uid='wellington')=>({uid,exam:'DP-300',body:{question_id:id,answer:{selected:'A'},study_mode:'study'}});
function setup(extra={}){
 const stored=new Map(),calls=[],confirmed=[];
 const storage={getItem:k=>stored.get(k)||null,setItem:(k,v)=>stored.set(k,v)};
 const queue=create({storage,send:e=>{const d=deferred();calls.push({entry:e,...d});return d.promise},onSaved:(e,r)=>confirmed.push([e,r]),...extra});
 return {queue,stored,calls,confirmed,storage};
}
test('enqueue returns immediately and persists before a slow request completes',async()=>{
 const s=setup();s.queue.enqueue(entry());
 assert.equal(s.calls.length,0);assert.equal(JSON.parse(s.stored.values().next().value).length,1);
 await flush();assert.equal(s.calls.length,1);assert.equal(s.confirmed.length,0);
 s.calls[0].resolve({ok:true});await flush();
 assert.equal(s.queue.hasAnyPending(),false);assert.equal(s.confirmed.length,1);
});
test('requests run one at a time and preserve order',async()=>{
 const s=setup();s.queue.enqueue(entry(1));s.queue.enqueue(entry(2));await flush();
 assert.equal(s.calls.length,1);s.calls[0].resolve({});await flush();
 assert.equal(s.calls.length,2);assert.equal(s.calls[1].entry.body.question_id,2);
 s.calls[1].resolve({});await flush();assert.equal(s.queue.hasAnyPending(),false);
});
test('failure retains the answer and requires explicit retry before later answers',async()=>{
 const s=setup();s.queue.enqueue(entry(1));s.queue.enqueue(entry(2));await flush();
 s.calls[0].reject(new Error('offline'));await flush();
 assert.equal(s.calls.length,1);assert.equal(s.queue.snapshot('wellington','DP-300')[0].status,'failed');
 s.queue.retry('wellington','DP-300');await flush();assert.equal(s.calls.length,2);
 s.calls[1].resolve({});await flush();assert.equal(s.calls.length,3);
 s.calls[2].resolve({});await flush();assert.equal(s.confirmed.length,2);
});
test('reload restores pending answers without automatically repeating an ambiguous POST',async()=>{
 const s=setup();s.queue.enqueue(entry());await flush();let writes=0;
 const restored=create({storage:s.storage,send:async()=>{writes++;return {}}});
 await flush();assert.equal(writes,0);assert.equal(restored.snapshot('wellington','DP-300')[0].status,'failed');
 restored.retry('wellington','DP-300');await flush();assert.equal(writes,1);assert.equal(restored.hasAnyPending(),false);
 s.calls[0].resolve({});await flush();
});
test('a failed profile does not send data using another profile or block it',async()=>{
 const s=setup();s.queue.enqueue(entry(1));await flush();s.calls[0].reject(Error('offline'));await flush();
 s.queue.enqueue(entry(2,'outro'));await flush();assert.equal(s.calls[1].entry.uid,'outro');
 s.queue.retry('outro','DP-300');assert.equal(s.queue.snapshot('wellington','DP-300')[0].status,'failed');
 s.calls[1].resolve({});await flush();
});
test('rendering errors after confirmation never cause another database write',async()=>{
 const s=setup({onSaved:()=>{throw Error('render error')}});
 const original=console.error;console.error=()=>{};
 try{s.queue.enqueue(entry());await flush();s.calls[0].resolve({});await flush();
  s.queue.retry('wellington','DP-300');await flush();assert.equal(s.calls.length,1);assert.equal(s.queue.hasAnyPending(),false);
 }finally{console.error=original}
});
test('storage failure remains visible while the in-memory request can still complete',async()=>{
 const s=setup({storage:{getItem:()=>null,setItem:()=>{throw Error('quota')}}});
 s.queue.enqueue(entry());assert.equal(s.queue.hasStorageError(),true);await flush();
 s.calls[0].resolve({});await flush();assert.equal(s.queue.hasAnyPending(),false);
});
