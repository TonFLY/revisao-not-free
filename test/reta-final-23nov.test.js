'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildSchedule}=require('../lib/study-scheduler');
const opts={examDate:'2026-11-23',today:'2026-11-20',studyDays:[0,1,2,3,4,5,6]};

test('reta final: 20 a 22 novembro; nunca dia 23',()=>{
  const questions=[
    {id:1,status:'errei',last_reviewed:'2026-11-19T12:00:00'},
    {id:2,status:'acertei',last_reviewed:'2026-11-20T10:00:00'},
  ];
  const plan=buildSchedule({...opts,questions});
  assert.deepEqual(plan.days.map(x=>x.date),['2026-11-20','2026-11-21','2026-11-22']);
  assert.ok(plan.today.reviews.includes(1));
  assert.ok(plan.days.find(x=>x.date==='2026-11-22').reviews.includes(2));
});
test('reta final: até 35 novas por dia e aviso de remanescentes',()=>{
  const questions=Array.from({length:100},(_,i)=>({id:i+1,status:'pendente',last_reviewed:null}));
  const plan=buildSchedule({...opts,questions});
  assert.equal(plan.days.reduce((s,x)=>s+x.new.length,0),70);
  assert.ok(plan.days.every(x=>x.new.length<=35));
  assert.match(plan.warning.join(' '),/30 questões novas/);
});
test('reta final: respostas feitas hoje não retornam na fila de hoje',()=>{
  const plan=buildSchedule({...opts,answeredToday:[1],questions:[
    {id:1,status:'errei',last_reviewed:'2026-11-19T12:00:00'},
    {id:2,status:'pendente',last_reviewed:null}
  ]});
  assert.ok(!plan.today.reviews.includes(1));
  assert.ok(plan.today.new.includes(2));
});
test('fora da reta final: mantém intervalos normais',()=>{
  const plan=buildSchedule({...opts,today:'2026-11-01',questions:[
    {id:1,status:'acertei',last_reviewed:'2026-11-01T10:00:00'}
  ]});
  const first=plan.days.find(x=>x.reviews.includes(1));
  assert.equal(first.date,'2026-11-08');
});
