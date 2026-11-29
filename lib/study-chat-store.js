'use strict';
const { sql, openAttemptsPool } = require('./db');
const { readFileSync } = require('node:fs');
const path = require('node:path');
let ready;
async function loadQuestion(body) {
  const pool = await openAttemptsPool();
  const req = pool.request().input('uid', sql.NVarChar(100), body.uid).input('exam', sql.NVarChar(40), body.exam);
  if (body.kind === 'case') {
    const r = await req.input('case', sql.NVarChar(80), body.case_id).query(`
      SELECT a.document FROM dbo.case_studies AS a
      WHERE a.user_id=@uid AND a.exam=@exam AND a.case_id=@case;`);
    const doc = r.recordset[0] && JSON.parse(r.recordset[0].document);
    return { question: doc?.questions.find(q => q.id === body.question_id), caseDoc:doc };
  }
  const r = await req.input('id', sql.Int, body.question_id).query(`
    SELECT a.question, a.question_type, a.option_a, a.option_b, a.option_c, a.option_d
          ,a.correct, a.correct_json, a.explanation, a.why_correct, a.interaction_json, a.case_json, a.source_url
    FROM dbo.dp300_questions AS a
    WHERE a.user_id=@uid AND a.exam=@exam AND a.id=@id;`);
  return { question:r.recordset[0] };
}
async function reserve(body, tokens) {
  const pool = await openAttemptsPool();
  if (!ready) ready = pool.request().batch(readFileSync(path.join(__dirname,'../sql/study-chat.sql'),'utf8')).catch(e => { ready=null; if (e.number !== 2714) throw e; });
  await ready;
  // A transaction-owned application lock makes quotas global across serverless instances.
  const r = await pool.request().input('id',sql.UniqueIdentifier,body.request_id)
    .input('uid',sql.NVarChar(100),body.uid).input('exam',sql.NVarChar(40),body.exam).input('tokens',sql.Int,tokens).query(`
    SET XACT_ABORT ON;
    BEGIN TRY
      BEGIN TRANSACTION;
      DECLARE @lock INT;
      EXEC @lock = sys.sp_getapplock @Resource=N'study-chat-budget', @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=3000;
      IF @lock < 0 THROW 50010, 'Não foi possível reservar o limite do tutor.', 1;
      IF EXISTS (SELECT 1 FROM dbo.study_chat_requests WHERE request_id=@id)
        THROW 50011, 'Esta pergunta já foi enviada. Aguarde ou faça uma nova pergunta.', 1;
      IF (SELECT COUNT(*) FROM dbo.study_chat_requests WHERE created_at > DATEADD(minute,-1,SYSUTCDATETIME())) >= 8
        THROW 50012, 'Limite de perguntas por minuto. Aguarde um minuto e envie novamente.', 1;
      IF (SELECT COUNT(*) FROM dbo.study_chat_requests WHERE finished_at IS NULL AND created_at > DATEADD(second,-75,SYSUTCDATETIME())) >= 2
        THROW 50012, 'O tutor está respondendo. Aguarde e envie novamente.', 1;
      IF (SELECT ISNULL(SUM(CAST(COALESCE(actual_tokens,reserved_tokens) AS BIGINT)),0) FROM dbo.study_chat_requests
          WHERE created_at > DATEADD(hour,-24,SYSUTCDATETIME())) + @tokens > 200000
        THROW 50012, 'Orçamento de 200.000 tokens em 24 horas atingido. Tente mais tarde.', 1;
      INSERT INTO dbo.study_chat_requests(request_id,user_id,exam,reserved_tokens) VALUES(@id,@uid,@exam,@tokens);
      COMMIT;
    END TRY
    BEGIN CATCH
      IF @@TRANCOUNT > 0 ROLLBACK;
      THROW;
    END CATCH;`);
  return r;
}
async function settle(id, usage) {
  const pool = await openAttemptsPool();
  const total = Number.isSafeInteger(usage?.total_tokens) && usage.total_tokens >= 0 ? usage.total_tokens : null;
  const request=pool.request(); request.timeout=5000;
  await request.input('id',sql.UniqueIdentifier,id).input('tokens',sql.Int,total).query(`
    UPDATE dbo.study_chat_requests SET finished_at=SYSUTCDATETIME(),actual_tokens=@tokens WHERE request_id=@id;`);
}
module.exports = { loadQuestion, reserve, settle };
