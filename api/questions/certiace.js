'use strict';
const {identity,imageUpload,rewriteQuestion,fail}=require('../../lib/certiace-package');

function createHandler({db,resolveRequestUser,normalizeCapturedQuestion,importQuestions}) {
  const log=async(userId,exam,questionId,status,error=null,ids=null)=>db.withUserContext(userId,client=>client.query(`INSERT INTO certiace_import_log(exam,question_id,status,last_error,question_ids)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (exam,question_id) DO UPDATE
    SET status=EXCLUDED.status,last_error=EXCLUDED.last_error,question_ids=EXCLUDED.question_ids,updated_at=now()`,[exam,questionId,status,error,ids ? JSON.stringify(ids) : null]));
  return async function handler(req,res) {
    db.setCorsHeaders(req,res,'GET,POST,OPTIONS');
    if(req.method==='OPTIONS')return res.status(200).end();
    if(req.method==='GET') {
      if(!/^[a-f0-9]{64}$/.test(req.query?.asset || ''))return res.status(400).json({error:'Asset inválido.'});
      const user=await resolveRequestUser(req);
      if(!user)return res.status(401).json({error:'Autenticação obrigatória.'});
      const r=await db.withUserContext(user.id, client=>client.query(`
        SELECT m.mime_type,m.data FROM certiace_media m
        JOIN certifications c ON c.code=m.exam
        WHERE m.asset_key=$1 AND (
          EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
            WHERE ur.user_id=app_user_id() AND r.code IN ('admin','editor'))
          OR (app_has_certification_access(c.id) AND EXISTS (
            SELECT 1 FROM question_assets a JOIN question_versions v ON v.id=a.version_id
            JOIN questions q ON q.id=v.question_id AND q.current_version_id=v.id
            JOIN question_certifications qc ON qc.question_id=q.id AND qc.certification_id=c.id
            WHERE a.storage_uri='/api/questions/certiace?asset='||m.asset_key::text
            AND q.status='published' AND q.license_status='authorized'
          ))
        )`,[req.query.asset]));
      if(!r.rows.length||!require('../question-assets').mimeOk(r.rows[0].mime_type,r.rows[0].data))return res.status(404).json({error:'Imagem não encontrada.'});
      res.setHeader('Content-Type',r.rows[0].mime_type);
      res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','private,no-store');
      res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; sandbox");
      return res.status(200).end(r.rows[0].data);
    }
    if(req.method!=='POST')return res.status(405).json({error:'Use GET ou POST.'});
    const user=await resolveRequestUser(req);
    if(!user)return res.status(401).json({error:'Autenticação obrigatória.'});
    if(!user.roles?.some(x=>['admin','editor'].includes(x)))return res.status(403).json({error:'Apenas administradores ou editores podem importar.'});
    let id;
    try {
      const body=req.body || {};id=identity(body);
      if(body.op==='upload') {
        const m=imageUpload(body);
        await db.withUserContext(user.id, async client=>{
          await db.resolveCertificationId(id.exam,client);
          await client.query(`INSERT INTO certiace_media(asset_key,exam,question_id,reference,sha256,mime_type,byte_size,data)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,[m.asset,m.exam,m.questionId,m.reference,m.sha256,m.mime,m.bytes.length,m.bytes]);
        });
        await log(user.id,id.exam,id.questionId,'uploaded');
        return res.status(200).json({ok:true,asset:m.asset,url:m.url,sha256:m.sha256,bytes:m.bytes.length});
      }
      if(body.op!=='import')throw fail('Operação inválida.');
      const q=body.question;
      if(!q || q.exam!==id.exam || String(q.interaction?.source?.question_id ?? q.interaction?.source?.id ?? '')!==id.questionId)throw fail('Questão não corresponde à certificação/questionId do pacote.');
      if(!['single_choice','multi_select','hotspot_dropdown','build_list','drag_drop','hot_area','yes_no_matrix'].includes(q.question_type))throw fail('Tipo desconhecido; questão mantida para revisão.',422);
      if(q.correct==null && q.correct_payload==null && q.correct_json==null)throw fail('Gabarito ausente; questão mantida para revisão.',422);
      if(!Array.isArray(body.images) || body.images.length>100)throw fail('Manifesto de imagens inválido.');
      const images=[];
      for(const input of body.images) {
        const m=(await db.withUserContext(user.id,client=>client.query('SELECT asset_key,exam,question_id,reference,sha256,mime_type,byte_size,data FROM certiace_media WHERE asset_key=$1',[input.asset]))).rows[0];
        if(!m || m.exam!==id.exam || m.question_id!==id.questionId || m.reference!==input.reference)throw fail('Recibo não corresponde à questão e referência de imagem.');
        images.push({...input,questionId:id.questionId,uploadedUrl:'/api/questions/certiace?asset='+m.asset_key,stored:m});
      }
      const declared=q.interaction?.images || [];
      if(declared.some(m=>!images.some(x=>x.reference===m.reference)))throw fail('Nem todas as imagens têm upload confirmado.');
      const normalized=normalizeCapturedQuestion(rewriteQuestion(q,images));
      const result=await importQuestions({actorUserId:user.id,defaultExam:id.exam,items:[normalized]});
      if(result.rejected || !result.question_ids?.length)throw fail('Importador recusou a questão.',422);
      await db.withUserContext(user.id, async client=>{
        for(const questionId of result.question_ids)for(const image of images) {
          const m=image.stored;
          await client.query(`INSERT INTO question_assets(version_id,kind,mime_type,sha256,byte_size,storage_uri,data)
            SELECT current_version_id,'image',$2,$3,$4,$5,$6 FROM questions WHERE id=$1
            ON CONFLICT (version_id,sha256) DO NOTHING`,[questionId,m.mime_type,m.sha256,m.byte_size,image.uploadedUrl,m.data]);
        }
      });
      await log(user.id,id.exam,id.questionId,'imported',null,result.question_ids);
      return res.status(200).json({ok:true,...result});
    } catch(e) {
      if(id)await log(user.id,id.exam,id.questionId,'failed',String(e.message).slice(0,2000)).catch(()=>{});
      return res.status(e.status || 500).json({error:e.status ? e.message : 'Falha no pacote. Reenvie para retomar; uploads confirmados são reutilizados.'});
    }
  };
}
let handler;
module.exports=async(req,res)=>{
  handler ||= createHandler({db:require('../../lib/db'),resolveRequestUser:require('../../lib/auth').resolveRequestUser,normalizeCapturedQuestion:require('../../lib/question-format').normalizeCapturedQuestion,importQuestions:require('../../lib/repositories/questions').importQuestions});
  return handler(req,res);
};
module.exports.createHandler=createHandler;
