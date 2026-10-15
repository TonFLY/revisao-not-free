const {sql,openAttemptsPool,cleanUid,cleanExam}=require('../lib/db');
module.exports=async function handler(req,res){
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET,PUT,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS')return res.status(200).end();
  if(!['GET','PUT'].includes(req.method))return res.status(405).json({error:'Método inválido'});
  const uid=cleanUid(req.query.uid),exam=cleanExam(req.query.exam);
  try{
    const pool=await openAttemptsPool();
    if(req.method==='PUT'){
      const date=String(req.body?.exam_date||'');
      const days=req.body?.study_days;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T12:00:00Z'))||date<=new Date().toISOString().slice(0,10))
        return res.status(400).json({error:'Informe uma data futura válida.'});
      if(!Array.isArray(days)||!days.length||days.some(d=>!Number.isInteger(d)||d<0||d>6))
        return res.status(400).json({error:'Selecione os dias de estudo.'});
      await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
        .input('date',sql.Date,date).input('days',sql.NVarChar(30),[...new Set(days)].sort().join(','))
        .query(`UPDATE dbo.study_plans WITH (UPDLOCK,SERIALIZABLE) SET exam_date=@date,study_days=@days,updated_at=SYSUTCDATETIME() WHERE user_id=@uid AND exam=@exam;
          IF @@ROWCOUNT=0 INSERT INTO dbo.study_plans(user_id,exam,exam_date,study_days) VALUES(@uid,@exam,@date,@days);`);
    }
    const plan=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
      .query('SELECT CONVERT(VARCHAR(10),exam_date,23) exam_date,study_days FROM dbo.study_plans WHERE user_id=@uid AND exam=@exam');
    const today=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
      .query(`SELECT DISTINCT question_id FROM dbo.question_attempts WHERE user_id=@uid AND exam=@exam AND answered_at >= CONVERT(date,GETDATE()) AND answered_at < DATEADD(day,1,CONVERT(date,GETDATE()))`);
    return res.status(200).json({plan:plan.recordset[0]||null,answered_today:today.recordset.map(x=>x.question_id)});
  }catch(e){console.error('[study-plan]',e);return res.status(500).json({error:'Falha ao carregar plano. Execute sql/study-plans.sql no SQL Server se ainda não criou a tabela.'});}
};