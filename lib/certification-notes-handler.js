'use strict';
const {resolveRequestUser}=require('./auth');
const {normalizeExamCode,lookupCertificationId,hasCertificationAccess,withUserContext}=require('./db');
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','private,no-store');
  if(!['GET','PUT'].includes(req.method))return res.status(405).json({error:'Use GET ou PUT.'});
  const user=await resolveRequestUser(req);if(!user)return res.status(401).json({error:'Autenticação obrigatória.'});
  const exam=normalizeExamCode(req.query?.exam);if(!exam)return res.status(400).json({error:'Informe a certificação.'});
  try{return await withUserContext(user.id,async c=>{
    const cert=await lookupCertificationId(exam,c);if(!await hasCertificationAccess(c,user.id,cert))return res.status(403).json({error:'Sem acesso a esta certificação.'});
    if(req.method==='GET'){
      const r=await c.query('SELECT note_text AS text,version::text FROM certification_notes WHERE user_id=$1 AND certification_id=$2',[user.id,cert]);
      return res.status(200).json(r.rows[0]||{text:'',version:null});
    }
    const {text,version}=req.body||{};
    if(typeof text!=='string'||text.length>100000||!(version===null||typeof version==='string'&&/^[1-9][0-9]{0,14}$/.test(version)))
      return res.status(400).json({error:'Texto ou versão inválida.'});
    const r=version===null?await c.query(`INSERT INTO certification_notes(user_id,certification_id,note_text)
      VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING version::text`,[user.id,cert,text]):
      await c.query(`UPDATE certification_notes SET note_text=$3,version=version+1,updated_at=now()
      WHERE user_id=$1 AND certification_id=$2 AND version=$4 RETURNING version::text`,[user.id,cert,text,version]);
    return r.rowCount?res.status(200).json(r.rows[0]):res.status(409).json({error:'Anotação alterada em outra sessão. Recarregue antes de salvar.'});
  });}catch(e){console.error('[cert-notes]',e.code||e.name);return res.status(500).json({error:'Falha ao acessar anotações.'});}
};
