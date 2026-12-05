'use strict';
const { cleanExam, resolveCertificationId, getUserByHandle, withTransaction, getPool } = require('./db');

async function loadQuestion(body) {
  const pool = getPool();
  const certId = await resolveCertificationId(cleanExam(body.exam));
  if (body.kind === 'case') {
    const r = await pool.query(
      `SELECT document FROM case_studies
       WHERE certification_id = $1 AND status = 'published' AND (legacy_case_key = $2 OR id::text = $2) LIMIT 1`,
      [certId, String(body.case_id || '')]
    );
    const doc = r.rows[0]?.document || null;
    return { question: doc?.questions?.find(q => q.id === body.question_id), caseDoc: doc };
  }
  const r = await pool.query(
    `SELECT qv.stem AS question, qv.question_type, qv.answer_key, qv.explanation, qv.why_correct,
            qv.interaction, qv.source_url, qv.id AS version_id
     FROM questions q
     JOIN question_certifications qc ON qc.question_id = q.id AND qc.certification_id = $1
     JOIN question_versions qv ON qv.id = q.current_version_id
     WHERE q.id = $2`,
    [certId, Number(body.question_id)]
  );
  if (!r.rowCount) return { question: null };
  const row = r.rows[0];
  const opts = (await pool.query(`SELECT option_key, body FROM question_options WHERE version_id = $1 ORDER BY position`, [row.version_id])).rows;
  const optMap = new Map(opts.map(o => [o.option_key, o.body]));
  return {
    question: {
      question: row.question,
      question_type: row.question_type,
      option_a: optMap.get('A') || null,
      option_b: optMap.get('B') || null,
      option_c: optMap.get('C') || null,
      option_d: optMap.get('D') || null,
      correct: row.question_type === 'single_choice' && Array.isArray(row.answer_key) ? row.answer_key[0] : null,
      correct_json: row.question_type !== 'single_choice' ? JSON.stringify(row.answer_key) : null,
      explanation: row.explanation,
      why_correct: row.why_correct,
      interaction_json: row.interaction ? JSON.stringify(row.interaction) : null,
      source_url: row.source_url,
    },
  };
}

async function reserve(body, tokens) {
  const user = body.user_pk ? { id: body.user_pk } : await getUserByHandle(body.uid);
  if (!user) throw Object.assign(new Error('Usuario nao encontrado.'), { status: 401 });
  const certId = await resolveCertificationId(cleanExam(body.exam));

  return withTransaction(async (client) => {
    await client.query(`SELECT set_config('app.user_id', $1, true)`, [String(user.id)]);
    // Advisory lock transacional substitui sys.sp_getapplock do SQL Server
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('study-chat-budget'))`);

    const dup = await client.query(`SELECT 1 FROM study_chat_requests WHERE request_id = $1`, [body.request_id]);
    if (dup.rowCount) throw Object.assign(new Error('Esta pergunta ja foi enviada. Aguarde ou faca uma nova pergunta.'), { status: 409 });

    const perMin = await client.query(`SELECT COUNT(*)::int AS n FROM study_chat_requests WHERE created_at > now() - interval '1 minute'`);
    if (perMin.rows[0].n >= 8) throw Object.assign(new Error('Limite de perguntas por minuto. Aguarde um minuto.'), { status: 429 });

    const inflight = await client.query(`SELECT COUNT(*)::int AS n FROM study_chat_requests WHERE finished_at IS NULL AND created_at > now() - interval '75 seconds'`);
    if (inflight.rows[0].n >= 2) throw Object.assign(new Error('O tutor esta respondendo. Aguarde e envie novamente.'), { status: 429 });

    const daily = await client.query(
      `SELECT COALESCE(SUM(COALESCE(actual_tokens, reserved_tokens)), 0)::bigint AS s
       FROM study_chat_requests WHERE created_at > now() - interval '24 hours'`
    );
    if (Number(daily.rows[0].s) + Number(tokens) > 200000) {
      throw Object.assign(new Error('Orcamento de 200.000 tokens em 24 horas atingido.'), { status: 429 });
    }

    await client.query(
      `INSERT INTO study_chat_requests(request_id, user_id, certification_id, reserved_tokens) VALUES ($1,$2,$3,$4)`,
      [body.request_id, user.id, certId, tokens]
    );
  });
}

async function settle(id, usage, userId = null) {
  const total = Number.isSafeInteger(usage?.total_tokens) && usage.total_tokens >= 0 ? usage.total_tokens : null;
  if (userId) {
    return withTransaction(async (client) => {
      await client.query(`SELECT set_config('app.user_id', $1, true)`, [String(userId)]);
      await client.query(`UPDATE study_chat_requests SET finished_at = now(), actual_tokens = $2 WHERE request_id = $1`, [id, total]);
    });
  }
  await getPool().query(`UPDATE study_chat_requests SET finished_at = now(), actual_tokens = $2 WHERE request_id = $1`, [id, total]);
}

module.exports = { loadQuestion, reserve, settle };
