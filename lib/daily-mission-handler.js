'use strict';
const {sql,openAttemptsPool,cleanUid,cleanExam}=require('./db');
const {classifyStudyQuestion}=require('./ai-topic-classifier');
const {buildDailyMission,DAYS,EXAM_DATE}=require('./daily-mission');
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Access-Control-Allow-Origin','*');
 res.setHeader('Access-Control-Allow-Methods','GET,OPTIONS');
 res.setHeader('Access-Control-Allow-Headers','Content-Type');
 if(req.method==='OPTIONS')return res.status(200).end();
 if(req.method!=='GET')return res.status(405).json({error:'Use GET'});
 const uid=cleanUid(req.query.uid),exam=cleanExam(req.query.exam);
 if(exam!=='DP-300')return res.status(400).json({error:'Esta missão é exclusiva da DP-300.'});
 const passes=Number(req.query.passes||2);
 if(![2,3].includes(passes))return res.status(400).json({error:'Selecione 2 ou 3 voltas.'});
 const date=String(req.query.date||DAYS[0]);
 if(!DAYS.includes(date))return res.status(400).json({error:'Data fora da reta final.'});
 const rawOffset=Number(req.query.tz_offset);
 const offset=Number.isInteger(rawOffset)&&Math.abs(rawOffset)<=840?rawOffset:180;
 try{
  const pool=await openAttemptsPool();
  const result=await pool.request()
   .input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .query(`SELECT id,topic,question,domain_code,exam_keyword,status
     FROM dbo.dp300_questions
     WHERE user_id=@uid AND exam=@exam
       AND LTRIM(ISNULL(topic,N'')) NOT LIKE N'Decoreba%'
       AND (correct IS NOT NULL OR correct_json IS NOT NULL OR interaction_json IS NOT NULL)
     ORDER BY id;`);
  const questions=result.recordset.map(q=>{
   const category=classifyStudyQuestion(q);
   return {id:q.id,topic:q.topic,status:q.status,
    domain:category?.domain||'other',category:category?.category||q.topic||'Outros'};
  });
  const history=await pool.request()
   .input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
   .input('offset',sql.Int,offset).input('start',sql.Date,DAYS[0]).input('end',sql.Date,EXAM_DATE)
   .query(`;WITH attempts AS (
    SELECT question_id,study_mode,is_correct,
     ROW_NUMBER() OVER(PARTITION BY question_id,study_mode ORDER BY answered_at DESC,attempt_id DESC) AS rn
    FROM dbo.question_attempts
    WHERE user_id=@uid AND exam=@exam
     AND study_mode IN (N'daily23-p1',N'daily23-p2',N'daily23-p3')
     AND answered_at >= DATEADD(minute,@offset,CAST(@start AS datetime2))
     AND answered_at < DATEADD(minute,@offset,CAST(@end AS datetime2))
   )
   SELECT question_id,study_mode,is_correct FROM attempts WHERE rn=1;`);
  const mission=buildDailyMission({questions,attempts:history.recordset,passes});
  return res.status(200).json({
   ...mission,date,user_id:uid,exam,
   source:'sql-server-question-bank',
   note:'Inclui questões avaliáveis do banco atual. Respostas são contadas apenas quando feitas pela missão. Nenhum dado é alterado nesta consulta.'
  });
 }catch(err){
  console.error('[daily-mission]',err?.code||err?.number||err?.message);
  return res.status(500).json({error:'Não foi possível montar a missão. Tente novamente.'});
 }
};
