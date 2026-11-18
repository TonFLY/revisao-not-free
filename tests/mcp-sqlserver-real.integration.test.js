'use strict';
// Ephemeral real SQL Server acceptance test. Never connects to production.
const test=require('node:test');
const assert=require('node:assert/strict');
const sql=require('mssql');
const enabled=process.env.RUN_SQLSERVER_INTEGRATION==='1';
test('real SQL Server: permissions, classification, seven-day study plan and preserved history',{skip:!enabled,timeout:180000},async t=>{
 const password=process.env.SQLSERVER_CI_PASSWORD;
 assert.ok(password&&password.length>=8);
 const base={server:'127.0.0.1',port:1433,user:'sa',password,connectionTimeout:10000,requestTimeout:20000,options:{encrypt:false,trustServerCertificate:true}};
 let admin;
 for(let i=0;i<45;i++){
  try{admin=new sql.ConnectionPool({...base,database:'master'});await admin.connect();break}
  catch(e){if(admin)await admin.close().catch(()=>{});if(i===44)throw e;await new Promise(r=>setTimeout(r,2000))}
 }
 try{await admin.request().query("IF DB_ID('McpStudyCiTest') IS NULL CREATE DATABASE McpStudyCiTest")}
 finally{await admin.close()}
 process.env.DB_HOST='127.0.0.1';process.env.DB_PORT='1433';process.env.DB_NAME='McpStudyCiTest';
 process.env.DB_USER='sa';process.env.DB_PASSWORD=password;
 process.env.MCP_STUDY_TOKEN='ephemeral-acceptance-only-token-2026-ci-1234567890';
 const pool=await require('../lib/db').openAttemptsPool();
 await t.test('one UTF-8 note per profile, including replacement, clearing and concurrent edits', async () => {
   const notes = require('../api/study-plan');
   async function callNotes(method, uid, body, exam = 'DP-600') {
     const res = {
       setHeader() {}, status(code) { this.code = code; return this; },
       json(value) { this.body = value; return this; }, end() { return this; }
     };
     return notes({ method, query: { mode: 'notes', uid, exam }, body }, res);
   }
   assert.equal((await callNotes('GET', 'outro')).code, 403);
   assert.equal((await callNotes('PUT', 'outro', { text: 'x', version: null })).code, 403);
   assert.equal((await callNotes('GET', undefined)).code, 403);
   assert.equal((await callNotes('PUT', 'wellington', { text: null, version: null })).code, 400);
   assert.deepEqual((await callNotes('GET', 'wellington')).body, { text: '', version: null });
   const long = '  ação, visão, 漢字, 📝\n'.repeat(600);
   const [first, competing] = await Promise.all([long, 'segundo'].map(text =>
     callNotes('PUT', 'wellington', { text, version: null })));
   assert.deepEqual([first.code, competing.code].sort(), [200, 409]);
   const initial = await callNotes('GET', 'wellington', undefined, 'DP-300');
   assert.equal(initial.body.text, first.code === 200 ? long : 'segundo');
   assert.match(initial.body.version, /^[0-9A-F]{16}$/);
   const replacement = { text: long + '  ', version: initial.body.version };
   const saved = await callNotes('PUT', 'wellington', replacement);
   assert.equal(saved.code, 200);
   assert.deepEqual((await callNotes('PUT', 'wellington', replacement)).body, saved.body);
   assert.equal((await callNotes('PUT', 'wellington', { ...replacement, text: 'antigo' })).code, 409);
   assert.equal((await callNotes('GET', 'wellington')).body.text, replacement.text);
   assert.equal((await callNotes('PUT', 'wellington', { ...saved.body, text: '' })).code, 200);
   assert.equal((await callNotes('GET', 'wellington')).body.text, '');
   const count = await pool.request().query('SELECT COUNT(*) AS n FROM dbo.study_notes');
   assert.equal(count.recordset[0].n, 1);
 });
 await pool.request().batch([
  "CREATE TABLE dbo.dp300_questions(id INT NOT NULL PRIMARY KEY,user_id NVARCHAR(100) NOT NULL,exam NVARCHAR(40) NOT NULL,topic NVARCHAR(200) NULL,difficulty NVARCHAR(100) NULL,status NVARCHAR(20) NULL,question_type NVARCHAR(100) NULL,question NVARCHAR(MAX) NULL,last_reviewed DATETIME2 NULL,correct NVARCHAR(MAX) NULL,correct_json NVARCHAR(MAX) NULL,interaction_json NVARCHAR(MAX) NULL)",
  "CREATE TABLE dbo.study_plans(user_id NVARCHAR(100) NOT NULL,exam NVARCHAR(40) NOT NULL,exam_date DATE NOT NULL,study_days NVARCHAR(30) NOT NULL,PRIMARY KEY(user_id,exam))",
  "CREATE TABLE dbo.study_daily_queues(user_id NVARCHAR(100) NOT NULL,exam NVARCHAR(40) NOT NULL,study_date DATE NOT NULL,new_ids NVARCHAR(MAX) NOT NULL,review_ids NVARCHAR(MAX) NOT NULL,PRIMARY KEY(user_id,exam,study_date))",
  "CREATE TABLE dbo.question_attempts(id INT IDENTITY PRIMARY KEY,user_id NVARCHAR(100) NOT NULL,exam NVARCHAR(40) NOT NULL,question_id INT NOT NULL,is_correct BIT NOT NULL,answered_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME())",
  "CREATE TABLE dbo.study_learning_feedback(id INT IDENTITY PRIMARY KEY,user_id NVARCHAR(100),exam NVARCHAR(40),topic NVARCHAR(200),difficulty_level NVARCHAR(100),comment NVARCHAR(MAX),question_id INT,created_at DATETIME2,updated_at DATETIME2,is_resolved BIT DEFAULT 0)"
 ].join(';\n'));
 const dateString=d=>d.toISOString().slice(0,10),future=shift=>{const d=new Date();d.setUTCDate(d.getUTCDate()+shift);return dateString(d)};
 const dates=Array.from({length:7},(_,i)=>future(i+1)),today=future(0);
 await pool.request().input('exam',sql.Date,future(29)).query([
  "INSERT dbo.study_plans(user_id,exam,exam_date,study_days) VALUES(N'wellington',N'DP-300',@exam,N'0,1,2,3,4,5,6')",
  "INSERT dbo.dp300_questions(id,user_id,exam,topic,status,question,correct) VALUES(7132,N'wellington',N'DP-300',N'Outro',N'pendente',N'Pergunta teste',N'A'),(7133,N'wellington',N'DP-300',N'Backup',N'pendente',N'Pergunta teste',N'A'),(7134,N'wellington',N'DP-300',N'Outro',N'pendente',N'Pergunta teste',N'A'),(9999,N'outroaluno',N'DP-300',N'Outro',N'pendente',N'Pergunta teste',N'A')",
  "INSERT dbo.question_attempts(user_id,exam,question_id,is_correct) VALUES(N'wellington',N'DP-300',7132,0)"
 ].join(';\n'));
 await pool.request().input('day',sql.Date,today).query("INSERT dbo.study_daily_queues(user_id,exam,study_date,new_ids,review_ids) VALUES(N'wellington',N'DP-300',@day,N'[7132,7133]',N'[7134]')");
 // Full REAL OAuth flow against the disposable database, not the legacy admin bearer.
 const oauth=require('../lib/mcp-oauth-handler.js'),crypto=require('node:crypto');
 const invokeOAuth=async(method,kind,body={},query={})=>{
  const res={code:200,headers:{},setHeader(k,v){this.headers[k]=v;return this},status(c){this.code=c;return this},json(value){this.body=value;return this},send(value){this.body=value;return this},redirect(c,url){this.code=c;this.location=url;return this},end(){return this}};
  return oauth({method,query:{...query,kind},body,headers:{}},res);
 };
 const callback='https://chatgpt.com/connector_platform_oauth_redirect';
 const reg=await invokeOAuth('POST','register',{redirect_uris:[callback],token_endpoint_auth_method:'none'});
 assert.equal(reg.code,201,JSON.stringify(reg.body));
 const client_id=reg.body.client_id,verifier='v'.repeat(60);
 const challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
 const grant=async scope=>{
  const req={client_id,redirect_uri:callback,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',resource:oauth.resource,scope,state:'integration-test'};
  const page=await invokeOAuth('GET','authorize',{},req);
  assert.equal(page.code,200);
  const signed=page.body.match(/name="request" value="([^"]+)"/)[1];
  const approved=await invokeOAuth('POST','authorize',{request:signed,password:process.env.MCP_STUDY_TOKEN});
  assert.equal(approved.code,302,JSON.stringify(approved.body));
  const code=new URL(approved.location).searchParams.get('code');
  const result=await invokeOAuth('POST','token',{grant_type:'authorization_code',client_id,code,code_verifier:verifier,redirect_uri:callback,resource:oauth.resource});
  assert.equal(result.code,200,JSON.stringify(result.body));
  assert.equal(result.body.scope,scope);
  return result.body.access_token;
 };
 const writerToken=await grant('study:read study:write'),readerToken=await grant('study:read');
 const handler=require('../lib/mcp-handler.js');
 const call=async(name,args,token=writerToken)=>{
  const res={code:200,headers:{},setHeader(k,v){this.headers[k]=v;return this},status(c){this.code=c;return this},json(body){this.body=body;return this},end(){return this}};
  return handler({method:'POST',headers:{authorization:'Bearer '+token},body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}},res);
 };
 const out=r=>JSON.parse(r.body.result.content[0].text),identity={user_id:'wellington',exam:'DP-300'};
 // Read-only OAuth must remain incapable of writes even if the tool is discoverable.
 let denied=await call('save_study_schedule',{...identity,days:[{date:dates[0],topic:'Teste',new_ids:[],review_ids:[]}]},readerToken);
 assert.equal(denied.code,403);assert.equal(denied.body.error,'insufficient_scope');
 const readonly=await call('get_study_schedule',identity,readerToken);
 assert.equal(out(readonly).oauth_permissions.study_write,false);
 let r=await call('get_study_schedule',identity);
 assert.equal(r.code,200);
 assert.equal(out(r).oauth_permissions.study_write,true);
 assert.equal(out(r).write_preflight.classification_ready,true);
 assert.equal(out(r).write_preflight.schedule_ready,true);
 assert.equal(out(r).write_preflight.daily_topics_table,false);
 r=await call('classify_question_topics',{...identity,classifications:[{question_id:7132,topic:'Segurança'},{question_id:7133,topic:'Segurança'}]});
 assert.equal(r.code,200);assert.equal(out(r).saved,1);assert.equal(out(r).skipped,1);
 const topics=await pool.request().query('SELECT id,topic FROM dbo.dp300_questions ORDER BY id');
 assert.equal(topics.recordset.find(x=>x.id===7132).topic,'Segurança');
 assert.equal(topics.recordset.find(x=>x.id===7133).topic,'Backup');
 assert.equal(topics.recordset.find(x=>x.id===9999).topic,'Outro');
 r=await call('classify_question_topics',{...identity,classifications:[{question_id:9999,topic:'Não autorizado'}]});
 assert.equal(r.body.result.isError,true);
 const dayRows=dates.map((date,i)=>({date,topic:'Segurança',new_ids:i===0?[7134]:[],review_ids:i===1?[7132]:[]}));
 r=await call('save_study_schedule',{...identity,days:dayRows});
 assert.equal(r.code,200,JSON.stringify(r.body));assert.equal(out(r).saved_days,7);
 const saved=await pool.request().query("SELECT topic FROM dbo.study_daily_topics WHERE user_id=N'wellington'");
 assert.equal(saved.recordset.length,7);
 const current=await pool.request().input('day',sql.Date,today).query("SELECT new_ids,review_ids FROM dbo.study_daily_queues WHERE user_id=N'wellington' AND exam=N'DP-300' AND study_date=@day");
 assert.equal(current.recordset[0].new_ids,'[7132,7133]');assert.equal(current.recordset[0].review_ids,'[7134]');
 const attempts=await pool.request().query("SELECT COUNT(*) count FROM dbo.question_attempts WHERE user_id=N'wellington'");
 assert.equal(attempts.recordset[0].count,1);
 r=await call('get_study_schedule',identity);
 assert.equal(out(r).days.filter(x=>dates.includes(x.date)).length,7);
 assert.equal(out(r).write_preflight.schedule_ready,true);
 // Ownership is validated for the entire batch before any future row is mutated.
 r=await call('save_study_schedule',{...identity,days:[{date:future(15),topic:'Teste',new_ids:[7132],review_ids:[]},{date:future(16),topic:'Teste',new_ids:[9999],review_ids:[]}]});
 assert.equal(r.body.result.isError,true);
 const untouched=await pool.request().input('day',sql.Date,future(15)).query("SELECT COUNT(*) count FROM dbo.study_daily_queues WHERE user_id=N'wellington' AND study_date=@day");
 assert.equal(untouched.recordset[0].count,0);
 await pool.close();
});
