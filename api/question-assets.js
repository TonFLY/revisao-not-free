'use strict';
const {resolveRequestUser}=require('../lib/auth');
const {normalizeExamCode,lookupCertificationId,hasCertificationAccess,withUserContext}=require('../lib/db');
const mimeOk=(mime,b)=>{
  if(!Buffer.isBuffer(b)||b.length>3145728)return false;
  if(mime==='image/png')return b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(mime==='image/jpeg')return b[0]===255&&b[1]===216&&b[2]===255;
  if(mime==='image/gif')return ['GIF87a','GIF89a'].includes(b.subarray(0,6).toString());
  if(mime==='image/webp')return b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP';
  return false;
};
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','private,no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).json({error:'Use GET.'});
  const user=await resolveRequestUser(req);if(!user)return res.status(401).json({error:'Autenticação obrigatória.'});
  const exam=normalizeExamCode(req.query?.exam),id=Number(req.query?.id);
  if(!exam||!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:'Imagem inválida.'});
  try{return await withUserContext(user.id,async c=>{
    const cert=await lookupCertificationId(exam,c);
    if(!await hasCertificationAccess(c,user.id,cert))return res.status(403).json({error:'Sem acesso.'});
    const r=await c.query(`SELECT a.mime_type,a.data FROM question_assets a
      JOIN questions q ON q.current_version_id=a.version_id
      JOIN question_certifications qc ON qc.question_id=q.id
      WHERE a.id=$1 AND qc.certification_id=$2 AND q.status='published' AND q.license_status='authorized'
      AND a.kind='image' AND a.byte_size<=3145728`,[id,cert]);
    const a=r.rows[0];if(!a||!mimeOk(a.mime_type,a.data))return res.status(404).json({error:'Imagem não encontrada.'});
    res.setHeader('Content-Type',a.mime_type);res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");return res.status(200).end(a.data);
  });}catch(e){console.error('[question-assets]',e.code||e.name);return res.status(500).json({error:'Falha ao acessar imagem.'});}
};
module.exports.mimeOk=mimeOk;
