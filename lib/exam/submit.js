'use strict';
const { withUserContext, setCorsHeaders, hasCertificationAccess } = require('../db');
const { resolveRequestUser } = require('../auth');
const { evaluateQuestion } = require('../evaluator');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const sessionId = String(req.body?.session_id || '').trim();
  if (!sessionId) return res.status(400).json({ error: 'session_id obrigatorio.' });

  try {
    return await withUserContext(user.id, async (client) => {
      const sr = await client.query(
        `SELECT s.id, s.certification_id, c.code AS exam, s.status
         FROM exam_sessions s
         JOIN certifications c ON c.id = s.certification_id
         WHERE s.id = $1 AND s.user_id = $2 FOR UPDATE`,
        [sessionId, user.id]
      );
      if (!sr.rowCount) return res.status(404).json({ error: 'Sessao nao encontrada.' });
      const session = sr.rows[0];
      if (!(await hasCertificationAccess(client,user.id,session.certification_id))) return res.status(403).json({error:'Sem acesso a esta certificacao.'});
      if (session.status !== 'in_progress') return res.status(409).json({ error: 'Sessao ja foi finalizada.' });

      const withdrawn = await client.query(`SELECT 1 FROM exam_session_questions sq
        LEFT JOIN questions q ON q.id=sq.question_id
        WHERE sq.session_id=$1 AND (q.id IS NULL OR q.status <> 'published' OR q.license_status <> 'authorized' OR q.current_version_id<>sq.question_version_id) LIMIT 1`,[sessionId]);
      if (withdrawn.rowCount) return res.status(403).json({error:'Conteudo do simulado indisponivel.'});

      const qr = await client.query(
        `SELECT sq.position, sq.question_id, sq.question_version_id, sq.answer, sq.response_ms,
                qv.question_type, qv.stem, qv.answer_key, qv.points, qv.explanation, qv.why_correct,
                t.name AS topic, d.code AS domain_code
         FROM exam_session_questions sq
         JOIN question_versions qv ON qv.id = sq.question_version_id
         LEFT JOIN topics t ON t.id = qv.topic_id
         LEFT JOIN certification_domains d ON d.id = qv.domain_id
         WHERE sq.session_id = $1
         ORDER BY sq.position`,
        [sessionId]
      );

      let totalEarned = 0;
      let totalMax = 0;
      const results = [];

      for (const q of qr.rows) {
        const answer = q.answer;
        const type = q.question_type || 'single_choice';
        const singleCorrect = type === 'single_choice' && Array.isArray(q.answer_key) ? q.answer_key[0] : null;
        const evalInput = {
          question_type: type,
          correct: singleCorrect,
          correct_json: type !== 'single_choice' ? JSON.stringify(q.answer_key) : null,
          points: Number(q.points || 1),
        };
        const ev = answer == null
          ? { isCorrect: false, pointsEarned: 0, pointsMax: Math.max(1, Number(q.points || 1)), correctPayload: q.answer_key }
          : evaluateQuestion(evalInput, answer);

        totalEarned += Number(ev.pointsEarned || 0);
        totalMax += Number(ev.pointsMax || 0);

        await client.query(
          `UPDATE exam_session_questions SET is_correct = $3, points_earned = $4, points_max = $5
           WHERE session_id = $1 AND position = $2`,
          [sessionId, q.position, ev.isCorrect, ev.pointsEarned, ev.pointsMax]
        );

        if (answer != null) {
          await client.query(
            `INSERT INTO question_attempts(
               user_id, question_id, question_version_id, certification_id, question_type,
               selected, correct_snapshot, is_correct, points_earned, points_max,
               study_mode, exam_session_id, response_ms
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'simulado',$11,$12)`,
            [
              user.id, q.question_id, q.question_version_id, session.certification_id, type,
              JSON.stringify(answer), JSON.stringify(ev.correctPayload), ev.isCorrect,
              ev.pointsEarned, ev.pointsMax, sessionId, q.response_ms,
            ]
          );
          await client.query(
            `INSERT INTO certification_question_progress(user_id,certification_id,question_id,status,last_reviewed_at)
             VALUES ($1,$4,$2,$3,now())
             ON CONFLICT (user_id,certification_id,question_id) DO UPDATE SET status = EXCLUDED.status, last_reviewed_at = now()`,
            [user.id, q.question_id, ev.isCorrect ? 'acertei' : 'errei',session.certification_id]
          );
        }

        results.push({
          position: q.position,
          question_id: Number(q.question_id),
          question_version_id: Number(q.question_version_id),
          question_type: type,
          answered: answer != null,
          selected: answer,
          correct_payload: ev.correctPayload,
          is_correct: ev.isCorrect,
          points_earned: ev.pointsEarned,
          points_max: ev.pointsMax,
          question: q.stem,
          topic: q.topic,
          domain_code: q.domain_code,
          explanation: q.explanation,
          why_correct: q.why_correct,
        });
      }

      const pct = totalMax > 0 ? Number(((totalEarned / totalMax) * 100).toFixed(2)) : 0;
      await client.query(
        `UPDATE exam_sessions SET status = 'submitted', submitted_at = now(), points_earned = $2, points_max = $3, raw_score_pct = $4
         WHERE id = $1`,
        [sessionId, totalEarned, totalMax, pct]
      );

      return res.status(200).json({
        ok: true,
        session_id: sessionId,
        exam: session.exam,
        points_earned: totalEarned,
        points_max: totalMax,
        raw_score_pct: pct,
        passed: pct >= 70,
        results,
      });
    });
  } catch (e) {
    console.error('[exam/submit]', e);
    return res.status(500).json({ error: 'Falha ao finalizar simulado.' });
  }
};
