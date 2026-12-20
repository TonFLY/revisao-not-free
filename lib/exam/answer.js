'use strict';
const { withUserContext, setCorsHeaders, hasCertificationAccess } = require('../db');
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
      const sr = await client.query(`SELECT status, certification_id FROM exam_sessions WHERE id = $1 AND user_id = $2`, [sessionId, user.id]);
      if (!sr.rowCount) return res.status(404).json({ error: 'Sessao nao encontrada.' });
      if (!(await hasCertificationAccess(client, user.id, sr.rows[0].certification_id))) return res.status(403).json({error:'Sem acesso a esta certificacao.'});
      if (sr.rows[0].status !== 'in_progress') return res.status(409).json({ error: 'Sessao ja finalizada.' });

      const updated = await client.query(
        `UPDATE exam_session_questions
         SET answer = $3, answered_at = now(), response_ms = $4
         WHERE session_id = $1 AND position = $2`,
        [sessionId, position, b.answer !== undefined ? JSON.stringify(b.answer) : null,
         Number.isFinite(Number(b.response_ms)) ? Math.max(0, Math.floor(Number(b.response_ms))) : null]
      );
      if (!updated.rowCount) return res.status(404).json({error:'Questao nao encontrada.'});
      return res.status(200).json({ ok: true, position });
    });
  } catch (e) {
    console.error('[exam/answer]', e);
    return res.status(500).json({ error: 'Falha ao salvar resposta.' });
  }
};
