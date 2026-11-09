
'use strict';
const {sql,openAttemptsPool,cleanUid,cleanExam}=require('./db');
const seed=require('../public/ai-recommendations/2026-11-23-wellington-DP-300.json');
const validDay=d=>{if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d))return false;const n=new Date(d+'T12:00:00Z');return Number.isFinite(n.valueOf())&&n.toISOString().slice(0,10)===d;};
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Origin','*');
  if(req.method!=='GET')return res.status(405).json({error:'Use GET'});
  const uid=cleanUid(req.query.uid),exam=cleanExam(req.query.exam);
  const date=String(req.query.date||'');
  if(!validDay(date))return res.status(400).json({error:'Data inválida'});
  const offset=Number(req.query.tz_offset);
  const minutes=Number.isInteger(offset)&&Math.abs(offset)<=840?offset:0;
  const fallback=uid===seed.user_id&&exam===seed.exam&&date===seed.date?seed:null;
  let pool;
  try{
    pool=await openAttemptsPool();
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
    let xeIds=[];
    if(uid===seed.user_id&&exam===seed.exam&&date===seed.date){
      const xe=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
        .query("SELECT id,question FROM dbo.dp300_questions WHERE user_id=@uid AND exam=@exam AND question LIKE '[[]XE [0-3][0-9]/30]%' AND (correct IS NOT NULL OR correct_json IS NOT NULL) ORDER BY id DESC");
      const byNumber=new Map();
      for(const row of xe.recordset){
        const match=/^\\[XE (\\d{2})\\/30\\]/.exec(row.question);
        if(match&&Number(match[1])>=1&&Number(match[1])<=30&&!byNumber.has(Number(match[1])))byNumber.set(Number(match[1]),Number(row.id));
      }
      xeIds=[...byNumber.entries()].sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
    }
    const unique=[...new Set([...ids,...xeIds].map(Number))].filter(n=>Number.isSafeInteger(n)&&n>0).slice(0,250);
    let valid=[];
    if(unique.length){
      const q=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('ids',sql.NVarChar(sql.MAX),JSON.stringify(unique))
       .query("SELECT q.id FROM dbo.dp300_questions q JOIN OPENJSON(@ids) j ON q.id=TRY_CONVERT(int,j.value) WHERE q.user_id=@uid AND q.exam=@exam AND (q.correct IS NOT NULL OR q.correct_json IS NOT NULL OR q.interaction_json IS NOT NULL)");
      const allowed=new Set(q.recordset.map(x=>Number(x.id)));
      valid=unique.filter(id=>allowed.has(id));
    }
    const attempts=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('day',sql.Date,date).input('offset',sql.Int,minutes)
      .query('SELECT DISTINCT question_id FROM dbo.question_attempts WHERE user_id=@uid AND exam=@exam AND answered_at >= DATEADD(minute,@offset,CAST(@day AS datetime2)) AND answered_at < DATEADD(day,1,DATEADD(minute,@offset,CAST(@day AS datetime2)))');
    const validSet=new Set(valid);
    return res.status(200).json({date,user_id:uid,exam,title:(rec?.title||fallback?.title||'Recomendações do dia')+(xeIds.length?' + Extended Events':''),rationale:rec?.rationale||fallback?.rationale||'',source:rec?'sql-server':fallback?'curated-github':'none',ids:valid,items:[...(rec?[]:(fallback?.items||[]).filter(x=>validSet.has(x.id))),...xeIds.filter(id=>validSet.has(id)).map(id=>({id,category:'Monitoramento e Diagnóstico - Extended Events',reason:'Reforço técnico de Extended Events'}))],answered_ids:attempts.recordset.map(x=>Number(x.question_id)).filter(id=>validSet.has(id))});
  }catch(e){console.error('[ai-focus]',{code:e.code||null,number:e.number||null});return res.status(500).json({error:'Falha ao carregar a fila personalizada.'});}
};
