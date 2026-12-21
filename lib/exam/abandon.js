'use strict';
const {resolveRequestUser}=require('../auth');
const {withUserContext}=require('../db');
module.exports=async(req,res)=>{
 if(req.method!=='POST')return res.status(405).json({error:'Use POST.'});
 const u=await resolveRequestUser(req);if(!u)return res.status(401).json({error:'Autenticação obrigatória.'});
 const id=req.body?.session_id;
 if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return res.status(400).json({error:'Sessão inválida.'});
 try{return await withUserContext(u.id,async c=>{
  const r=await c.query("UPDATE exam_sessions SET status='abandoned' WHERE id=$1 AND user_id=$2 AND status='in_progress' RETURNING id",[id,u.id]);
  return r.rowCount?res.status(200).json({ok:true}):res.status(404).json({error:'Simulado ativo não encontrado.'});
 });}catch(e){console.error('[exam/abandon]',e.code||e.name);return res.status(500).json({error:'Falha ao abandonar simulado.'});}
};
