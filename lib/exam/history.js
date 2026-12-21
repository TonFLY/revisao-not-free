'use strict';
const {resolveRequestUser}=require('../auth');
const {normalizeExamCode,lookupCertificationId,hasCertificationAccess,withUserContext}=require('../db');
module.exports=async(req,res)=>{
  if(req.method!=='GET')return res.status(405).json({error:'Use GET.'});
  const u=await resolveRequestUser(req);if(!u)return res.status(401).json({error:'Autenticação obrigatória.'});
  const exam=normalizeExamCode(req.query?.exam);if(!exam)return res.status(400).json({error:'Informe a certificação.'});
  try{return await withUserContext(u.id,async c=>{
    const cert=await lookupCertificationId(exam,c);if(!await hasCertificationAccess(c,u.id,cert))return res.status(403).json({error:'Sem acesso a esta certificação.'});
    const r=await c.query(`SELECT id AS session_id,status,question_count,duration_minutes,started_at,submitted_at,raw_score_pct,
      started_at+duration_minutes*interval '1 minute' AS expires_at
      FROM exam_sessions WHERE user_id=$1 AND certification_id=$2 ORDER BY started_at DESC LIMIT 20`,[u.id,cert]);
    return res.status(200).json({sessions:r.rows});
  });}catch(e){console.error('[exam/history]',e.code||e.name);return res.status(500).json({error:'Falha ao acessar simulados.'});}
};
