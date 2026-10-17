'use strict';
const {resolveStudyMaterial}=require('../lib/study-materials');
module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).json({error:'Use GET'});
  const material=resolveStudyMaterial(req.query?.uid,req.query?.exam);
  if(!material)return res.status(404).json({error:'Material individual ainda não disponível para esta certificação.'});
  return res.status(200).json(material);
};
