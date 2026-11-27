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
 assert.match(js,/goTab\('study'\)/);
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

test('a coleção cobre os cinco domínios por código ou assunto legado',()=>{
 const {classifyStudyQuestion}=require('../lib/ai-topic-classifier');
 const collections=require('../public/ai-collections');
 assert.equal(Object.keys(collections).length,5);
 const examples=[
  ['Migração, Implantação e Dimensionamento','platform'],
  ['Decoreba - Segurança e Acesso','security'],
  ['Monitoramento e Diagnóstico - Extended Events','performance'],
  ['Administração e Automação','automation'],
  ['Decoreba - Backup e Recuperação','hadr'],
 ];
 for(const [topic,domain] of examples)assert.equal(classifyStudyQuestion({topic}).domain,domain);
 assert.equal(classifyStudyQuestion({domain_code:'security',question:'SQL Server Agent'}).domain,'security');
});

test('continuar pendentes exclui respostas salvas e mantém a data da fila ao refazer',async()=>{
 const vm=require('node:vm');
 const panel={innerHTML:'',querySelectorAll:()=>[],contains:()=>false};
 let response={group:'automation',date:'2026-11-23',ids:[1,2],answered_ids:[1,1]};
 const ctx=vm.createContext({
  window:{AIStudyCollections:require('../public/ai-collections'),StudyText:require('../public/study-text')},
  document:{getElementById:id=>id==='aiFocusContent'?panel:null},
  currentUid:'wellington',currentExam:'DP-300',qs:[{id:1},{id:2}],
  isGradableQuestion:()=>true,studyAttemptMode:'study',studyTodayQueueIds:[],studyTodayMode:false,sQueue:[],sIdx:0,answered:false,apiFetch:async()=>response,goTab:()=>{},
 });
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/ai-focus.js'),'utf8'),ctx);
 const {AIFocus}=ctx.window;
 await AIFocus.refresh();
 assert.match(panel.innerHTML,/<strong>1<\/strong><small>Respondidas no histórico/);
 assert.match(panel.innerHTML,/<strong>1<\/strong><small>Restantes/);
 assert.doesNotMatch(panel.innerHTML,/id="aiFocusDate"/);
 AIFocus.start();
 assert.deepEqual(Array.from(ctx.sQueue,q=>q.id),[2]);
 response={...response,group:'daily'};
 AIFocus.setGroup('daily');
 await AIFocus.refresh();
 assert.match(panel.innerHTML,/id="aiFocusDate"/);
 AIFocus.start(true);
 assert.deepEqual(Array.from(ctx.sQueue,q=>q.id),[1,2]);
 assert.equal(ctx.studyAttemptMode,'ai-daily:2026-11-23');
});

