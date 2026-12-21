'use strict';
const db=require('./db');
const {resolveRequestUser,sessionHash}=require('./auth');
const {config}=require('./google-oidc');
const READS=new Set(['overview','users','user','certifications','materials','material','material-file','plans','subscriptions','subscription','audit','questions','question']);
const WRITES=new Set(['user-status','grant','revoke','cert-save','mat-save','mat-publish','mat-retire','plan-create','plan-status','question-review']);
const LISTS=new Set(['users','certifications','materials','plans','subscriptions','audit','questions']);
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEYS={
 'user-status':['user_id','status','expected_status','reason'],
 grant:['user_id','scope','certification','days','reason'],
 revoke:['user_id','grant_id','reason'],
 'cert-save':['code','name','status','expected_status','expected_name','reason'],
 'mat-save':['id','revision','certification','assigned_user','title','summary','kind','body_text','file_base64','reason'],
 'mat-publish':['id','revision','license_note','attested','reason'],
 'mat-retire':['id','revision','reason'],
 'plan-create':['code','name','scope','certification','price_cents','reason'],
 'plan-status':['code','active','expected_active','reason'],
 'question-review':['id','version_id','expected_status','expected_license','decision','attested','license_note','reason']
};
function validate(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['action','data'].includes(k)))return null;
 const {action}=body,d=body.data??{};
 if(!READS.has(action)&&!WRITES.has(action))return null;
 if(!d||typeof d!=='object'||Array.isArray(d))return null;
 const keys=LISTS.has(action)?['search','offset']:READS.has(action)?(action==='overview'?[]:['id']):KEYS[action];
 if(Object.keys(d).some(k=>!keys.includes(k)))return null;
 if(LISTS.has(action)){
   if(d.search!==undefined&&(typeof d.search!=='string'||d.search.length>120))return null;
   if(d.offset!==undefined&&(!Number.isSafeInteger(d.offset)||d.offset<0||d.offset>100000))return null;
 }else if(READS.has(action)&&action!=='overview'&&!ID.test(d.id||''))return null;
 if(WRITES.has(action)){
  if(typeof d.reason!=='string'||d.reason.trim().length<3||d.reason.length>500)return null;
  for(const k of ['id','user_id','assigned_user'])if(d[k]!=null&&(typeof d[k]!=='string'||!ID.test(d[k])))return null;
  for(const k of ['grant_id','version_id','revision'])if(d[k]!=null&&(typeof d[k]!=='string'||!/^\d{1,18}$/.test(d[k])))return null;
  for(const k of ['days','price_cents'])if(d[k]!==undefined&&!Number.isSafeInteger(d[k]))return null;
  for(const k of ['active','expected_active','attested'])if(d[k]!==undefined&&typeof d[k]!=='boolean')return null;
  for(const k of ['code','certification','scope','name','status','expected_status','expected_name','expected_license','title','summary','kind','body_text','file_base64','license_note','decision']){
    if(d[k]!=null&&typeof d[k]!=='string')return null;
  }
  if(d.file_base64!=null&&(d.file_base64.length>4194304||!/^[A-Za-z0-9+/]+={0,2}$/.test(d.file_base64)))return null;
 }
 return {action,data:d};
}
async function pageAccess(req){
 if(process.env.ADMIN_ENABLED!=='true')return 404;
 const u=await resolveRequestUser(req);
 if(!u)return 401;
 if(!u.roles.includes('admin'))return 403;
 // Confirm DB-side authorization also for the shell, before sending admin HTML.
 try{await db.getAdminPool().query("SELECT public.admin_rpc($1,'overview','{}'::jsonb)",[sessionHash(req)]);return 200;}
 catch(e){return e.code==='42501'?403:503;}
}
async function handler(req,res){
 res.setHeader('Cache-Control','private,no-store');
 if(process.env.ADMIN_ENABLED!=='true')return res.status(404).json({error:'Painel administrativo não habilitado.'});
 if(req.method!=='POST')return res.status(405).json({error:'Use POST.'});
 if(req.headers?.origin!==config().origin)return res.status(403).json({error:'Origem não permitida.'});
 const user=await resolveRequestUser(req);
 if(!user)return res.status(401).json({error:'Sessão expirada. Entre novamente.'});
 if(!user.roles.includes('admin'))return res.status(403).json({error:'Acesso restrito a administradores.'});
 if(req.headers?.['x-revisao-account']!==String(user.public_id))return res.status(403).json({error:'Conta alterada. Abra novamente o painel.'});
 const input=validate(req.body);
 if(!input)return res.status(400).json({error:'Ação ou campos inválidos.'});
 try{
  const r=await db.getAdminPool().query('SELECT public.admin_rpc($1,$2,$3::jsonb) AS result',[sessionHash(req),input.action,JSON.stringify(input.data)]);
  const result=r.rows[0]?.result;
  if(input.action==='material-file'){
   const bytes=Buffer.from(result.file_base64,'base64');
   if(bytes.length>10*1024*1024||bytes.subarray(0,5).toString()!=='%PDF-')return res.status(400).json({error:'PDF inválido.'});
   res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="material.pdf"');
   return res.status(200).send(bytes);
  }
  return res.status(200).json({data:result});
 }catch(e){
  if(e.code==='42501')return res.status(403).json({error:'Operação não permitida. Verifique a conta e o escopo.'});
  if(e.code==='P0002')return res.status(404).json({error:'Registro não encontrado.'});
  if(['40001','23505'].includes(e.code))return res.status(409).json({error:'Conflito: registro atualizado, acesso já existente ou contrato vigente. Atualize e verifique o estado.'});
  if(['22023','22P02','22003','22021','23514','23502','23503','22018','22001'].includes(e.code))return res.status(400).json({error:'Validação recusada: confira campos, certificação ativa, conteúdo e autorização de uso.'});
  console.error('[admin]',e.code||e.name);return res.status(503).json({error:'Não foi possível concluir a operação administrativa.'});
 }
}
module.exports={handler,pageAccess,validate,READS,WRITES};
