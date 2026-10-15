const {sql,openAttemptsPool,cleanUid,cleanExam}=require('../lib/db');
const {buildSchedule,dayString}=require('../lib/study-scheduler');
module.exports=async function handler(req,res){
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET,PUT,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS')return res.status(200).end();
  if(!['GET','PUT'].includes(req.method))return res.status(405).json({error:'Método inválido'});
  const uid=cleanUid(req.query.uid),exam=cleanExam(req.query.exam);
  const clientDay=String(req.query.day||'');
  const todayLocal=/^\d{4}-\d{2}-\d{2}$/.test(clientDay)&&Number.isFinite(Date.parse(clientDay+'T12:00:00Z'))?clientDay:dayString(new Date());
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
    const today=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('today',sql.Date,todayLocal)
      .query(`SELECT DISTINCT question_id FROM dbo.question_attempts WHERE user_id=@uid AND exam=@exam AND answered_at >= @today AND answered_at < DATEADD(day,1,@today)`);
    const currentPlan=plan.recordset[0]||null;
    let schedule=null,daily_queue=null;
    if(currentPlan){
      const qr=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
        .query(`SELECT id,status,last_reviewed,question_type,correct,correct_json,interaction_json FROM dbo.dp300_questions WHERE user_id=@uid AND exam=@exam`);
      // The browser still checks gradability when rendering the queue.
      const questions=qr.recordset.filter(q=>q.correct||q.correct_json||q.interaction_json);
      schedule=buildSchedule({questions,examDate:currentPlan.exam_date,studyDays:currentPlan.study_days.split(',').map(Number),today:todayLocal,answeredToday:today.recordset.map(x=>x.question_id)});
      // Persistir a composição da fila uma única vez, de forma atômica.
      // A conclusão vem do histórico de tentativas e não altera esta lista.
      const proposed=schedule.today||{new:[],reviews:[]};
      // Nunca persistir uma fila vazia quando existem questões pendentes:
      // isso congelava o dia em zero após uma reabertura.
      const answeredSet=new Set(today.recordset.map(x=>Number(x.question_id)));
      const eligibleIds=questions.map(q=>Number(q.id)).filter(Number.isFinite);
      const outstanding=eligibleIds.filter(id=>!answeredSet.has(id));
      if(!proposed.new.length&&!proposed.reviews.length&&outstanding.length){
        const reviewIds=questions.filter(q=>outstanding.includes(Number(q.id))&&q.last_reviewed&&q.status!=='pendente').map(q=>Number(q.id));
        const newIds=outstanding.filter(id=>!reviewIds.includes(id));
        proposed.new=newIds.slice(0,Math.min(50,newIds.length));
        proposed.reviews=reviewIds.slice(0,Math.min(50,reviewIds.length));
      }
      const tx=new sql.Transaction(pool);
      await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try{
        const request=new sql.Request(tx)
          .input('uid',sql.NVarChar(100),uid)
          .input('exam',sql.NVarChar(40),exam)
          .input('day',sql.Date,todayLocal)
          .input('newIds',sql.NVarChar(sql.MAX),JSON.stringify(proposed.new||[]))
          .input('reviewIds',sql.NVarChar(sql.MAX),JSON.stringify(proposed.reviews||[]));
        const stored=await request.query(`
          IF NOT EXISTS (SELECT 1 FROM dbo.study_daily_queues WITH (UPDLOCK,HOLDLOCK)
                         WHERE user_id=@uid AND exam=@exam AND study_date=@day)
          BEGIN
            INSERT INTO dbo.study_daily_queues(user_id,exam,study_date,new_ids,review_ids)
            VALUES(@uid,@exam,@day,@newIds,@reviewIds);
          END;
          -- Reparar filas vazias já gravadas pelo bug anterior, sem apagar progresso.
          UPDATE dbo.study_daily_queues
          SET new_ids=@newIds,review_ids=@reviewIds
          WHERE user_id=@uid AND exam=@exam AND study_date=@day
            AND new_ids=N'[]' AND review_ids=N'[]'
            AND (@newIds<>N'[]' OR @reviewIds<>N'[]');
          SELECT new_ids,review_ids FROM dbo.study_daily_queues
          WHERE user_id=@uid AND exam=@exam AND study_date=@day;
        `);
        daily_queue={new:JSON.parse(stored.recordset[0].new_ids),reviews:JSON.parse(stored.recordset[0].review_ids)};
        await tx.commit();
      }catch(error){await tx.rollback().catch(()=>{});throw error}
      schedule.today={date:todayLocal,...daily_queue};
      const todaySlot=schedule.days.find(d=>d.date===todayLocal);
      if(todaySlot){todaySlot.new=daily_queue.new;todaySlot.reviews=daily_queue.reviews}

    }
    return res.status(200).json({plan:currentPlan,answered_today:today.recordset.map(x=>x.question_id),schedule,daily_queue});
  }catch(e){console.error('[study-plan]',e);return res.status(500).json({error:'Falha ao carregar plano. Verifique se sql/study-plans.sql foi executado no SQL Server.'});}
};