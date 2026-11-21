'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildDailyMission,assignedDays,DAYS}=require('../lib/daily-mission');
const sample=n=>Array.from({length:n},(_,i)=>({id:i+1,topic:'Assunto '+i,domain:['security','automation','performance','platform','hadr'][i%5],status:i%3?'acertei':'errei'}));
test('duas voltas cobrem 400 questões exatamente duas vezes, em dias distintos',()=>{
 const plan=buildDailyMission({questions:sample(400),passes:2});
 assert.equal(plan.questions,400);assert.equal(plan.total,800);assert.equal(plan.completed,0);
 const seen=new Map();
 for(const d of plan.days){for(const x of d.items){const prior=seen.get(x.id)||[];prior.push({date:d.date,pass:x.pass});seen.set(x.id,prior)}}
 assert.equal(seen.size,400);
 for(const occurrences of seen.values()){assert.equal(occurrences.length,2);assert.notEqual(occurrences[0].date,occurrences[1].date);assert.equal(occurrences.find(x=>x.pass===1).date < occurrences.find(x=>x.pass===2).date,true)}
 assert.equal(plan.days.reduce((a,d)=>a+d.total,0),800);
 assert.ok(plan.days.every(d=>d.groups.length===5));
});
test('três voltas abrangem 400 por dia, 1200 no total e zero no dia da prova',()=>{
 const plan=buildDailyMission({questions:sample(400),passes:3});
 assert.deepEqual(plan.days.map(d=>d.date),DAYS);
 assert.deepEqual(plan.days.map(d=>d.total),[400,400,400]);
 assert.equal(plan.total,1200);
 for(const d of plan.days)assert.deepEqual([...new Set(d.items.map(x=>x.id))].length,400);
});
test('o resultado é estável para adição/ordem de outras questões',()=>{
 assert.deepEqual(assignedDays(8123,2),assignedDays(8123,2));
 const before=buildDailyMission({questions:sample(35),passes:2});
 const after=buildDailyMission({questions:[{id:99000,domain:'other'},...sample(35).reverse()],passes:2});
 for(let id=1;id<=35;id++){
  const dates=plan=>plan.days.filter(d=>d.items.some(x=>x.id===id)).map(d=>d.date);
  assert.deepEqual(dates(before),dates(after));
 }
});
test('duas tentativas da mesma volta não duplicam progresso; cada volta é distinta',()=>{
 const questions=sample(1);
 const plan=buildDailyMission({questions,passes:2,attempts:[
  {question_id:1,study_mode:'daily23-p1',is_correct:0},
  {question_id:1,study_mode:'daily23-p1',is_correct:1}
 ]});
 assert.equal(plan.total,2);assert.equal(plan.completed,1);
 assert.equal(plan.days.flatMap(d=>d.items).filter(x=>x.done).length,1);
});
test('interleaving cobre todos os domínios em filas grandes',()=>{
 const plan=buildDailyMission({questions:sample(400),passes:3});
 const list=plan.days[0].items.slice(0,25).map(x=>x.domain);
 assert.equal(new Set(list).size,5);
});

test('decorebas ficam fora da missão e não alteram metas nem progresso',()=>{
 const regular={id:101,topic:'Implementar um ambiente seguro',domain:'security',status:'errei'};
 const questions=[regular,
  {id:102,topic:'Decoreba - Segurança e Acesso',domain:'security'},
  {id:103,topic:'  decoreba: Automação',domain:'automation'},
  {id:104,topic:'Decoreba',domain:'performance'}
 ];
 const plan=buildDailyMission({questions,passes:2,attempts:[
  {question_id:102,study_mode:'daily23-p1',is_correct:1},
  {question_id:101,study_mode:'daily23-p1',is_correct:1}
 ]});
 assert.equal(plan.questions,1);
 assert.equal(plan.total,2);
 assert.equal(plan.completed,1);
 assert.equal(plan.remaining,1);
 assert.deepEqual([...new Set(plan.days.flatMap(d=>d.items).map(x=>x.id))],[101]);
});
