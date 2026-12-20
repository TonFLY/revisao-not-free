'use strict';
const {resolveRequestUser}=require('./auth');
const {withUserContext,setCorsHeaders}=require('./db');
module.exports=async function(req,res) {
  setCorsHeaders(req,res,'GET,OPTIONS');
  res.setHeader('Cache-Control','private,no-store');
  if(req.method==='OPTIONS')return res.status(204).end();
  if(req.method!=='GET')return res.status(405).json({error:'Use GET.'});
  const user=await resolveRequestUser(req);
  if(!user)return res.status(401).json({error:'Autenticacao obrigatoria.'});
  try {
    return await withUserContext(user.id,async client=>{
      const r=await client.query(`SELECT code,name,app_has_certification_access(id) AS accessible FROM certifications
        WHERE status='active' ORDER BY code`);
      return res.status(200).json({certifications:r.rows});
    });
  } catch(e) {
    console.error('[access]',e.code || e.name);
    return res.status(500).json({error:'Falha ao consultar acessos.'});
  }
};
