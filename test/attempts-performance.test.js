'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const evaluator=require('../lib/evaluator'),legacy=require('../lib/attempt-legacy');
function setup({missing=false,failWrite=false,topic,mode='daily23-p1'}={}){
 const calls=[],events=[];
 const row={id:7,topic,question_type:'single_choice',correct:'A',explanation:'Example'};
 class Transaction{async begin(){events.push('begin')}async commit(){events.push('commit')}async rollback(){events.push('rollback')}}
 class Request{
  constructor(tx){assert.ok(tx instanceof Transaction);this.inputs={}}
  input(name,type,value){this.inputs[name]=value;return this}
  async query(sql){calls.push({sql,inputs:this.inputs});if(calls.length===1)return {recordset:missing?[]:[row]};
   if(failWrite)throw Error('write failed');
   return {recordset:[{attempts:3,correct_count:2,wrong_count:1,accuracy_pct:66.67}]};
  }
 }
 const sql={Transaction,Request,NVarChar:()=>{},Char:()=>{},Decimal:()=>{},Int:'int',Bit:'bit',MAX:-1};
 const db={sql,openAttemptsPool:async()=>({}),cleanUid:x=>x,cleanExam:x=>x};
 const ctx={module:{exports:{}},require:name=>name==='../lib/db'?db:name==='../lib/evaluator'?evaluator:name==='../public/study-metrics'?require('../public/study-metrics'):legacy,
  process,console:{info(){},error(){}}};
 vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../api/attempts.js'),'utf8'),ctx);
 const res={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},json(value){this.body=value;return this},end(){}};
 return {run:answer=>ctx.module.exports({method:'POST',query:{uid:'wellington',exam:'DP-300'},body:{question_id:7,answer:answer||{selected:'A'},study_mode:mode}},res),res,calls,events};
}
test('only two SQL query round trips: scoped question, then insert/update/history in one transaction',async()=>{
 const s=setup();await s.run();
 assert.equal(s.res.code,200);assert.equal(s.calls.length,2);assert.deepEqual(s.events,['begin','commit']);
 assert.doesNotMatch(s.calls[0].sql,/SELECT \*/);
 const write=s.calls[1];assert.match(write.sql,/INSERT INTO dbo.question_attempts/);assert.match(write.sql,/UPDATE dbo.dp300_questions/);assert.match(write.sql,/SELECT COUNT\(\*\) attempts/);
 assert.doesNotMatch(write.sql,/TOP \(2\)/);assert.match(write.sql,/user_id=@uid AND exam=@exam/);
 assert.equal(write.inputs.study_mode,'daily23-p1');assert.equal(s.res.body.history.attempts,3);assert.equal(s.res.body.status,'acertei');
 assert.match(s.res.headers['Server-Timing'],/write_history;dur=/);
});
test('wrong answers retain strict grading and update status',async()=>{
 const s=setup();await s.run({selected:'B'});assert.equal(s.res.body.is_correct,false);assert.equal(s.res.body.points_earned,0);assert.equal(s.calls[1].inputs.status,'errei');
});
test('write failure rolls back and never reports success',async()=>{
 const s=setup({failWrite:true});await s.run();assert.equal(s.res.code,500);assert.deepEqual(s.events,['begin','rollback']);
});
test('a question outside the profile rolls back without attempting a write',async()=>{
 const s=setup({missing:true});await s.run();assert.equal(s.res.code,404);assert.equal(s.calls.length,1);assert.deepEqual(s.events,['begin','rollback']);
});

test('canonical decoreba topic forces reinforcement mode, saves review and returns explanation without performance history',async()=>{
 const s=setup({topic:'  DECOREBA - Segurança',mode:'study'});await s.run({selected:'B'});
 assert.equal(s.res.code,200);assert.equal(s.calls[1].inputs.study_mode,'decoreba');
 assert.equal(s.res.body.counts_toward_performance,false);assert.equal(s.res.body.history,null);
 assert.equal(s.res.body.points_earned,null);assert.equal(s.res.body.points_max,null);
 assert.equal(s.calls[1].inputs.points_earned,null);assert.equal(s.calls[1].inputs.points_max,null);
 assert.equal(s.res.body.reinforcement.reviews,3);assert.equal(s.res.body.explanation.explanation,'Example');
 assert.equal(s.res.body.status,'errei');assert.deepEqual(s.events,['begin','commit']);
});
test('a normal question cannot opt out of assessment by supplying reinforcement mode',async()=>{
 const s=setup({topic:'Segurança',mode:'decoreba'});await s.run();
 assert.equal(s.calls[1].inputs.study_mode,'study');assert.equal(s.res.body.counts_toward_performance,true);
 assert.equal(s.res.body.history.accuracy_pct,66.67);
});
