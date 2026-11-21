'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const path=require('node:path');
test('every exported assessment query excludes both decoreba topics and historical reinforcement attempts before aggregation',async()=>{
 const queries=[];let payload;
 const pool={request(){return {input(){return this},async query(query){queries.push(query);return {recordset:[]}}}},async close(){}};
 const ctx={module:{exports:{}},require:name=>{assert.equal(name,'mssql');return {connect:async()=>pool,NVarChar:n=>n}},
  process:{env:{GEMINI_SYNC_URL:'https://example.invalid'}},console,
  fetch:async(url,opts)=>{payload=JSON.parse(opts.body);return {ok:true,text:async()=> 'ok'}}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../api/gemini-sync.js'),'utf8'),ctx);
 const response={status(n){this.code=n;return this},json(x){this.body=x;return this}};
 await ctx.module.exports({method:'POST'},response);assert.equal(response.code,200);
 assert.equal(queries.length,6);
 for(const [i,q] of queries.entries()){
  if(i===4)continue; // Explicit exam-session summary is a separate data source.
  assert.match(q,/q\.topic[\s\S]*?NOT LIKE N'Decoreba%'/);
  assert.match(q,/@uid/);assert.match(q,/@exam/);
  if(i!==0)assert.match(q,/a\.study_mode[\s\S]*?<> N'decoreba'/);
 }
 const historical=queries[1];
 assert.ok(historical.indexOf("NOT LIKE N'Decoreba%'")<historical.indexOf('FROM ordered'));
 assert.equal(payload.historico.accuracy_pct,0);
 assert.equal(payload.frio.accuracy_pct,0);
});
