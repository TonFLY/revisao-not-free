'use strict';
const { cleanExam, lookupCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('./db');
const { resolveRequestUser } = require('./auth');

const levels = new Set(['difficulty', 'uncertain', 'review']);

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) return res.status(405).json({ error: 'Metodo invalido' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const exam = cleanExam(req.query?.exam);

  try {
    return await withUserContext(user.id, async (client) => {
      const certId = await lookupCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId))) return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });

      if (req.method === 'GET') {
        const fb = await client.query(
          `SELECT id, topic, difficulty_level, comment, question_id, is_resolved, created_at, updated_at
           FROM study_learning_feedback
           WHERE user_id = $1 AND certification_id = $2
           ORDER BY is_resolved, updated_at DESC LIMIT 100`,
          [user.id, certId]
        );
        const diff = await client.query(
          `SELECT DISTINCT question_id FROM study_learning_feedback
           WHERE user_id = $1 AND certification_id = $2 AND NOT is_resolved AND difficulty_level = 'difficulty' AND question_id IS NOT NULL`,
          [user.id, certId]
        );
        return res.status(200).json({ feedback: fb.rows, difficulty_question_ids: diff.rows.map(r => Number(r.question_id)) });
      }

      if (req.method === 'POST') {
        const b = req.body || {};
        const topic = String(b.topic || '').trim();
        const level = String(b.difficulty_level || '');
        const comment = String(b.comment || '').trim();
        const questionId = b.question_id == null ? null : Number(b.question_id);
        if (!topic || topic.length > 200 || !levels.has(level) || comment.length > 1000 ||
            (questionId !== null && (!Number.isSafeInteger(questionId) || questionId <= 0))) {
          return res.status(400).json({ error: 'Feedback invalido' });
        }
        if (questionId !== null) {
          const q = await client.query(
            `SELECT 1 FROM question_certifications WHERE question_id = $1 AND certification_id = $2`,
            [questionId, certId]
          );
          if (!q.rowCount) return res.status(404).json({ error: 'Questao nao encontrada' });
        }
        const r = await client.query(
          `INSERT INTO study_learning_feedback(user_id, certification_id, topic, difficulty_level, comment, question_id)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [user.id, certId, topic, level, comment || null, questionId]
        );
        return res.status(201).json({ ok: true, id: Number(r.rows[0].id) });
      }

      const id = Number(req.body?.id);
      if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'ID invalido' });

      if (req.method === 'DELETE') {
        const r = await client.query(
          `DELETE FROM study_learning_feedback WHERE id = $1 AND user_id = $2 AND certification_id = $3 RETURNING id`,
          [id, user.id, certId]
        );
        return res.status(r.rowCount ? 200 : 404).json(r.rowCount ? { ok: true } : { error: 'Feedback nao encontrado' });
      }

      const b = req.body || {};
      if (typeof b.is_resolved !== 'boolean') return res.status(400).json({ error: 'Informe is_resolved' });
      const r = await client.query(
        `UPDATE study_learning_feedback SET is_resolved = $4, updated_at = now()
         WHERE id = $1 AND user_id = $2 AND certification_id = $3 RETURNING id`,
        [id, user.id, certId, b.is_resolved]
      );
      return res.status(r.rowCount ? 200 : 404).json(r.rowCount ? { ok: true } : { error: 'Feedback nao encontrado' });
    });
  } catch (e) {
    console.error('[study-feedback]', e);
    return res.status(500).json({ error: 'Falha ao processar feedback.' });
  }
};
