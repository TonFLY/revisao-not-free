'use strict';
// Authenticated, allowlisted SQL Server MCP tools for admin planning.
const crypto=require('crypto');
const {sql,openAttemptsPool,cleanUid,cleanExam}=require('./db');
const oauth=require('./mcp-oauth-handler');
const scopes={read:['study:read'],write:['study:write']};
const tools=[
 {name:'get_focus_recommendations',description:'Read the AI-curated question IDs scheduled for a given day, without exposing answer keys.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'},date:{type:'string'}},required:['user_id','exam','date'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.read}]},
 {name:'save_focus_recommendations',description:'Publish a dated AI-curated queue of existing gradable question IDs. Independent of legacy exam date; never modifies answers or attempts.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'},date:{type:'string'},title:{type:'string'},rationale:{type:'string'},question_ids:{type:'array',minItems:1,maxItems:100,items:{type:'integer'}}},required:['user_id','exam','date','title','question_ids'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.write}]},
 {name:'list_study_users',description:'List users, certifications and question counts.',inputSchema:{type:'object',properties:{},additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.read}]},
 {name:'get_study_context',description:'Read question text, subject, status, attempts and exam settings for a student. Paginated; does not disclose answer keys.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}},required:['user_id','exam'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.read}]},
 {name:'get_study_ai_export',description:'Read paginated study analytics from dbo.vw_study_ai_export for a student and exam. Read-only.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'},offset:{type:'integer',minimum:0,maximum:100000},limit:{type:'integer',minimum:1,maximum:100}},required:['user_id','exam'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.read}]},
 {name:'get_topic_performance',description:'Aggregate pending, correct, incorrect and review questions, and recorded attempts, by study topic.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'}},required:['user_id','exam'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.read}]},
 {name:'get_learning_feedback',description:'Read student self-reported learning difficulties.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'}},required:['user_id','exam'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.read}]},
 {name:'get_study_schedule',description:'Get saved topics and future daily study queues.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'}},required:['user_id','exam'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.read}]},
 {name:'classify_question_topics',description:'Save AI-reviewed study topics on owned questions, without editing answers. Only empty topic fields unless overwrite=true.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'},overwrite:{type:'boolean'},classifications:{type:'array',minItems:1,maxItems:100,items:{type:'object',properties:{question_id:{type:'integer'},topic:{type:'string'}},required:['question_id','topic'],additionalProperties:false}}},required:['user_id','exam','classifications'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.write}]},
 {name:'save_study_schedule',description:'Save future daily question queues and one primary topic per day, linked to a configured plan. Preserves today and past days.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'},days:{type:'array',minItems:1,maxItems:60,items:{type:'object',properties:{date:{type:'string'},topic:{type:'string'},new_ids:{type:'array',items:{type:'integer'}},review_ids:{type:'array',items:{type:'integer'}}},required:['date','topic','new_ids','review_ids'],additionalProperties:false}}},required:['user_id','exam','days'],additionalProperties:false},securitySchemes:[{type:'oauth2',scopes:scopes.write}]}
];
const reply=(id,result)=>({jsonrpc:'2.0',id,result});
const error=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
function constantEqual(a,b){const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y)}
function auth(req){
 const bearer=String(req.headers.authorization||'').match(/^Bearer (.+)$/i)?.[1];
 if(!bearer)return null;
 const legacy=process.env.MCP_STUDY_TOKEN;
 if(legacy&&constantEqual(bearer,legacy))return {scope:'study:read study:write'};
 return oauth.verifyAccessToken(bearer);
}
function params(args){
 if(!args||typeof args.user_id!=='string'||!args.user_id.trim()||typeof args.exam!=='string'||!/^DP-\d{3}$/i.test(args.exam.trim()))throw Error('user_id e exam DP-300 são obrigatórios');
 const uid=cleanUid(args.user_id),exam=cleanExam(args.exam);
 if(uid!==args.user_id.trim().toLowerCase())throw Error('user_id inválido');
 return {uid,exam};
}
function dateValid(v){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+'T12:00:00Z');
 return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===v;
}
const todayUTC=()=>new Date().toISOString().slice(0,10);
async function ensureTopics(pool){
 await pool.request().query("IF OBJECT_ID('dbo.study_daily_topics','U') IS NULL CREATE TABLE dbo.study_daily_topics(user_id NVARCHAR(100) NOT NULL, exam NVARCHAR(40) NOT NULL, study_date DATE NOT NULL, topic NVARCHAR(200) NOT NULL, updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), CONSTRAINT PK_study_daily_topics PRIMARY KEY(user_id,exam,study_date))");
}
async function callTool(name,args){
 const pool=await openAttemptsPool();
 if(name==='list_study_users'){
  const r=await pool.request().query("SELECT TOP (200) user_id,exam,COUNT(*) total_questions,SUM(CASE WHEN status='pendente' THEN 1 ELSE 0 END) pending_questions FROM dbo.dp300_questions GROUP BY user_id,exam ORDER BY user_id,exam");
  return r.recordset;
 }
 const {uid,exam}=params(args);

 // Fila de foco da IA: separada da agenda legada, cuja exam_date pode estar desatualizada.
 if(name==='get_focus_recommendations'){
  if(!dateValid(args.date))throw Error('Data inválida');
  const existing=await pool.request().query("SELECT OBJECT_ID(N'dbo.study_ai_focus_queues',N'U') AS id");
  if(existing.recordset[0].id===null)return {user_id:uid,exam,date:args.date,queue:null};
  const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('day',sql.Date,args.date)
   .query('SELECT title,rationale,question_ids FROM dbo.study_ai_focus_queues WHERE user_id=@uid AND exam=@exam AND study_date=@day');
  const q=r.recordset[0];
  return {user_id:uid,exam,date:args.date,queue:q?{title:q.title,rationale:q.rationale,question_ids:JSON.parse(q.question_ids)}:null};
 }
 if(name==='save_focus_recommendations'){
  const ids=args.question_ids;
  if(!dateValid(args.date))throw Error('Data inválida');
  const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
  const parts=Object.fromEntries(fmt.formatToParts(new Date()).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
  const localToday=parts.year+'-'+parts.month+'-'+parts.day;
  if(args.date<localToday)throw Error('A data precisa ser hoje ou futura no horário de Brasília');
  if(typeof args.title!=='string'||!args.title.trim()||args.title.length>200)throw Error('Título inválido');
  if(args.rationale!==undefined&&(typeof args.rationale!=='string'||args.rationale.length>4000))throw Error('Justificativa inválida');
  if(!Array.isArray(ids)||ids.length<1||ids.length>100||
      ids.some(id=>!Number.isSafeInteger(id)||id<=0)||new Set(ids).size!==ids.length)throw Error('IDs inválidos ou duplicados');
  const valid=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .input('ids',sql.NVarChar(sql.MAX),JSON.stringify(ids))
   .query("SELECT q.id FROM dbo.dp300_questions q JOIN OPENJSON(@ids) j ON q.id=TRY_CONVERT(int,j.value) WHERE q.user_id=@uid AND q.exam=@exam AND (q.correct IS NOT NULL OR q.correct_json IS NOT NULL OR q.interaction_json IS NOT NULL)");
  if(valid.recordset.length!==ids.length)throw Error('Questão desconhecida, não avaliável ou não pertencente ao estudante');
  await pool.request().query("IF OBJECT_ID(N'dbo.study_ai_focus_queues',N'U') IS NULL CREATE TABLE dbo.study_ai_focus_queues(user_id NVARCHAR(100) NOT NULL,exam NVARCHAR(40) NOT NULL,study_date DATE NOT NULL,question_ids NVARCHAR(MAX) NOT NULL,title NVARCHAR(200) NOT NULL,rationale NVARCHAR(MAX) NULL,updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),CONSTRAINT PK_study_ai_focus_queues PRIMARY KEY(user_id,exam,study_date),CONSTRAINT CK_study_ai_focus_json CHECK(ISJSON(question_ids)=1))");
  const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try{
   const req=new sql.Request(tx).input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
    .input('date',sql.Date,args.date).input('title',sql.NVarChar(200),args.title.trim())
    .input('rationale',sql.NVarChar(sql.MAX),args.rationale||null)
    .input('ids',sql.NVarChar(sql.MAX),JSON.stringify(ids));
   await req.query("UPDATE dbo.study_ai_focus_queues WITH(UPDLOCK,HOLDLOCK) SET question_ids=@ids,title=@title,rationale=@rationale,updated_at=SYSUTCDATETIME() WHERE user_id=@uid AND exam=@exam AND study_date=@date; IF @@ROWCOUNT=0 INSERT INTO dbo.study_ai_focus_queues(user_id,exam,study_date,question_ids,title,rationale) SELECT @uid,@exam,@date,@ids,@title,@rationale WHERE NOT EXISTS(SELECT 1 FROM dbo.study_ai_focus_queues WITH(UPDLOCK,HOLDLOCK) WHERE user_id=@uid AND exam=@exam AND study_date=@date)");
   await tx.commit();
  }catch(e){await tx.rollback().catch(()=>{});throw e}
  return {user_id:uid,exam,date:args.date,saved_questions:ids.length,question_ids:ids};
 }
 if(name==='get_study_context'){
  const offset=args.offset===undefined?0:args.offset,limit=args.limit===undefined?50:args.limit;
  if(!Number.isInteger(offset)||offset<0||offset>100000||!Number.isInteger(limit)||limit<1||limit>100)throw Error('Paginação inválida');
  const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .input('offset',sql.Int,offset).input('limit',sql.Int,limit)
   .query("SELECT q.id question_id,q.topic,q.difficulty,q.status,q.question_type,LEFT(q.question,4000) question,q.last_reviewed,p.exam_date,p.study_days,(SELECT COUNT(*) FROM dbo.question_attempts a WHERE a.user_id=q.user_id AND a.exam=q.exam AND a.question_id=q.id) attempts,(SELECT COUNT(*) FROM dbo.question_attempts a WHERE a.user_id=q.user_id AND a.exam=q.exam AND a.question_id=q.id AND a.is_correct=1) correct_attempts,(SELECT COUNT(*) FROM dbo.question_attempts a WHERE a.user_id=q.user_id AND a.exam=q.exam AND a.question_id=q.id AND a.is_correct=0) wrong_attempts FROM dbo.dp300_questions q LEFT JOIN dbo.study_plans p ON p.user_id=q.user_id AND p.exam=q.exam WHERE q.user_id=@uid AND q.exam=@exam ORDER BY q.id OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY");
  return {user_id:uid,exam,offset,limit,rows:r.recordset};
 }
 if(name==='get_study_ai_export'){
  const offset=args.offset===undefined?0:args.offset,limit=args.limit===undefined?50:args.limit;
  if(!Number.isInteger(offset)||offset<0||offset>100000||!Number.isInteger(limit)||limit<1||limit>100)throw Error('Paginação inválida');
  const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .input('offset',sql.Int,offset).input('limit',sql.Int,limit)
   .query("SELECT * FROM dbo.vw_study_ai_export v WHERE user_id=@uid AND exam=@exam AND LTRIM(ISNULL(v.topic,N'')) COLLATE Latin1_General_100_CI_AI NOT LIKE N'Decoreba%' ORDER BY (SELECT NULL) OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY");
  return {user_id:uid,exam,offset,limit,rows:r.recordset};
 }
 if(name==='get_topic_performance'){
  const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .query("SELECT TOP (100) COALESCE(NULLIF(LTRIM(RTRIM(q.topic)),N''),N'Sem assunto') topic,COUNT(*) total_questions,SUM(CASE WHEN q.status='pendente' OR q.last_reviewed IS NULL THEN 1 ELSE 0 END) pending,SUM(CASE WHEN q.status='errei' THEN 1 ELSE 0 END) incorrect,SUM(CASE WHEN q.status='revisar' THEN 1 ELSE 0 END) review,SUM(CASE WHEN q.status='acertei' THEN 1 ELSE 0 END) correct,SUM(COALESCE(a.attempts,0)) attempts,SUM(COALESCE(a.correct_attempts,0)) correct_attempts,SUM(COALESCE(a.wrong_attempts,0)) wrong_attempts FROM dbo.dp300_questions q OUTER APPLY (SELECT COUNT(*) attempts,SUM(CASE WHEN is_correct=1 THEN 1 ELSE 0 END) correct_attempts,SUM(CASE WHEN is_correct=0 THEN 1 ELSE 0 END) wrong_attempts FROM dbo.question_attempts a WHERE a.user_id=q.user_id AND a.exam=q.exam AND a.question_id=q.id AND LTRIM(ISNULL(a.study_mode,N'')) COLLATE Latin1_General_100_CI_AI <> N'decoreba') a WHERE q.user_id=@uid AND q.exam=@exam AND LTRIM(ISNULL(q.topic,N'')) COLLATE Latin1_General_100_CI_AI NOT LIKE N'Decoreba%' GROUP BY COALESCE(NULLIF(LTRIM(RTRIM(q.topic)),N''),N'Sem assunto') ORDER BY wrong_attempts DESC,pending DESC,topic");
  return {user_id:uid,exam,topics:r.recordset};
 }
 if(name==='get_learning_feedback'){
  const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .query('SELECT TOP (100) id,topic,difficulty_level,comment,question_id,created_at,updated_at FROM dbo.study_learning_feedback WHERE user_id=@uid AND exam=@exam AND is_resolved=0 ORDER BY updated_at DESC');
  return {user_id:uid,exam,feedback:r.recordset};
 }
 if(name==='get_study_schedule'){
  const p=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .query('SELECT CONVERT(varchar(10),exam_date,23) exam_date,study_days FROM dbo.study_plans WHERE user_id=@uid AND exam=@exam');
  const q=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('today',sql.Date,todayUTC())
   .query('SELECT TOP (90) CONVERT(varchar(10),study_date,23) date,new_ids,review_ids FROM dbo.study_daily_queues WHERE user_id=@uid AND exam=@exam AND study_date>=@today ORDER BY study_date');
  let names=[];
  try{const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('today',sql.Date,todayUTC()).query('SELECT CONVERT(varchar(10),study_date,23) date,topic FROM dbo.study_daily_topics WHERE user_id=@uid AND exam=@exam AND study_date>=@today');names=r.recordset}catch(e){if(e.number!==208)throw e}
  const topics=new Map(names.map(x=>[x.date,x.topic]));
  // Non-mutating production preflight, available through an existing READ tool.
  // Reuses get_study_schedule so no MCP tool-catalog refresh is needed.
  let sqlPreflight;
  try{
   const probe=await pool.request().query(`SELECT
    CASE WHEN OBJECT_ID('dbo.dp300_questions','U') IS NOT NULL THEN 1 ELSE 0 END question_table,
    CASE WHEN COL_LENGTH('dbo.dp300_questions','topic') IS NOT NULL THEN 1 ELSE 0 END question_topic_column,
    CASE WHEN OBJECT_ID('dbo.study_daily_queues','U') IS NOT NULL THEN 1 ELSE 0 END queue_table,
    CASE WHEN OBJECT_ID('dbo.study_daily_topics','U') IS NOT NULL THEN 1 ELSE 0 END daily_topics_table,
    CASE WHEN HAS_PERMS_BY_NAME('dbo.dp300_questions','OBJECT','UPDATE')=1 THEN 1 ELSE 0 END can_update_questions,
    CASE WHEN HAS_PERMS_BY_NAME('dbo.study_daily_queues','OBJECT','INSERT')=1 AND HAS_PERMS_BY_NAME('dbo.study_daily_queues','OBJECT','UPDATE')=1 THEN 1 ELSE 0 END can_write_queues,
    CASE WHEN HAS_PERMS_BY_NAME('dbo.study_daily_topics','OBJECT','INSERT')=1 AND HAS_PERMS_BY_NAME('dbo.study_daily_topics','OBJECT','UPDATE')=1 THEN 1 ELSE 0 END can_write_daily_topics,
    CASE WHEN HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE')=1 THEN 1 ELSE 0 END can_create_tables,
    (SELECT compatibility_level FROM sys.databases WHERE database_id=DB_ID()) compatibility_level`);
   const x=probe.recordset[0]||{};
   sqlPreflight={
    question_table:x.question_table===1,question_topic_column:x.question_topic_column===1,
    queue_table:x.queue_table===1,daily_topics_table:x.daily_topics_table===1,
    can_update_questions:x.can_update_questions===1,can_write_queues:x.can_write_queues===1,
    can_write_daily_topics:x.can_write_daily_topics===1,can_create_tables:x.can_create_tables===1,
    openjson_supported:Number(x.compatibility_level)>=130
   };
   sqlPreflight.classification_ready=sqlPreflight.question_table&&sqlPreflight.question_topic_column&&sqlPreflight.can_update_questions&&sqlPreflight.openjson_supported;
   sqlPreflight.schedule_ready=sqlPreflight.queue_table&&sqlPreflight.can_write_queues&&sqlPreflight.openjson_supported&&
    (sqlPreflight.daily_topics_table?sqlPreflight.can_write_daily_topics:sqlPreflight.can_create_tables);
  }catch(e){
   console.error('[study-mcp preflight]',{error_code:e?.code||null,sql_number:e?.number??null,message:String(e?.message||e).slice(0,300)});
   sqlPreflight={available:false};
  }
  return {user_id:uid,exam,plan:p.recordset[0]||null,days:q.recordset.map(d=>({date:d.date,topic:topics.get(d.date)||null,new_ids:JSON.parse(d.new_ids),review_ids:JSON.parse(d.review_ids)})),write_preflight:sqlPreflight};
 }
 if(name==='classify_question_topics'){
  const items=args.classifications;
  if(!Array.isArray(items)||!items.length||items.length>100)throw Error('Classificações inválidas');
  const used=new Set();
  for(const x of items){
   if(!x||!Number.isSafeInteger(x.question_id)||x.question_id<=0||used.has(x.question_id)||typeof x.topic!=='string'||!x.topic.trim()||x.topic.trim().length>200)throw Error('Questão ou assunto inválido');
   used.add(x.question_id);
  }
  const ids=JSON.stringify([...used]);
  const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('ids',sql.NVarChar(sql.MAX),ids)
   .query('SELECT q.id FROM dbo.dp300_questions q INNER JOIN OPENJSON(@ids) j ON q.id=TRY_CONVERT(int,j.value) WHERE q.user_id=@uid AND q.exam=@exam');
  if(r.recordset.length!==used.size)throw Error('Uma ou mais questões não pertencem ao usuário');
  const tx=new sql.Transaction(pool);await tx.begin();
  let saved=0;
  try{
   for(const x of items){
    const r=await new sql.Request(tx).input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
     .input('qid',sql.Int,x.question_id).input('topic',sql.NVarChar(200),x.topic.trim())
     .input('overwrite',sql.Bit,args.overwrite===true)
     .query("UPDATE dbo.dp300_questions SET topic=@topic WHERE id=@qid AND user_id=@uid AND exam=@exam AND (@overwrite=1 OR topic IS NULL OR LTRIM(RTRIM(topic))=N'' OR LOWER(LTRIM(RTRIM(topic))) IN (N'outro',N'sem assunto'))");
    saved+=r.rowsAffected[0]||0;
   }
   await tx.commit();
  }catch(e){await tx.rollback().catch(()=>{});throw e}
  return {user_id:uid,exam,saved,skipped:items.length-saved};
 }
 if(name==='save_study_schedule'){
  const days=args.days;
  if(!Array.isArray(days)||!days.length||days.length>60)throw Error('Dias inválidos');
  const today=todayUTC(),dates=new Set(),allIds=new Set(),newIdsAll=new Set();
  for(const d of days){
   if(!d||!dateValid(d.date)||d.date<=today||dates.has(d.date))throw Error('Data inválida, repetida ou não futura');
   dates.add(d.date);
   if(typeof d.topic!=='string'||!d.topic.trim()||d.topic.trim().length>200)throw Error('Assunto inválido');
   if(!Array.isArray(d.new_ids)||!Array.isArray(d.review_ids)||d.new_ids.length+d.review_ids.length>100)throw Error('Quantidade inválida');
   const local=new Set();
   for(const id of [...d.new_ids,...d.review_ids]){
    if(!Number.isSafeInteger(id)||id<=0||local.has(id))throw Error('IDs inválidos ou duplicados no dia');
    allIds.add(id);local.add(id);
   }
   for(const id of d.new_ids){if(newIdsAll.has(id))throw Error('Questão nova repetida em dias diferentes');newIdsAll.add(id)}
  }
  const p=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .query('SELECT CONVERT(varchar(10),exam_date,23) exam_date,study_days FROM dbo.study_plans WHERE user_id=@uid AND exam=@exam');
  if(!p.recordset.length)throw Error('O estudante precisa configurar a data da prova e dias de estudo');
  const plan=p.recordset[0],allowedDays=new Set(plan.study_days.split(',').map(Number));
  for(const d of days)if(d.date>=plan.exam_date||!allowedDays.has(new Date(d.date+'T12:00:00Z').getUTCDay()))throw Error('Dia fora do calendário definido pelo estudante');
  if(allIds.size){
   const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
    .input('ids',sql.NVarChar(sql.MAX),JSON.stringify([...allIds]))
    .query('SELECT q.id FROM dbo.dp300_questions q INNER JOIN OPENJSON(@ids) j ON q.id=TRY_CONVERT(int,j.value) WHERE q.user_id=@uid AND q.exam=@exam AND (q.correct IS NOT NULL OR q.correct_json IS NOT NULL OR q.interaction_json IS NOT NULL)');
   if(r.recordset.length!==allIds.size)throw Error('Questão desconhecida, não avaliável ou pertencente a outro usuário');
  }
  await ensureTopics(pool);
  const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try{
   for(const d of days){
    const req=new sql.Request(tx).input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
     .input('date',sql.Date,d.date).input('topic',sql.NVarChar(200),d.topic.trim())
     .input('newIds',sql.NVarChar(sql.MAX),JSON.stringify(d.new_ids)).input('reviewIds',sql.NVarChar(sql.MAX),JSON.stringify(d.review_ids));
    await req.query("UPDATE dbo.study_daily_queues WITH(UPDLOCK,HOLDLOCK) SET new_ids=@newIds,review_ids=@reviewIds WHERE user_id=@uid AND exam=@exam AND study_date=@date AND study_date>CONVERT(date,SYSUTCDATETIME()); IF @@ROWCOUNT=0 AND @date>CONVERT(date,SYSUTCDATETIME()) INSERT INTO dbo.study_daily_queues(user_id,exam,study_date,new_ids,review_ids) SELECT @uid,@exam,@date,@newIds,@reviewIds WHERE NOT EXISTS(SELECT 1 FROM dbo.study_daily_queues WITH(UPDLOCK,HOLDLOCK) WHERE user_id=@uid AND exam=@exam AND study_date=@date)");
    await req.query("UPDATE dbo.study_daily_topics WITH(UPDLOCK,HOLDLOCK) SET topic=@topic,updated_at=SYSUTCDATETIME() WHERE user_id=@uid AND exam=@exam AND study_date=@date AND study_date>CONVERT(date,SYSUTCDATETIME()); IF @@ROWCOUNT=0 AND @date>CONVERT(date,SYSUTCDATETIME()) INSERT INTO dbo.study_daily_topics(user_id,exam,study_date,topic) SELECT @uid,@exam,@date,@topic WHERE NOT EXISTS(SELECT 1 FROM dbo.study_daily_topics WITH(UPDLOCK,HOLDLOCK) WHERE user_id=@uid AND exam=@exam AND study_date=@date)");
   }
   await tx.commit();
  }catch(e){await tx.rollback().catch(()=>{});throw e}
  return {user_id:uid,exam,saved_days:days.length,topics:days.map(d=>({date:d.date,topic:d.topic}))};
 }
 throw Error('Ferramenta desconhecida');
}
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 const identity=auth(req);
 if(!identity){
  // Ask for both permissions at initial OAuth discovery. The authorization page
  // still requires explicit admin consent and never adds a scope the client did not request.
  res.setHeader('WWW-Authenticate','Bearer resource_metadata="'+oauth.origin+'/.well-known/oauth-protected-resource", scope="study:read study:write"');
  return res.status(401).json({error:'Autenticação OAuth necessária'});
 }
 if(req.method!=='POST')return res.status(405).json({error:'Use POST (MCP stateless)'});
 const body=req.body;
 if(!body||typeof body!=='object'||Array.isArray(body)||body.jsonrpc!=='2.0')return res.status(400).json(error(null,-32600,'Invalid Request'));
 const {id,method}=body;
 if(id===undefined||id===null)return res.status(202).end();
 res.setHeader('Content-Type','application/json; charset=utf-8');
 if(method==='initialize')return res.json(reply(id,{protocolVersion:'2025-03-26',capabilities:{tools:{listChanged:true}},serverInfo:{name:'guia-estudos-sqlserver',version:'1.0.0'}}));
 if(method==='ping')return res.json(reply(id,{}));
 // Discover all tools, but never grant write permission through discovery.
 // Authorization is enforced separately for each tools/call invocation.
 if(method==='tools/list')return res.json(reply(id,{tools}));
 if(method==='tools/call'){
  const name=body.params?.name,args=body.params?.arguments||{};
  const tool=tools.find(t=>t.name===name);
  if(!tool)return res.json(error(id,-32602,'Ferramenta desconhecida'));
  const granted=new Set(String(identity.scope||'').split(' ').filter(Boolean));
  const isWrite=tool.securitySchemes[0].scopes.includes('study:write');
  if(isWrite)console.info('[study-mcp write request]',{tool:name,has_write_scope:granted.has('study:write'),item_count:Array.isArray(args.classifications)?args.classifications.length:Array.isArray(args.days)?args.days.length:null});
  if(!tool.securitySchemes[0].scopes.every(scope=>granted.has(scope))){
   // RFC 6750 / MCP OAuth step-up: clients need HTTP 403 and an actual challenge.
   const challenge='Bearer error="insufficient_scope", scope="study:read study:write", resource_metadata="'+oauth.origin+'/.well-known/oauth-protected-resource"';
   res.setHeader('WWW-Authenticate',challenge);
   return res.status(403).json({error:'insufficient_scope',error_description:'Conecte o SQLSERVER_1 com study:read e study:write para gravar planejamentos.'});
  }
  try{
   const result=await callTool(name,args);
   if(isWrite)console.info('[study-mcp write success]',{tool:name,saved:result.saved??result.saved_days??null,skipped:result.skipped??null});
   // Read-only diagnostic, without exposing OAuth tokens or administrative credentials.
   if(name==='get_study_schedule')result.oauth_permissions={study_read:granted.has('study:read'),study_write:granted.has('study:write')};
   return res.json(reply(id,{content:[{type:'text',text:JSON.stringify(result)}]}));
  }catch(e){
   if(isWrite)console.error('[study-mcp write failure]',{tool:name,error_code:e?.code||null,sql_number:e?.number??e?.originalError?.number??null,message:String(e?.message||e).slice(0,600)});
   else console.error('[study-mcp]',{tool:name,error_code:e?.code||null,message:String(e?.message||e).slice(0,300)});
   return res.json(reply(id,{isError:true,content:[{type:'text',text:/inválid|obrigatóri|não pertence|pertencente|não avaliável|não configur|desconhecida|fora do calend|repetid|expirad/i.test(e.message)?e.message:'Falha na operação SQL Server. Verifique os logs de [study-mcp write failure].'}]}));
  }
 }
 return res.json(error(id,-32601,'Method not found'));
};

