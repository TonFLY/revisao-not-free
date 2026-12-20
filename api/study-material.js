'use strict';
const {resolveRequestUser}=require('../lib/auth');
module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).json({error:'Use GET'});
  if(!await resolveRequestUser(req))return res.status(401).json({error:'Autenticacao obrigatoria.'});
  // Do not expose old public Drive links; a private material repository is a prerequisite.
  return res.status(404).json({error:'Material individual privado ainda nao disponivel.'});
};
