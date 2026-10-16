'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const path=require('node:path');

process.env.MCP_STUDY_TOKEN='a'.repeat(64);
delete process.env.MCP_OAUTH_ADMIN_PASSWORD;

const codes=new Map(),refreshTokens=new Map(),topics=new Map();
let writes=0;
const T=()=>null;
const sql={NVarChar:T,Char:T,VarChar:T,Int:1,Bit:1,Date:1,MAX:100000,ISOLATION_LEVEL:{SERIALIZABLE:4}};
class Request{
 constructor(){this.bindings={}}
 input(name,type,value){this.bindings[name]=value;return this}
 async query(query){
  const b=this.bindings,s=String(query).toLowerCase();
  if(s.includes('insert into dbo.mcp_oauth_codes')){
   codes.set(b.hash,{client_id:b.client,redirect_uri:b.redirect,challenge:b.challenge,resource:b.resource,scope:b.scope});
   return {recordset:[]};
  }
  if(s.includes('delete from dbo.mcp_oauth_codes')){
   const c=codes.get(b.hash);codes.delete(b.hash);
   return {recordset:c&&c.client_id===b.client&&c.redirect_uri===b.redirect&&c.resource===b.resource?[{challenge:c.challenge,scope:c.scope}]:[]};
  }
  if(s.includes('insert into dbo.mcp_oauth_refresh')){
   refreshTokens.set(b.hash,{client_id:b.client,resource:b.resource,scope:b.scope});return {recordset:[]};
  }
  if(s.includes('delete from dbo.mcp_oauth_refresh')){
   const c=refreshTokens.get(b.hash);refreshTokens.delete(b.hash);
   return {recordset:c&&c.client_id===b.client&&c.resource===b.resource?[{scope:c.scope}]:[]};
  }
  if(s.includes('select convert(varchar(10),exam_date,23)')&&s.includes('from dbo.study_plans')){
   return {recordset:[{exam_date:'2028-12-31',study_days:'0,1,2,3,4,5,6'}]};
  }
  if(s.includes('from dbo.dp300_questions q inner join openjson')){
   return {recordset:JSON.parse(b.ids).map(id=>({id}))};
  }
  if(s.includes('select top (100)')&&s.includes('group by'))return {recordset:[{topic:'Backup',incorrect:5,pending:3}]};
  if(s.includes('from dbo.study_daily_queues where'))return {recordset:[]};
  if(s.includes('from dbo.study_daily_topics where'))return {recordset:[]};
  if(s.includes('update dbo.study_daily_queues')||s.includes('update dbo.study_daily_topics')){writes++;return {recordset:[],rowsAffected:[1]}}
  return {recordset:[],rowsAffected:[1]};
 }
}
sql.Request=Request;
sql.Transaction=class{async begin(){}async commit(){}async rollback(){}};
const dbPath=path.resolve(__dirname,'../lib/db.js');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{
 sql,openAttemptsPool:async()=>({request:()=>new Request()}),
 cleanUid:s=>s.trim().toLowerCase(),cleanExam:s=>s.trim().toUpperCase()
}};
const oauth=require('../lib/mcp-oauth-handler');
const mcp=require('../lib/mcp-handler');
function res(){
 return {code:200,headers:{},setHeader(k,v){this.headers[k]=v;return this},
 status(v){this.code=v;return this},json(v){this.body=v;return this},
 send(v){this.body=v;return this},redirect(c,u){this.code=c;this.location=u;return this},end(){return this}};
}
const run=(f,method,query={},body={},headers={})=>f({method,query,body,headers},res());
const callback='https://chatgpt.com/connector_platform_oauth_redirect';
const verifier='v'.repeat(60);
const challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
test('OAuth metadata, protected resource and DCR advertise PKCE',async()=>{
 const readiness=await run(oauth,'GET',{kind:'health'});
 assert.equal(readiness.code,200);
 assert.equal(readiness.body.oauth_ready,true);
 assert.equal(readiness.body.issuer,oauth.origin);
 const pr=await run(oauth,'GET',{kind:'resource'});
 assert.equal(pr.code,200);assert.equal(pr.body.resource,oauth.resource);
 const md=await run(oauth,'GET',{kind:'metadata'});
 assert.equal(md.body.issuer,oauth.origin);assert.ok(md.body.code_challenge_methods_supported.includes('S256'));
 const bad=await run(oauth,'POST',{kind:'register'},{redirect_uris:['https://attacker.test/callback']});
 assert.equal(bad.code,400);
});
test('admin password, PKCE, one-time code, token verification and rotating refresh',async()=>{
 const reg=await run(oauth,'POST',{kind:'register'},{redirect_uris:[callback],token_endpoint_auth_method:'none'});
 assert.equal(reg.code,201);
 const client_id=reg.body.client_id;
 const args={kind:'authorize',client_id,redirect_uri:callback,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',resource:oauth.resource,scope:'study:read study:write',state:'xyz'};
 const page=await run(oauth,'GET',args);
 assert.equal(page.code,200);
 assert.match(page.body,/classificar assuntos e salvar planejamentos/);
 const csp=page.headers['Content-Security-Policy'];
 assert.match(csp,/form-action 'self' https:\/\/revisao-umqs\.vercel\.app https:\/\/chatgpt\.com;/);
 assert.doesNotMatch(csp,/form-action[^;]*\*/);
 assert.match(page.body,/action="\/oauth\/authorize"/);
 const signed=page.body.match(/name="request" value="([^"]+)"/)[1];
 const denied=await run(oauth,'POST',{kind:'authorize'},{request:signed,password:'wrong'});
 assert.equal(denied.code,403);
 const authorized=await run(oauth,'POST',{kind:'authorize'},{request:signed,password:process.env.MCP_STUDY_TOKEN});
 assert.equal(authorized.code,302);
 const redirect=new URL(authorized.location),code=redirect.searchParams.get('code');
 assert.equal(redirect.searchParams.get('state'),'xyz');
 assert.equal(redirect.searchParams.get('iss'),oauth.origin);
 const tokenReq={grant_type:'authorization_code',client_id,code,code_verifier:verifier,redirect_uri:callback,resource:oauth.resource};
 const granted=await run(oauth,'POST',{kind:'token'},tokenReq);
 assert.equal(granted.code,200);
 assert.equal(oauth.verifyAccessToken(granted.body.access_token).aud,oauth.resource);
 const replay=await run(oauth,'POST',{kind:'token'},tokenReq);
 assert.equal(replay.code,400);
 const refreshReq={grant_type:'refresh_token',client_id,refresh_token:granted.body.refresh_token,resource:oauth.resource};
 const renewed=await run(oauth,'POST',{kind:'token'},refreshReq);
 assert.equal(renewed.code,200);
 const reused=await run(oauth,'POST',{kind:'token'},refreshReq);
 assert.equal(reused.code,400);
 const noAuth=await run(mcp,'POST',{}, {jsonrpc:'2.0',id:1,method:'tools/list'});
 assert.equal(noAuth.code,401);
 assert.ok(noAuth.headers['WWW-Authenticate'].includes('oauth-protected-resource'));
 assert.match(noAuth.headers['WWW-Authenticate'],/scope="study:read study:write"/);
 const list=await run(mcp,'POST',{}, {jsonrpc:'2.0',id:2,method:'tools/list'},{authorization:'Bearer '+renewed.body.access_token});
 assert.equal(list.code,200);
 assert.ok(list.body.result.tools.some(t=>t.name==='save_study_schedule'));
 assert.ok(list.body.result.tools.some(t=>t.name==='classify_question_topics'));
 const readArgs={...args,scope:'study:read',state:'read-only'};
 const readPage=await run(oauth,'GET',readArgs);
 assert.match(readPage.body,/somente leitura/);
 const readSigned=readPage.body.match(/name="request" value="([^"]+)"/)[1];
 const readAuthorized=await run(oauth,'POST',{kind:'authorize'},{request:readSigned,password:process.env.MCP_STUDY_TOKEN});
 const readCode=new URL(readAuthorized.location).searchParams.get('code');
 const readToken=await run(oauth,'POST',{kind:'token'},{...tokenReq,code:readCode});
 assert.equal(readToken.code,200);
 const readHeaders={authorization:'Bearer '+readToken.body.access_token};
 const discover=await run(mcp,'POST',{}, {jsonrpc:'2.0',id:9,method:'tools/list'},readHeaders);
 assert.equal(discover.code,200);
 assert.ok(discover.body.result.tools.some(t=>t.name==='save_study_schedule'),'Write tools must be discoverable for OAuth upgrade');
 const blocked=await run(mcp,'POST',{}, {jsonrpc:'2.0',id:10,method:'tools/call',params:{name:'save_study_schedule',arguments:{user_id:'wellington',exam:'DP-300',days:[]}}},readHeaders);
 assert.equal(blocked.code,403);
 assert.equal(blocked.body.error,'insufficient_scope');
 assert.match(blocked.headers['WWW-Authenticate'],/scope="study:read study:write"/);
 const status=await run(mcp,'POST',{}, {jsonrpc:'2.0',id:11,method:'tools/call',params:{name:'get_study_schedule',arguments:{user_id:'wellington',exam:'DP-300'}}},readHeaders);
 assert.equal(status.code,200);
 assert.deepEqual(JSON.parse(status.body.result.content[0].text).oauth_permissions,{study_read:true,study_write:false});
});

test('classification accepts unlabeled Outro topics without overwriting manually classified topics',async()=>{
 const bearer='Bearer '+process.env.MCP_STUDY_TOKEN;
 const request={jsonrpc:'2.0',id:20,method:'tools/call',params:{name:'classify_question_topics',arguments:{user_id:'wellington',exam:'DP-300',classifications:[{question_id:7132,topic:'Desempenho e Otimização'}]}}};
 const accepted=await run(mcp,'POST',{},request,{authorization:bearer});
 assert.equal(accepted.code,200);
 assert.equal(JSON.parse(accepted.body.result.content[0].text).saved,1);
 // The SQL UPDATE must preserve named topics but allow the default placeholder.
 const handler=require('node:fs').readFileSync(path.resolve(__dirname,'../lib/mcp-handler.js'),'utf8');
 assert.match(handler,/LOWER\(LTRIM\(RTRIM\(topic\)\)\) IN \(N'outro',N'sem assunto'\)/);
 assert.match(handler,/@overwrite=1 OR topic IS NULL/);
});

test('study schedule rejects invalid dates and persists future topics',async()=>{
 const bearer='Bearer '+process.env.MCP_STUDY_TOKEN;
 const base={jsonrpc:'2.0',method:'tools/call',params:{name:'save_study_schedule',arguments:{user_id:'aluno',exam:'DP-300',days:[{date:'2028-10-17',topic:'Backup',new_ids:[1],review_ids:[2]}]}}};
 const invalid=JSON.parse(JSON.stringify(base));invalid.id=3;invalid.params.arguments.days[0].date='2026-02-30';
 const bad=await run(mcp,'POST',{},invalid,{authorization:bearer});
 assert.equal(bad.body.result.isError,true);
 base.id=4;
 const saved=await run(mcp,'POST',{},base,{authorization:bearer});
 assert.equal(saved.body.result.isError,undefined);
 assert.equal(JSON.parse(saved.body.result.content[0].text).saved_days,1);
 assert.ok(writes>=2);
});
