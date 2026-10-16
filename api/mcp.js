// MCP Streamable HTTP stateless endpoint. Read-only, allowlisted SQL queries.
const crypto=require('crypto');
const {sql,openAttemptsPool,cleanUid,cleanExam}=require('../lib/db');
const tools=[
 {name:'list_study_users',description:'List users/exams and aggregate question counts, without personal data.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
 {name:'get_study_context',description:'Get question metadata and aggregate attempts for one user and certification. Paginated, without answer keys.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}},required:['user_id','exam'],additionalProperties:false}},
 {name:'get_learning_feedback',description:'Get active subjective learning feedback for a user and exam.',inputSchema:{type:'object',properties:{user_id:{type:'string'},exam:{type:'string'}},required:['user_id','exam'],additionalProperties:false}}
];
function allowed(req){
 const expected=process.env.MCP_STUDY_TOKEN;
 const auth=String(req.headers.authorization||'');
 if(!expected||!auth.startsWith('Bearer '))return false;
 const a=Buffer.from(auth.slice(7)),b=Buffer.from(expected);
 return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
function jsonrpc(id,result){return {jsonrpc:'2.0',id,result};}
function rpcError(id,code,message){return {jsonrpc:'2.0',id,error:{code,message}};}
function params(args){
 if(typeof args.user_id!=='string'||!args.user_id.trim()||typeof args.exam!=='string'||!/^DP-\d{3}$/i.test(args.exam.trim()))throw Error('user_id e exam (DP-300) obrigatórios');
 const uid=cleanUid(args.user_id),exam=cleanExam(args.exam);
 if(uid!==args.user_id.trim().toLowerCase())throw Error('user_id inválido');
 return {uid,exam};
}
async function callTool(name,args){
 const pool=await openAttemptsPool();
 if(name==='list_study_users'){
  const r=await pool.request().query(`SELECT TOP (200) user_id,exam,COUNT(*) total_questions,
 SUM(CASE WHEN status='pendente' THEN 1 ELSE 0 END) pending_questions
 FROM dbo.dp300_questions GROUP BY user_id,exam ORDER BY user_id,exam`);
  return r.recordset;
 }
 if(name==='get_study_context'){
  const {uid,exam}=params(args);
  const offset=Number.isInteger(args.offset)?args.offset:0;
  const limit=Number.isInteger(args.limit)?args.limit:50;
  if(offset<0||offset>100000||limit<1||limit>100)throw Error('Paginação inválida');
  const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .input('offset',sql.Int,offset).input('limit',sql.Int,limit)
   .query(`SELECT q.id question_id,q.topic,q.difficulty,q.status,q.question_type,
   LEFT(q.question,2000) question,q.last_reviewed,p.exam_date,p.study_days,
   (SELECT COUNT(*) FROM dbo.question_attempts a WHERE a.user_id=q.user_id AND a.exam=q.exam AND a.question_id=q.id) attempts,
   (SELECT COUNT(*) FROM dbo.question_attempts a WHERE a.user_id=q.user_id AND a.exam=q.exam AND a.question_id=q.id AND a.is_correct=1) correct_attempts,
   (SELECT COUNT(*) FROM dbo.question_attempts a WHERE a.user_id=q.user_id AND a.exam=q.exam AND a.question_id=q.id AND a.is_correct=0) wrong_attempts
   FROM dbo.dp300_questions q LEFT JOIN dbo.study_plans p ON p.user_id=q.user_id AND p.exam=q.exam
   WHERE q.user_id=@uid AND q.exam=@exam ORDER BY q.id OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`);
  return {offset,limit,rows:r.recordset};
 }
 if(name==='get_learning_feedback'){
  const {uid,exam}=params(args);
  const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .query(`SELECT TOP (100) id,topic,difficulty_level,comment,question_id,created_at,updated_at
   FROM dbo.study_learning_feedback WHERE user_id=@uid AND exam=@exam AND is_resolved=0 ORDER BY updated_at DESC`);
  return r.recordset;
 }
 throw Error('Ferramenta desconhecida');
}
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(!allowed(req)){res.setHeader('WWW-Authenticate','Bearer realm="study-mcp"');return res.status(401).json({error:'Não autorizado'});}
 if(req.method==='GET')return res.status(405).json({error:'Use POST (MCP stateless)'});
 if(req.method!=='POST')return res.status(405).end();
 const body=req.body;
 if(!body||typeof body!=='object'||Array.isArray(body))return res.status(400).json(rpcError(null,-32600,'Invalid Request'));
 const {id,method}=body;
 if(id===undefined||id===null)return res.status(202).end(); // notifications
 res.setHeader('Content-Type','application/json; charset=utf-8');
 if(method==='initialize')return res.json(jsonrpc(id,{protocolVersion:'2025-03-26',capabilities:{tools:{listChanged:false}},serverInfo:{name:'guia-estudos-sql',version:'0.1.0'}}));
 if(method==='ping')return res.json(jsonrpc(id,{}));
 if(method==='tools/list')return res.json(jsonrpc(id,{tools}));
 if(method==='tools/call'){
  const name=body.params?.name,args=body.params?.arguments||{};
  if(!tools.some(t=>t.name===name))return res.json(rpcError(id,-32602,'Ferramenta desconhecida'));
  try{return res.json(jsonrpc(id,{content:[{type:'text',text:JSON.stringify(await callTool(name,args))}]}));}
  catch(e){console.error('[study-mcp]',e);return res.json(jsonrpc(id,{isError:true,content:[{type:'text',text:e.message==='Paginação inválida'||e.message.startsWith('user_id')?e.message:'Falha na consulta. Verifique a estrutura do banco e permissões.'}]}));}
 }
 return res.json(rpcError(id,-32601,'Method not found'));
};
