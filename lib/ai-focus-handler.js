
'use strict';
const {sql,openAttemptsPool,cleanUid,cleanExam}=require('./db');
const seed=require('../public/ai-recommendations/2026-11-23-wellington-DP-300.json');
const collections=require('../public/ai-collections');
const {classifyStudyQuestion}=require('./ai-topic-classifier');
const validDay=d=>{if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d))return false;const n=new Date(d+'T12:00:00Z');return Number.isFinite(n.valueOf())&&n.toISOString().slice(0,10)===d;};
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Origin','*');
  if(req.method!=='GET')return res.status(405).json({error:'Use GET'});
  const uid=cleanUid(req.query.uid),exam=cleanExam(req.query.exam);
  const date=String(req.query.date||'');
  const group=String(req.query.group||'daily');
  if(group!=='daily'&&!Object.hasOwn(collections,group))return res.status(400).json({error:'Grupo inválido'});
  if(!validDay(date))return res.status(400).json({error:'Data inválida'});
  const offset=Number(req.query.tz_offset);
  const minutes=Number.isInteger(offset)&&Math.abs(offset)<=840?offset:0;
  const fallback=uid===seed.user_id&&exam===seed.exam&&date===seed.date?seed:null;
  let pool;
  try{
    pool=await openAttemptsPool();
    if(group!=='daily'){
      const result=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
        .query(`SELECT q.id,q.topic,q.question,q.domain_code,q.exam_keyword,
          CASE WHEN EXISTS (
            SELECT 1 FROM dbo.question_attempts a
            WHERE a.question_id=q.id AND a.user_id=@uid AND a.exam=@exam
          ) THEN 1 ELSE 0 END AS answered
          FROM dbo.dp300_questions q
          WHERE q.user_id=@uid AND q.exam=@exam
          AND (q.correct IS NOT NULL OR q.correct_json IS NOT NULL OR q.interaction_json IS NOT NULL)
          ORDER BY q.id;`);
      const items=[];
      const answeredIds=[];
      for(const row of result.recordset){
        const classification=classifyStudyQuestion(row);
        if(classification?.domain!==group)continue;
        const id=Number(row.id);
        items.push({id,category:classification.category});
        if(row.answered)answeredIds.push(id);
      }
      return res.status(200).json({
        date,user_id:uid,exam,group,title:collections[group],
        rationale:'Questões da sua base agrupadas por domínio da DP-300. O progresso inclui respostas já registradas no seu histórico.',
        source:'sql-server-topic-filter',ids:items.map(item=>item.id),items,answered_ids:answeredIds,
      });
    }
    let rec=null;
    const exists=await pool.request().query("SELECT OBJECT_ID(N'dbo.study_ai_focus_queues',N'U') AS table_id");
    if(exists.recordset[0].table_id!==null){
      const row=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('day',sql.Date,date)
        .query('SELECT title,rationale,question_ids FROM dbo.study_ai_focus_queues WHERE user_id=@uid AND exam=@exam AND study_date=@day');
      if(row.recordset.length)rec=row.recordset[0];
    }
    const ids=rec?JSON.parse(rec.question_ids):fallback?.items.map(i=>i.id)||[];
    // Include the 30 imported Extended Events questions on the 23/11 DP-300 queue.
    // Only user-owned, existing questions are selected; importing the JSON is required first.
    // Imported Extended Events set, confirmed in the student's SQL Server database.
    // Verify ownership and exam in the query below before returning any IDs.
    const xeIds=uid===seed.user_id&&exam===seed.exam&&date===seed.date
      ? Array.from({length:30},(_,i)=>12280+i)
      : [];
    const unique=[...new Set([...ids,...xeIds].map(Number))].filter(n=>Number.isSafeInteger(n)&&n>0).slice(0,250);
    let valid=[];
    if(unique.length){
      const q=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('ids',sql.NVarChar(sql.MAX),JSON.stringify(unique))
       .query("SELECT q.id FROM dbo.dp300_questions q JOIN OPENJSON(@ids) j ON q.id=TRY_CONVERT(int,j.value) WHERE q.user_id=@uid AND q.exam=@exam AND (q.correct IS NOT NULL OR q.correct_json IS NOT NULL OR q.interaction_json IS NOT NULL)");
      const allowed=new Set(q.recordset.map(x=>Number(x.id)));
      valid=unique.filter(id=>allowed.has(id));
    }
    const attempts=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('day',sql.Date,date).input('offset',sql.Int,minutes)
      .input('queueMode',sql.NVarChar(30),'ai-daily:'+date)
      .query(`SELECT DISTINCT question_id FROM dbo.question_attempts
        WHERE user_id=@uid AND exam=@exam AND (study_mode=@queueMode OR
          (answered_at >= DATEADD(minute,@offset,CAST(@day AS datetime2))
           AND answered_at < DATEADD(day,1,DATEADD(minute,@offset,CAST(@day AS datetime2)))))`);
    const validSet=new Set(valid);
    return res.status(200).json({date,user_id:uid,exam,group:'daily',title:(rec?.title||fallback?.title||'Recomendações do dia')+(xeIds.length?' + Extended Events':''),rationale:rec?.rationale||fallback?.rationale||'',source:rec?'sql-server':fallback?'curated-github':'none',ids:valid,items:[...(rec?[]:(fallback?.items||[]).filter(x=>validSet.has(x.id))),...xeIds.filter(id=>validSet.has(id)).map(id=>({id,category:'Monitoramento e Diagnóstico - Extended Events',reason:'Reforço técnico de Extended Events'}))],answered_ids:attempts.recordset.map(x=>Number(x.question_id)).filter(id=>validSet.has(id))});
  }catch(e){console.error('[ai-focus]',{code:e.code||null,number:e.number||null});return res.status(500).json({error:'Falha ao carregar a fila personalizada.'});}
};
