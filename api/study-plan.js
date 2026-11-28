const {sql,openAttemptsPool,cleanUid,cleanExam}=require('../lib/db');
const {buildSchedule,dayString}=require('../lib/study-scheduler');
module.exports=async function handler(req,res){
  if(req.query.mode==='study-chat')return require('../lib/study-chat-handler')(req,res);
  if(req.query.mode==='cases')return require('../lib/case-studies-handler')(req,res);
  if(req.query.mode==='oauth')return require('../lib/mcp-oauth-handler')(req,res);
  if(req.query.mode==='mcp-public')return require('../lib/mcp-public-handler')(req,res);
  if(req.query.mode==='mcp')return require('../lib/mcp-handler')(req,res);
  if(req.query.mode==='feedback')return require('../lib/study-feedback-handler')(req,res);
  if(req.query.mode==='notes')return require('../lib/study-notes-handler')(req,res);
  if(req.query.mode==='ai-focus')return require('../lib/ai-focus-handler')(req,res);
  if(req.query.mode==='daily-mission')return require('../lib/daily-mission-handler')(req,res);
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET,PUT,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS')return res.status(200).end();
  if(!['GET','PUT'].includes(req.method))return res.status(405).json({error:'Método inválido'});
  const uid=cleanUid(req.query.uid),exam=cleanExam(req.query.exam);
  const clientDay=String(req.query.day||'');
  const todayLocal=/^\d{4}-\d{2}-\d{2}$/.test(clientDay)&&Number.isFinite(Date.parse(clientDay+'T12:00:00Z'))?clientDay:dayString(new Date());
  // JS getTimezoneOffset(): minutes to add to local midnight to obtain UTC midnight.
  const requestedOffset=Number(req.query.tz_offset);
  const tzOffset=Number.isInteger(requestedOffset)&&requestedOffset>=-840&&requestedOffset<=840?requestedOffset:0;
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
    const today=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam).input('today',sql.Date,todayLocal).input('tzOffset',sql.Int,tzOffset)
      .query(`SELECT DISTINCT question_id FROM dbo.question_attempts WHERE user_id=@uid AND exam=@exam AND answered_at >= DATEADD(minute,@tzOffset,CAST(@today AS datetime2)) AND answered_at < DATEADD(day,1,DATEADD(minute,@tzOffset,CAST(@today AS datetime2)))`);
    const currentPlan=plan.recordset[0]||null;
    let schedule=null,daily_queue=null;
    if(currentPlan){
      const qr=await pool.request().input('uid',sql.NVarChar(100),uid).input('exam',sql.NVarChar(40),exam)
        .query(`SELECT id,status,last_reviewed,question_type,correct,correct_json,interaction_json FROM dbo.dp300_questions WHERE user_id=@uid AND exam=@exam`);
      // The browser still checks gradability when rendering the queue.
      const questions=qr.recordset.filter(q=>q.correct||q.correct_json||q.interaction_json);
      schedule=buildSchedule({questions,examDate:currentPlan.exam_date,studyDays:currentPlan.study_days.split(',').map(Number),today:todayLocal,answeredToday:today.recordset.map(x=>x.question_id)});
      // Recuperação: uma fila vazia não pode apagar uma meta já iniciada.
      // Inclui revisões vencidas e mantém respostas de hoje para a contagem.
      const completedIds=today.recordset.map(x=>Number(x.question_id));
      const completedSet=new Set(completedIds);
      const eligible=questions.filter(q=>Number.isInteger(Number(q.id))&&Number(q.id)>0);
      const dueIds=eligible.filter(q=>{
        if(!q.last_reviewed||!q.status||q.status==='pendente')return false;
        const daysToExam=Math.round((new Date(currentPlan.exam_date+'T12:00:00Z')-new Date(todayLocal+'T12:00:00Z'))/86400000);
        const finalSprint=daysToExam>=1&&daysToExam<=3;
        const days=finalSprint?(q.status==='acertei'?2:1):(q.status==='errei'?1:q.status==='revisar'?3:7);
        const last=new Date(q.last_reviewed);
        if(!Number.isFinite(last.getTime()))return false;
        const due=new Date(last);due.setDate(due.getDate()+days);
        return dayString(due)<=todayLocal;
      }).map(q=>Number(q.id));
      const proposedSlot=schedule.today||{new:[],reviews:[]};
      const proposedReview=[...new Set([...(proposedSlot.reviews||[]),...dueIds].map(Number))];
      const proposedNew=[...new Set((proposedSlot.new||[]).map(Number))].filter(id=>!proposedReview.includes(id));
      // Se o cálculo mudou após responder, não gravar uma fila vazia.
      if(!proposedNew.length&&!proposedReview.length&&completedIds.length){
        const future=schedule.days.find(d=>(d.new||[]).length);
        const target=Math.max(completedIds.length,(future?.new||[]).length);
        const pending=eligible.filter(q=>!q.last_reviewed||q.status==='pendente').map(q=>Number(q.id));
        proposedNew.push(...[...new Set([...completedIds,...pending])].filter(id=>!proposedReview.includes(id)).slice(0,target));
      }
      // As tentativas já feitas hoje pertencem à meta recuperada.
      for(const id of completedIds)if(!proposedNew.includes(id)&&!proposedReview.includes(id))proposedNew.push(id);
      // Persistir a composição da fila uma única vez, de forma atômica.
      // A conclusão vem do histórico de tentativas e não altera esta lista.
      const proposed={new:proposedNew,reviews:proposedReview};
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
          IF EXISTS (SELECT 1 FROM dbo.study_daily_queues WITH (UPDLOCK,HOLDLOCK)
                     WHERE user_id=@uid AND exam=@exam AND study_date=@day
                       AND new_ids=N'[]' AND review_ids=N'[]'
                       AND (@newIds<>N'[]' OR @reviewIds<>N'[]'))
          BEGIN
            UPDATE dbo.study_daily_queues SET new_ids=@newIds,review_ids=@reviewIds
            WHERE user_id=@uid AND exam=@exam AND study_date=@day;
          END;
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
      // Sobrepor as filas futuras definidas pela IA, mantendo a fila de hoje persistida.
      const savedFuture=await pool.request().input('uid',sql.NVarChar(100),uid)
        .input('exam',sql.NVarChar(40),exam).input('today',sql.Date,todayLocal)
        .query("SELECT CONVERT(varchar(10),study_date,23) date,new_ids,review_ids FROM dbo.study_daily_queues WHERE user_id=@uid AND exam=@exam AND study_date>@today ORDER BY study_date");
      const dayMap=new Map(schedule.days.map(d=>[d.date,d]));
      for(const stored of savedFuture.recordset){
        const day=dayMap.get(stored.date);
        if(day){day.new=JSON.parse(stored.new_ids);day.reviews=JSON.parse(stored.review_ids)}
      }
      // A tabela de temas é criada no primeiro planejamento por IA.
      try{
        const named=await pool.request().input('uid',sql.NVarChar(100),uid)
          .input('exam',sql.NVarChar(40),exam).input('today',sql.Date,todayLocal)
          .query("SELECT CONVERT(varchar(10),study_date,23) date,topic FROM dbo.study_daily_topics WHERE user_id=@uid AND exam=@exam AND study_date>=@today");
        for(const stored of named.recordset){
          const day=dayMap.get(stored.date);
          if(day)day.topic=stored.topic;
          if(stored.date===todayLocal){schedule.topic=stored.topic;schedule.today.topic=stored.topic}
        }
      }catch(e){if(e.number!==208)throw e}

    }
    return res.status(200).json({plan:currentPlan,answered_today:today.recordset.map(x=>x.question_id),schedule,daily_queue});
  }catch(e){console.error('[study-plan]',e);return res.status(500).json({error:'Falha ao carregar plano. Verifique se sql/study-plans.sql foi executado no SQL Server.'});}
};


