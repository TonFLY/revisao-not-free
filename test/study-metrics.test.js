'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Metrics=require('../public/study-metrics');
const html=fs.readFileSync(require('node:path').join(__dirname,'../public/index.html'),'utf8');
const normal=[{id:1,topic:'Segurança',status:'acertei'},{id:2,topic:'Backup',status:'errei'},{id:3,topic:'Índices',status:'pendente'}];
const extra=[{id:4,topic:' Decoreba - Segurança',status:'acertei'},{id:5,topic:'DECOREBA: Backup',status:'errei',question_type:'multi_select'}];
test('adding correct and wrong decorebas does not change either assessed count or percentage',()=>{
 const before=Metrics.summarize(normal),after=Metrics.summarize([...normal,...extra]);
 assert.deepEqual({...after,reinforcement_total:0},before);
 assert.deepEqual(after,{total:3,correct:1,wrong:1,review:0,pending:1,accuracy_pct:33,reinforcement_total:2});
});
test('a reinforcement-only profile has no assessed questions and no division by zero',()=>{
 assert.deepEqual(Metrics.summarize(extra),{total:0,correct:0,wrong:0,review:0,pending:0,accuracy_pct:0,reinforcement_total:2});
 assert.equal(Metrics.isReinforcement(null),false);
 assert.equal(Metrics.isReinforcement({topic:'Segurança',question:'Não confunda decoreba com prova.'}),false);
});
test('the actual dashboard uses the same filtered denominator and status counts',()=>{
 const el={innerHTML:''};
 const ctx={window:{StudyMetrics:Metrics},qs:[...normal,...extra],document:{getElementById:()=>el},renderReviewPanel(){}};
 vm.createContext(ctx);vm.runInContext(html.slice(html.indexOf('  function renderStats()'),html.indexOf('  // ── tabs')),ctx);
 vm.runInContext('renderStats()',ctx);
 assert.match(el.innerHTML,/>3<\/div><div class="l">Total/);
 assert.match(el.innerHTML,/>33%<\/div>/);
 assert.equal(vm.runInContext("count('acertei')",ctx),1);
 assert.equal(vm.runInContext("count('errei')",ctx),1);
});
