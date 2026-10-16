'use strict';
// Real handler integration with an isolated, transactional in-memory SQL Server stub.
// No network, production database, student records or credentials are used.
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');

process.env.MCP_STUDY_TOKEN='test-secret-not-for-production'.repeat(3);
const questions=new Map();
for(let id=7132;id<7252;id++)questions.set(id,{user_id:'wellington',exam:'DP-300',topic:id===7133?'Backup e Recuperação':'Outro',gradable:true});
questions.set(99999,{user_id:'outro-aluno',exam:'DP-300',topic:'Outro',gradable:true});
const today=new Date().toISOString().slice(0,10);
const key=(uid,exam,date)=>uid+'|'+exam+'|'+date;
const queues=new Map([[key('wellington','DP-300',today),{new_ids:'[7135,7136]',review_ids:'[7137]'}]]);
const dailyTopics=new Map();
const baselineToday=structuredClone(queues.get(key('wellington','DP-300',today)));
let fault=null,transactions=0,rollbacks=0,commits=0;
const nv=()=>undefined;
const sql={NVarChar:nv,Int:0,Bit:0,Date:0,MAX:4000,ISOLATION_LEVEL:{SERIALIZABLE:4}};
class Request{
 constructor(transaction=null){this.bindings={};this.transaction=transaction}
 input(k,_type,v){this.bindings[k]=v;return this}
 async query(sqlText){
  const s=String(sqlText).toLowerCase(),b=this.bindings;
  if(fault&&s.includes(fault.match)){
   const e=new Error(fault.message||'The server reported sensitive details that must not reach the client');
   e.number=fault.number||229;e.code='EREQUEST';throw e;
  }
  if(s.includes('from dbo.study_plans where'))return {recordset:[{exam_date:'2099-12-31',study_days:'0,1,2,3,4,5,6'}]};
  if(s.includes('from dbo.study_daily_queues where')&&s.includes('order by study_date')){
   return {recordset:[...queues].filter(([k])=>k.startsWith(b.uid+'|'+b.exam+'|')&&k.split('|')[2]>=b.today)
    .map(([k,v])=>({date:k.split('|')[2],...v}))};
  }
  if(s.includes('from dbo.study_daily_topics where')&&!s.includes('insert')){
   return {recordset:[...dailyTopics].filter(([k])=>k.startsWith(b.uid+'|'+b.exam+'|')).map(([k,v])=>({date:k.split('|')[2],topic:v}))};
  }
  if(s.includes('can_update_questions')&&s.includes('compatibility_level')){
   return {recordset:[{question_table:1,question_topic_column:1,queue_table:1,daily_topics_table:1,
    can_update_questions:1,can_write_queues:1,can_write_daily_topics:1,can_create_tables:0,compatibility_level:150}]};
  }
  if(s.includes('inner join openjson(@ids)')){
   return {recordset:JSON.parse(b.ids).filter(id=>questions.has(id)&&questions.get(id).user_id===b.uid&&questions.get(id).exam===b.exam&&(!s.includes('q.correct is not null')||questions.get(id).gradable)).map(id=>({id}))};
  }
  if(s.includes('update dbo.dp300_questions set topic=')){
   const q=questions.get(b.qid);
   if(!s.includes("n'outro'")||!s.includes('@overwrite=1'))throw Error('SQL missed placeholder and overwrite protections');
   if(!q||q.user_id!==b.uid||q.exam!==b.exam)return {rowsAffected:[0],recordset:[]};
   if(!b.overwrite&&!['',null,undefined,'outro','sem assunto'].includes((q.topic??'').trim().toLowerCase()))return {rowsAffected:[0],recordset:[]};
   q.topic=b.topic;return {rowsAffected:[1],recordset:[]};
  }
  if(s.includes('update dbo.study_daily_queues with')){
   const k=key(b.uid,b.exam,b.date);
   queues.set(k,{new_ids:b.newIds,review_ids:b.reviewIds});
   return {recordset:[],rowsAffected:[1]};
  }
  if(s.includes('update dbo.study_daily_topics with')){
   const k=key(b.uid,b.exam,b.date);
   dailyTopics.set(k,b.topic);return {recordset:[],rowsAffected:[1]};
  }
  if(s.includes("if object_id('dbo.study_daily_topics'"))return {recordset:[]};
  throw Error('Unrecognized SQL stub: '+s.slice(0,140));
 }
}
sql.Request=Request;
sql.Transaction=class{
 constructor(){this.snap=null}
 async begin(){transactions++;this.snap={questions:structuredClone(questions),queues:structuredClone(queues),topics:structuredClone(dailyTopics)}}
 async commit(){commits++}
 async rollback(){rollbacks++;for(const [dest,source] of [[questions,this.snap.questions],[queues,this.snap.queues],[dailyTopics,this.snap.topics]]){dest.clear();for(const [k,v] of source)dest.set(k,v)}}
};
const dbPath=path.resolve(__dirname,'../lib/db.js');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{sql,openAttemptsPool:async()=>({request:()=>new Request()}),cleanUid:s=>s.trim().toLowerCase(),cleanExam:s=>s.trim().toUpperCase()}};
const oauthPath=path.resolve(__dirname,'../lib/mcp-oauth-handler.js');
require.cache[oauthPath]={id:oauthPath,filename:oauthPath,loaded:true,exports:{
 origin:'https://revisao-umqs.vercel.app',
 verifyAccessToken:t=>t==='readonly'?{scope:'study:read'}:t==='writer'?{scope:'study:read study:write'}:null
}};
const mcp=require('../lib/mcp-handler.js');
const post=async(name,args,auth='writer')=>{
 const result={code:200,headers:{},setHeader(k,v){this.headers[k]=v;return this},status(code){this.code=code;return this},json(v){this.body=v;return this},end(){return this}};
 return mcp({method:'POST',headers:{authorization:'Bearer '+auth},body:{jsonrpc:'2.0',id:42,method:'tools/call',params:{name,arguments:args}}},result);
};
const data=r=>JSON.parse(r.body.result.content[0].text);
const classify=(ids,extra={})=>({user_id:'wellington',exam:'DP-300',classifications:ids.map(id=>({question_id:id,topic:'Segurança'})),...extra});
const schedule=(dates,ids=[7132])=>({user_id:'wellington',exam:'DP-300',days:dates.map((date,i)=>({date,topic:'Backup e Recuperação',new_ids:i===0?ids:[],review_ids:[]}))});

test('an actual read-only OAuth token cannot call either write tool and does not begin transactions',async()=>{
 const before=transactions;
 for(const [name,args] of [['classify_question_topics',classify([7132])],['save_study_schedule',schedule(['2099-11-01'])]]){
  const r=await post(name,args,'readonly');
  assert.equal(r.code,403);assert.equal(r.body.error,'insufficient_scope');
  assert.match(r.headers['WWW-Authenticate'],/scope="study:read study:write"/);
 }
 assert.equal(transactions,before);
});
test('read-only schedule returns non-mutating OAuth and SQL write readiness diagnostics',async()=>{
 const before=transactions;
 const r=await post('get_study_schedule',{user_id:'wellington',exam:'DP-300'},'readonly');
 assert.equal(r.code,200);
 assert.deepEqual(data(r).oauth_permissions,{study_read:true,study_write:false});
 assert.equal(data(r).write_preflight.classification_ready,true);
 assert.equal(data(r).write_preflight.schedule_ready,true);
 assert.deepEqual(data(r).days.find(d=>d.date===today)?.new_ids,JSON.parse(baselineToday.new_ids));
 assert.equal(transactions,before);
});
test('an unlabeled Outro question is classified while a manually labeled question is retained',async()=>{
 let r=await post('classify_question_topics',classify([7132,7133]));
 assert.equal(r.code,200);assert.deepEqual({saved:data(r).saved,skipped:data(r).skipped},{saved:1,skipped:1});
 assert.equal(questions.get(7132).topic,'Segurança');assert.equal(questions.get(7133).topic,'Backup e Recuperação');
 r=await post('classify_question_topics',classify([7133],{overwrite:true}));
 assert.equal(data(r).saved,1);assert.equal(questions.get(7133).topic,'Segurança');
});
test('classification validation rejects foreign IDs, duplicates, invalid topics and 101 items',async()=>{
 const previous=transactions;
 for(const args of [classify([99999]),classify([7134,7134]),classify([7134],{classifications:[{question_id:7134,topic:' '}]})]){
  const r=await post('classify_question_topics',args);
  assert.equal(r.body.result.isError,true);
 }
 const tooMany=classify([...questions.keys()].filter(x=>x!==99999).slice(0,101));
 assert.equal((await post('classify_question_topics',tooMany)).body.result.isError,true);
 assert.equal(transactions,previous);
});
test('classification rolls back on SQL failure without exposing exception contents to the client',async()=>{
 const before=questions.get(7134).topic;fault={match:'update dbo.dp300_questions',number:229,message:'database credential must not be exposed'};
 const old=console.error;let captured=[];
 console.error=(...args)=>captured.push(args);
 try{
  const r=await post('classify_question_topics',classify([7134]));
  assert.equal(r.body.result.isError,true);
  assert.doesNotMatch(JSON.stringify(r.body),/database credential/);
  assert.ok(captured.some(x=>String(x[0]).includes('[study-mcp write failure]')));
  assert.equal(questions.get(7134).topic,before);
 }finally{fault=null;console.error=old}
});
test('saving seven future days persists queues and topics but never touches today or other students',async()=>{
 const dates=['2099-11-01','2099-11-02','2099-11-03','2099-11-04','2099-11-05','2099-11-06','2099-11-07'];
 const original=structuredClone(queues.get(key('wellington','DP-300',today)));
 const r=await post('save_study_schedule',schedule(dates,[7134,7135]));
 assert.equal(r.code,200);assert.equal(data(r).saved_days,7);
 for(const date of dates){assert.ok(queues.has(key('wellington','DP-300',date)));assert.equal(dailyTopics.get(key('wellington','DP-300',date)),'Backup e Recuperação')}
 assert.deepEqual(queues.get(key('wellington','DP-300',today)),original);
 assert.equal(questions.get(99999).topic,'Outro');
});
test('schedule rejects invalid dates, unknown IDs, duplicate new questions and exam day',async()=>{
 for(const args of [
  schedule([today]),schedule(['2099-10-99']),schedule(['2099-12-31']),
  schedule(['2099-11-08'],[99999]),
  {user_id:'wellington',exam:'DP-300',days:[{date:'2099-11-09',topic:'Teste',new_ids:[7132],review_ids:[]},{date:'2099-11-10',topic:'Teste',new_ids:[7132],review_ids:[]}]},
 ]){
  const r=await post('save_study_schedule',args);
  assert.equal(r.body.result.isError,true,JSON.stringify(args));
 }
});
test('SQL failures during future-day save rollback queues and topics',async()=>{
 const date='2099-11-15';
 fault={match:'update dbo.study_daily_topics with',number:229,message:'sensitive db secrets'};
 const old=console.error;console.error=()=>{};
 try{
  const r=await post('save_study_schedule',schedule([date],[7132]));
  assert.equal(r.body.result.isError,true);
  assert.ok(!queues.has(key('wellington','DP-300',date)));
  assert.ok(!dailyTopics.has(key('wellington','DP-300',date)));
 }finally{console.error=old;fault=null}
 assert.ok(rollbacks>=1);assert.ok(commits>=1);
});
