'use strict';
const {resolveRequestUser}=require('./auth');
const {normalizeExamCode,lookupCertificationId,hasCertificationAccess,withUserContext}=require('./db');
module.exports=async(req,res)=>{
 if(req.method!=='GET')return res.status(405).json({error:'Use GET.'});
 const u=await resolveRequestUser(req);if(!u)return res.status(401).json({error:'Autenticação obrigatória.'});
 const exam=normalizeExamCode(req.query?.exam);if(!exam)return res.status(400).json({error:'Informe a certificação.'});
 try{return await withUserContext(u.id,async c=>{
  const cert=await lookupCertificationId(exam,c);if(!await hasCertificationAccess(c,u.id,cert))return res.status(403).json({error:'Sem acesso à certificação.'});
  const r=await c.query(`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE EXISTS(SELECT 1 FROM question_attempts a WHERE a.user_id=$1 AND a.certification_id=$2 AND a.question_version_id=q.current_version_id))::int AS answered,
    count(*) FILTER(WHERE p.favorite)::int AS favorites
    FROM question_certifications qc JOIN questions q ON q.id=qc.question_id AND q.status='published' AND q.license_status='authorized'
    LEFT JOIN certification_question_progress p ON p.question_id=q.id AND p.certification_id=$2 AND p.user_id=$1
    WHERE qc.certification_id=$2`,[u.id,cert]);
  const a=await c.query(`SELECT count(*)::int AS attempts,count(*) FILTER(WHERE a.is_correct)::int AS correct
   FROM question_attempts a JOIN questions q ON q.id=a.question_id AND q.status='published' AND q.license_status='authorized'
   WHERE a.user_id=$1 AND a.certification_id=$2`,[u.id,cert]);
  return res.status(200).json({...r.rows[0],...a.rows[0]});
 });}catch(e){console.error('[study-summary]',e.code||e.name);return res.status(500).json({error:'Falha ao consultar progresso.'});}
};
