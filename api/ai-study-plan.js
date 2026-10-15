const crypto=require('crypto');
const {sql,openAttemptsPool,cleanUid,cleanExam}=require('../lib/db');
function authorized(req){
 const secret=process.env.AI_STUDY_PLAN_TOKEN;
 const supplied=String(req.headers.authorization||'').replace(/^Bearer\s+/i,'');
 if(!secret||!supplied)return false;
 const a=Buffer.from(secret),b=Buffer.from(supplied);
 return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
const validDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T12:00:00Z'));
const validIds=a=>Array.isArray(a)&&a.length<=1000&&a.every(n=>Number.isSafeInteger(n)&&n>0)&&new Set(a).size===a.length;
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(!authorized(req))return res.status(401).json({error:'Não autorizado'});
 if(req.method!=='POST')return res.status(405).json({error:'Use POST'});
 const items=req.body?.days;
 if(!Array.isArray(items)||!items.length||items.length>90)return res.status(400).json({error:'Envie de 1 a 90 dias'});
 const uid=cleanUid(req.body?.user_id),exam=cleanExam(req.body?.exam);
 if(!req.body?.user_id||!req.body?.exam)return res.status(400).json({error:'Usuário e exame obrigatórios'});
 const seen=new Set();
 for(const d of items){
  if(!validDate(d.date)||seen.has(d.date)||typeof d.topic!=='string'||!d.topic.trim()||d.topic.length>200||!validIds(d.new_ids)||!validIds(d.review_ids)||d.new_ids.some(id=>d.review_ids.includes(id))||String(d.rationale||'').length>1000)return res.status(400).json({error:'Plano inválido'});
  seen.add(d.date);
 }
 try{
  const pool=await openAttemptsPool();
  const ids=[...new Set(items.flatMap(d=>[...d.new_ids,...d.review_ids]))];
  const rows=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .query('SELECT id FROM dbo.dp300_questions WHERE user_id=@uid AND exam=@exam');
  const allowed=new Set(rows.recordset.map(r=>Number(r.id)));
  if(ids.some(id=>!allowed.has(id)))return res.status(400).json({error:'Há questões que não pertencem ao usuário/exame'});
  const tx=new sql.Transaction(pool);await tx.begin();
  try{
   for(const d of items){
    await new sql.Request(tx).input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
     .input('day',sql.Date,d.date).input('topic',sql.NVarChar(200),d.topic.trim())
     .input('newIds',sql.NVarChar(sql.MAX),JSON.stringify(d.new_ids))
     .input('reviewIds',sql.NVarChar(sql.MAX),JSON.stringify(d.review_ids))
     .input('rationale',sql.NVarChar(1000),d.rationale||null)
     .query(`UPDATE dbo.ai_study_plan_days WITH (UPDLOCK,SERIALIZABLE)
       SET topic=@topic,new_ids=@newIds,review_ids=@reviewIds,rationale=@rationale,updated_at=SYSUTCDATETIME()
       WHERE user_id=@uid AND exam=@exam AND study_date=@day;
       IF @@ROWCOUNT=0 INSERT INTO dbo.ai_study_plan_days(user_id,exam,study_date,topic,new_ids,review_ids,rationale)
       VALUES(@uid,@exam,@day,@topic,@newIds,@reviewIds,@rationale);`);
   }
   await tx.commit();
  }catch(e){await tx.rollback().catch(()=>{});throw e}
  return res.json({ok:true,user_id:uid,exam,days_saved:items.length});
 }catch(e){console.error('[ai-study-plan]',e);return res.status(500).json({error:'Falha ao persistir planejamento. Verifique sql/ai-study-planner.sql'});}
};
