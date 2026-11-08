'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const manifest=require('../public/ai-recommendations/2026-11-08-wellington-DP-300.json');

test('a fila curada contém 40 IDs quentes sem repetição, e nenhum gabarito',()=>{
 assert.equal(manifest.user_id,'wellington');
 assert.equal(manifest.exam,'DP-300');
 assert.equal(manifest.date,'2026-11-08');
 assert.equal(manifest.items.length,40);
 assert.equal(new Set(manifest.items.map(q=>q.category)).size,5);
 for(const [,count] of Object.entries(manifest.items.reduce((x,q)=>(x[q.category]=(x[q.category]||0)+1,x),{}))) assert.equal(count,8);
 const ids=manifest.items.map(q=>q.id);
 assert.equal(new Set(ids).size,ids.length);
 for(const q of manifest.items){
   assert.ok(Number.isSafeInteger(q.id)&&q.id>0);
   assert.equal(typeof q.category,'string');
   assert.ok(q.category.length>0);
   assert.ok(!Object.hasOwn(q,'correct')&&!Object.hasOwn(q,'answer'));
 }
});

test('a nova aba usa o motor existente de questões e tentativas',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
 const js=fs.readFileSync(path.join(__dirname,'../public/ai-focus.js'),'utf8');
 assert.match(html,/goTab\('ai'\)/);
 assert.match(html,/id="panel-ai"/);
 assert.match(html,/src="\/ai-focus.js"/);
 assert.match(js,/sQueue=selected/);
 assert.match(js,/renderCard\(\)/);
 assert.doesNotMatch(js,/correct_payload|answerKeyHTML|why_correct/);
});

test('a API filtra questão por usuário/exame e não retorna gabarito',()=>{
 const api=fs.readFileSync(path.join(__dirname,'../lib/ai-focus-handler.js'),'utf8');
 assert.match(api,/q\.user_id=@uid AND q\.exam=@exam/);
 assert.match(api,/JSON\.stringify\(unique\)/);
 assert.match(api,/answered_ids/);
 assert.doesNotMatch(api,/SELECT \*/);
});

test('a skill admite fila independente da data anterior da prova',()=>{
 const mcp=fs.readFileSync(path.join(__dirname,'../lib/mcp-handler.js'),'utf8');
 assert.match(mcp,/name:'get_focus_recommendations'/);
 assert.match(mcp,/name:'save_focus_recommendations'/);
 assert.match(mcp,/study_ai_focus_queues/);
 assert.match(mcp,/localToday/);
});
