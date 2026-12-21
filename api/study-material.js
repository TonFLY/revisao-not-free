'use strict';
const {resolveRequestUser}=require('../lib/auth');
const {normalizeExamCode,lookupCertificationId,hasCertificationAccess,withUserContext}=require('../lib/db');
const validId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(!['GET','PUT'].includes(req.method))return res.status(405).json({error:'Use GET ou PUT.'});
  const user=await resolveRequestUser(req);
  if(!user)return res.status(401).json({error:'Autenticação obrigatória.'});
  const exam=normalizeExamCode(req.query?.exam),id=req.query?.id;
  if(!exam)return res.status(400).json({error:'Informe a certificação.'});
  if(id!==undefined&&!validId(id))return res.status(400).json({error:'Material inválido.'});
  try{
    return await withUserContext(user.id,async client=>{
      const cert=await lookupCertificationId(exam,client);
      if(!await hasCertificationAccess(client,user.id,cert))return res.status(403).json({error:'Sem acesso a esta certificação.'});
      if(req.method==='PUT'){
        const b=req.body||{};
        if(!id||typeof b.completed!=='boolean'||typeof b.notes!=='string'||b.notes.length>10000)
          return res.status(400).json({error:'Informe material, conclusão e notas válidas.'});
        const r=await client.query(`INSERT INTO study_material_progress(user_id,material_id,completed,notes)
          SELECT $1,m.id,$4,$5 FROM study_materials m JOIN study_material_contents c ON c.material_id=m.id
          WHERE m.id=$2 AND m.certification_id=$3
          ON CONFLICT(user_id,material_id) DO UPDATE SET completed=$4,notes=$5,updated_at=now()
          RETURNING material_id,completed,notes,updated_at`,[user.id,id,cert,b.completed,b.notes]);
        return r.rowCount?res.status(200).json(r.rows[0]):res.status(404).json({error:'Material não encontrado.'});
      }
      if(id&&req.query.download==='1'){
        const r=await client.query(`SELECT c.file_data,c.mime_type FROM study_materials m
          JOIN study_material_contents c ON c.material_id=m.id WHERE m.id=$1 AND m.certification_id=$2`,[id,cert]);
        const file=r.rows[0];
        if(!file||file.mime_type!=='application/pdf'||!Buffer.isBuffer(file.file_data)||file.file_data.subarray(0,5).toString()!=='%PDF-')
          return res.status(404).json({error:'Arquivo indisponível.'});
        res.setHeader('Content-Type','application/pdf');
        res.setHeader('Content-Disposition','attachment; filename="material-'+id+'.pdf"');
        res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
        return res.status(200).end(file.file_data);
      }
      const args=[user.id,cert];if(id)args.push(id);
      const r=await client.query(`SELECT m.id,m.title,m.summary,m.kind,(m.assigned_user_id IS NOT NULL) AS individual,
        (c.file_data IS NOT NULL) AS has_file,COALESCE(p.completed,false) AS completed,COALESCE(p.notes,'') AS notes
        ${id?',c.body_text':''}
        FROM study_materials m JOIN study_material_contents c ON c.material_id=m.id
        LEFT JOIN study_material_progress p ON p.material_id=m.id AND p.user_id=$1
        WHERE m.certification_id=$2 ${id?'AND m.id=$3':''} ORDER BY m.title,m.id LIMIT 250`,args);
      return id?(r.rowCount?res.status(200).json(r.rows[0]):res.status(404).json({error:'Material não encontrado.'})):res.status(200).json({materials:r.rows});
    });
  }catch(err){console.error('[materials]',err.code||err.name);return res.status(500).json({error:'Não foi possível acessar os materiais.'});}
};
