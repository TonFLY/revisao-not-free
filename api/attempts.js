const { sql, openAttemptsPool, cleanUid, cleanExam } = require('../lib/db');
const { evaluateQuestion } = require('../lib/evaluator');
const { legacyAttemptLetter } = require('../lib/attempt-legacy');
const { isReinforcement } = require('../public/study-metrics');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const uid = cleanUid(req.query.uid);
  const exam = cleanExam(req.query.exam);
  const b = req.body || {};
  const questionId = parseInt(b.question_id, 10);
  if (!questionId) return res.status(400).json({ error: 'question_id inválido' });

  const rawAnswer = b.answer ?? (b.selected_answer ? { selected: String(b.selected_answer).toUpperCase() } : null);
  if (rawAnswer == null) return res.status(400).json({ error: 'Resposta ausente.' });

  const startedAt = process.hrtime.bigint();
  const timings = {};
  let checkpoint = startedAt;
  const mark = (stage) => {
    const now = process.hrtime.bigint();
    timings[stage] = Math.round(Number(now - checkpoint) / 1e6);
    checkpoint = now;
  };
  let pool;
  let tx;
  try {
    pool = await openAttemptsPool();
    mark('pool_ms');
    tx = new sql.Transaction(pool);
    await tx.begin();
    mark('begin_ms');

    const qr = await new sql.Request(tx)
      .input('id', sql.Int, questionId)
      .input('uid', sql.NVarChar(100), uid)
      .input('exam', sql.NVarChar(40), exam)
      .query(`SELECT topic, question_type, correct, correct_json, points, explanation, why_correct, why_a_wrong, why_b_wrong, why_c_wrong, why_d_wrong, memory_rule, trap
              FROM dbo.dp300_questions WHERE id=@id AND user_id=@uid AND exam=@exam;`);

    if (!qr.recordset.length) {
      await tx.rollback();
      return res.status(404).json({ error: 'Questão não encontrada para esse usuário/exame.' });
    }

    mark('question_ms');
    const q = qr.recordset[0];
    const reinforcement = isReinforcement(q);
    const requestedMode = String(b.study_mode || 'study').slice(0,30);
    const studyMode = reinforcement ? 'decoreba' : (requestedMode.toLowerCase() === 'decoreba' ? 'study' : requestedMode);
    const evaluation = evaluateQuestion(q, rawAnswer);
    const type = q.question_type || 'single_choice';
    const selectedLetter = type === 'single_choice' ? legacyAttemptLetter(rawAnswer.selected) : null;
    const correctLetter = type === 'single_choice' ? legacyAttemptLetter(q.correct) : null;

    const status = evaluation.isCorrect ? 'acertei' : 'errei';
    const sr = await new sql.Request(tx)
      .input('question_id', sql.Int, questionId)
      .input('status', sql.NVarChar(40), status)
      .input('uid', sql.NVarChar(100), uid)
      .input('exam', sql.NVarChar(40), exam)
      .input('selected_answer', sql.Char(1), selectedLetter)
      .input('correct_answer', sql.Char(1), correctLetter)
      .input('selected_json', sql.NVarChar(sql.MAX), JSON.stringify(rawAnswer))
      .input('correct_json', sql.NVarChar(sql.MAX), JSON.stringify(evaluation.correctPayload))
      .input('question_type', sql.NVarChar(40), type)
      .input('is_correct', sql.Bit, evaluation.isCorrect ? 1 : 0)
      .input('points_earned', sql.Decimal(10,2), reinforcement ? null : evaluation.pointsEarned)
      .input('points_max', sql.Decimal(10,2), reinforcement ? null : evaluation.pointsMax)
      .input('study_mode', sql.NVarChar(30), studyMode)
      .input('response_ms', sql.Int, Number.isFinite(Number(b.response_ms)) ? Math.max(0, Math.floor(Number(b.response_ms))) : null)
      .query(`
        SET NOCOUNT ON;
        INSERT INTO dbo.question_attempts
        (question_id,user_id,exam,selected_answer,correct_answer,selected_json,correct_json,
         question_type,is_correct,points_earned,points_max,study_mode,response_ms)
        VALUES
        (@question_id,@uid,@exam,@selected_answer,@correct_answer,@selected_json,@correct_json,
         @question_type,@is_correct,@points_earned,@points_max,@study_mode,@response_ms);

        UPDATE dbo.dp300_questions
        SET status=@status, last_reviewed=GETDATE(), updated_at=GETDATE()
        WHERE id=@question_id AND user_id=@uid AND exam=@exam;

        SELECT COUNT(*) attempts,
               SUM(CASE WHEN is_correct=1 THEN 1 ELSE 0 END) correct_count,
               SUM(CASE WHEN is_correct=0 THEN 1 ELSE 0 END) wrong_count,
               CAST(100.0*SUM(CASE WHEN is_correct=1 THEN 1 ELSE 0 END)/NULLIF(COUNT(*),0) AS DECIMAL(5,2)) accuracy_pct
        FROM dbo.question_attempts
        WHERE question_id=@question_id AND user_id=@uid AND exam=@exam;
      `);

    mark('write_history_ms');
    await tx.commit();
    mark('commit_ms');
    const totalMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
    res.setHeader('Server-Timing', Object.entries(timings).map(([key, ms]) => key.replace('_ms', '') + ';dur=' + ms).join(', '));
    console.info('[attempts-timing]', JSON.stringify({ total_ms: totalMs, ...timings }));
    const stats = sr.recordset[0] || {};

    return res.status(200).json({
      ok: true,
      question_id: questionId,
      question_type: type,
      selected_answer: selectedLetter,
      correct_answer: correctLetter,
      selected: rawAnswer,
      correct_payload: evaluation.correctPayload,
      is_correct: evaluation.isCorrect,
      points_earned: reinforcement ? null : evaluation.pointsEarned,
      points_max: reinforcement ? null : evaluation.pointsMax,
      status,
      counts_toward_performance: !reinforcement,
      reinforcement: reinforcement ? { reviews: stats.attempts || 0 } : null,
      history: reinforcement ? null : {
        attempts: stats.attempts || 0,
        correct: stats.correct_count || 0,
        wrong: stats.wrong_count || 0,
        accuracy_pct: Number(stats.accuracy_pct || 0),
      },
      explanation: {
        explanation: q.explanation || null,
        why_correct: q.why_correct || null,
        why_a_wrong: q.why_a_wrong || null,
        why_b_wrong: q.why_b_wrong || null,
        why_c_wrong: q.why_c_wrong || null,
        why_d_wrong: q.why_d_wrong || null,
        memory_rule: q.memory_rule || null,
        trap: q.trap || null,
      },
    });
  } catch (e) {
    if (tx) { try { await tx.rollback(); } catch (_) {} }
    console.error('[attempts]', e, { total_ms: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6), ...timings });
    return res.status(500).json({ error: 'Não foi possível registrar a tentativa. Tente novamente.' });
  }
};

