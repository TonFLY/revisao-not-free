const {sql,openAttemptsPool,cleanUid,cleanExam}=require('./db');
const levels=new Set(['difficulty','uncertain','review']);
const own=(req)=>({uid:cleanUid(req.query.uid),exam:cleanExam(req.query.exam)});
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Access-Control-Allow-Origin','*');
 res.setHeader('Access-Control-Allow-Methods','GET,POST,PATCH,DELETE,OPTIONS');
 res.setHeader('Access-Control-Allow-Headers','Content-Type');
 if(req.method==='OPTIONS')return res.status(200).end();
 if(!['GET','POST','PATCH','DELETE'].includes(req.method))return res.status(405).json({error:'Método inválido'});
 const {uid,exam}=own(req);
 try{
  const pool=await openAttemptsPool();
  if(req.method==='GET'){
   const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
    .query(`
      SELECT TOP (100) id,topic,difficulty_level,comment,question_id,is_resolved,created_at,updated_at
      FROM dbo.study_learning_feedback
      WHERE user_id=@uid AND exam=@exam
      ORDER BY is_resolved,updated_at DESC;

      SELECT DISTINCT question_id
      FROM dbo.study_learning_feedback
      WHERE user_id=@uid AND exam=@exam
        AND is_resolved=0 AND difficulty_level=N'difficulty' AND question_id IS NOT NULL;
    `);
   return res.json({feedback:r.recordset,difficulty_question_ids:r.recordsets[1].map(row=>row.question_id)});
  }
  if(req.method==='POST'){
   const b=req.body||{};
   const topic=String(b.topic||'').trim(),level=String(b.difficulty_level||'');
   const comment=String(b.comment||'').trim();
   const questionId=b.question_id==null?null:Number(b.question_id);
   if(!topic||topic.length>200||!levels.has(level)||comment.length>1000|| (questionId!==null&&(!Number.isSafeInteger(questionId)||questionId<=0)))return res.status(400).json({error:'Feedback inválido'});
   if(questionId!==null){
    const q=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('qid',sql.Int,questionId)
      .query('SELECT id FROM dbo.dp300_questions WHERE id=@qid AND user_id=@uid AND exam=@exam');
    if(!q.recordset.length)return res.status(404).json({error:'Questão não encontrada'});
   }
   const r=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
    .input('topic',sql.NVarChar(200),topic).input('level',sql.NVarChar(20),level)
    .input('comment',sql.NVarChar(1000),comment||null).input('qid',sql.Int,questionId)
    .query('INSERT INTO dbo.study_learning_feedback(user_id,exam,topic,difficulty_level,comment,question_id) OUTPUT INSERTED.id VALUES(@uid,@exam,@topic,@level,@comment,@qid)');
   return res.status(201).json({ok:true,id:r.recordset[0].id});
  }
  const id=Number(req.body?.id);
  if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:'ID inválido'});
  const request=pool.request().input('id',sql.Int,id).input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam);
  if(req.method==='DELETE'){
   const r=await request.query('DELETE FROM dbo.study_learning_feedback OUTPUT DELETED.id WHERE id=@id AND user_id=@uid AND exam=@exam');
   return res.status(r.recordset.length?200:404).json(r.recordset.length?{ok:true}:{error:'Feedback não encontrado'});
  }
  const b=req.body||{};
  if(typeof b.is_resolved!=='boolean')return res.status(400).json({error:'Informe is_resolved'});
  const r=await request.input('resolved',sql.Bit,b.is_resolved)
   .query('UPDATE dbo.study_learning_feedback SET is_resolved=@resolved,updated_at=SYSUTCDATETIME() OUTPUT INSERTED.id WHERE id=@id AND user_id=@uid AND exam=@exam');
  return res.status(r.recordset.length?200:404).json(r.recordset.length?{ok:true}:{error:'Feedback não encontrado'});
 }catch(e){console.error('[study-feedback]',e);return res.status(500).json({error:'Falha ao processar feedback. Execute sql/ai-learning-feedback.sql.'});}
};

