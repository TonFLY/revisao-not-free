'use strict';
const { cleanExam, lookupCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('../lib/db');
const { resolveRequestUser } = require('../lib/auth');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,POST,OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const exam = cleanExam(req.query?.exam);

  try {
    return await withUserContext(user.id, async (client) => {
      const certId = await lookupCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId))) return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });

      if (req.method === 'GET') {
        const r = await client.query(
          `SELECT c.id, c.front, c.back, c.topic, c.source_question_id,
                  p.due_at, p.interval_days, p.repetitions, p.last_grade
           FROM flashcards c
           LEFT JOIN flashcard_progress p ON p.flashcard_id = c.id AND p.user_id = c.user_id
           WHERE c.user_id = $1 AND c.certification_id = $2
             AND (c.source_question_id IS NULL OR EXISTS(SELECT 1 FROM questions q WHERE q.id=c.source_question_id AND q.status='published' AND q.license_status='authorized'))
             AND NOT EXISTS(SELECT 1 FROM exam_sessions es JOIN exam_session_questions sq ON sq.session_id=es.id
               WHERE es.user_id=$1 AND es.certification_id=$2 AND es.status='in_progress' AND sq.question_id=c.source_question_id)
           ORDER BY c.id DESC`,
          [user.id, certId]
        );
        return res.status(200).json(r.rows);
      }

      if (req.method !== 'POST') return res.status(405).json({ error: 'Metodo nao permitido' });
      const b = req.body || {};
      const action = b.action || 'create';

      if (action === 'create' || action === 'import') {
        const cards = action === 'import' ? b.cards : [b];
        if (!Array.isArray(cards) || cards.length < 1 || cards.length > 300) {
          return res.status(400).json({ error: 'Envie de 1 a 300 cartoes por lote' });
        }
        let count = 0;
        for (const c of cards) {
          const front = String(c.front || '').trim();
          const back = String(c.back || '').trim();
          if (!front || !back || front.length > 10000 || back.length > 20000) continue;
          await client.query(
            `INSERT INTO flashcards(user_id, certification_id, front, back, topic) VALUES ($1,$2,$3,$4,$5)`,
            [user.id, certId, front, back, String(c.topic || 'Geral').slice(0, 200)]
          );
          count++;
        }
        return res.status(200).json({ imported: count });
      }

      if (action === 'generate') {
        const r = await client.query(
          `INSERT INTO flashcards(user_id, certification_id, front, back, topic, source_question_id)
           SELECT $1, $2, qv.stem,
                  COALESCE(NULLIF(qv.memory_rule,''), NULLIF(qv.why_correct,''), NULLIF(qv.explanation,''), 'Resp.: ' || COALESCE(qv.answer_key->>0, '?')),
                  COALESCE(t.name, 'Geral'),
                  q.id
           FROM question_certifications qc
           JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
           JOIN question_versions qv ON qv.id = q.current_version_id AND qv.question_type = 'single_choice'
           LEFT JOIN topics t ON t.id = qv.topic_id
           WHERE qc.certification_id = $2
             AND EXISTS(SELECT 1 FROM question_attempts a WHERE a.user_id=$1 AND a.certification_id=$2 AND a.question_version_id=qv.id AND a.selected IS NOT NULL)
             AND NOT EXISTS(SELECT 1 FROM exam_sessions es JOIN exam_session_questions sq ON sq.session_id=es.id
               WHERE es.user_id=$1 AND es.certification_id=$2 AND es.status='in_progress' AND sq.question_id=q.id)
             AND NOT EXISTS (SELECT 1 FROM flashcards f WHERE f.user_id = $1 AND f.certification_id = $2 AND f.source_question_id = q.id)`,
          [user.id, certId]
        );
        return res.status(200).json({ created: r.rowCount });
      }

      if (action === 'grade') {
        const id = Number(b.id);
        const grade = Number(b.grade);
        if (!Number.isSafeInteger(id) || id < 1 || ![0, 1, 2].includes(grade)) {
          return res.status(400).json({ error: 'Avaliacao invalida' });
        }
        const check = await client.query(`SELECT id FROM flashcards WHERE id = $1 AND user_id = $2 AND certification_id = $3`, [id, user.id, certId]);
        if (!check.rowCount) return res.status(404).json({ error: 'Cartao nao encontrado' });
        const prior = await client.query(
          `SELECT interval_days, ease, repetitions FROM flashcard_progress WHERE user_id = $1 AND flashcard_id = $2`,
          [user.id, id]
        );
        const p = prior.rows[0] || { interval_days: 0, ease: 2.5, repetitions: 0 };
        const reps = grade === 0 ? 0 : Number(p.repetitions) + 1;
        const ease = Math.max(1.3, Number(p.ease) + (grade === 2 ? 0.1 : grade === 1 ? -0.15 : -0.2));
        const days = grade === 0 ? 0 : grade === 1 ? 1 : reps === 1 ? 1 : reps === 2 ? 3 : Math.max(4, Math.round(Number(p.interval_days) * ease));
        const due = new Date(Date.now() + (grade === 0 ? 10 / 1440 : days) * 86400000);
        const label = ['errei', 'dificil', 'acertei'][grade];

        await client.query(
          `INSERT INTO flashcard_progress(user_id, flashcard_id, interval_days, ease, repetitions, due_at, last_grade, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,now())
           ON CONFLICT (user_id, flashcard_id)
           DO UPDATE SET interval_days=$3, ease=$4, repetitions=$5, due_at=$6, last_grade=$7, updated_at=now()`,
          [user.id, id, days, ease, reps, due, label]
        );
        return res.status(200).json({ ok: true, due_at: due.toISOString() });
      }

      if (action === 'delete') {
        const id = Number(b.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'ID invalido' });
        await client.query(`DELETE FROM flashcards WHERE id = $1 AND user_id = $2 AND certification_id = $3`, [id, user.id, certId]);
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ error: 'Acao invalida' });
    });
  } catch (e) {
    console.error('[flashcards]', e.code || e.name, e.message);
    return res.status(500).json({ error: 'Nao foi possivel acessar os flashcards.' });
  }
};
