'use strict';
const { withUserContext, setCorsHeaders } = require('../db');
const { resolveRequestUser } = require('../auth');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const b = req.body || {};
  const sessionId = String(b.session_id || '').trim();
  const position = parseInt(b.position, 10);
  if (!sessionId || !Number.isSafeInteger(position) || position < 1) {
    return res.status(400).json({ error: 'session_id e position sao obrigatorios.' });
  }

  try {
    return await withUserContext(user.id, async (client) => {
      const r = await client.query(
        `UPDATE exam_session_questions SET marked_for_review = $3
         WHERE session_id = $1 AND position = $2
           AND EXISTS (SELECT 1 FROM exam_sessions s WHERE s.id = $1 AND s.user_id = $4 AND s.status = 'in_progress')
         RETURNING position, marked_for_review`,
        [sessionId, position, Boolean(b.marked), user.id]
      );
      if (!r.rowCount) return res.status(404).json({ error: 'Sessao ou questao nao encontrada.' });
      return res.status(200).json({ ok: true, ...r.rows[0] });
    });
  } catch (e) {
    console.error('[exam/mark]', e);
    return res.status(500).json({ error: 'Falha ao marcar questao.' });
  }
};
