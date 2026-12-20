'use strict';
const { cleanExam, lookupCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('../lib/db');
const { resolveRequestUser } = require('../lib/auth');

function cleanLabId(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 120);
}
function cleanStatus(value) {
  const v = String(value || '').toLowerCase();
  return ['not_started', 'in_progress', 'completed'].includes(v) ? v : 'in_progress';
}

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,POST,OPTIONS');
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
          `SELECT lab_id, status, completed, started_at, completed_at, last_opened_at, notes, updated_at
           FROM lab_progress
           WHERE user_id = $1 AND certification_id = $2
           ORDER BY updated_at DESC`,
          [user.id, certId]
        );
        return res.status(200).json({ items: r.rows });
      }

      if (req.method === 'POST') {
        const b = req.body || {};
        const labId = cleanLabId(b.lab_id);
        if (!labId) return res.status(400).json({ error: 'lab_id obrigatorio.' });

        const action = String(b.action || 'status').toLowerCase();
        let status = cleanStatus(b.status);
        let completed = status === 'completed';
        if (action === 'open') { status = 'in_progress'; completed = false; }
        else if (action === 'complete') { status = 'completed'; completed = true; }
        else if (action === 'reset') { status = 'not_started'; completed = false; }

        const notes = b.notes == null ? null : String(b.notes).slice(0, 4000);
        const isOpen = action === 'open';

        const r = await client.query(
          `INSERT INTO lab_progress(user_id, certification_id, lab_id, status, completed, started_at, completed_at, last_opened_at, notes, updated_at)
           VALUES (
             $1, $2, $3, $4, $5,
             CASE WHEN $4 = 'not_started' THEN NULL ELSE now() END,
             CASE WHEN $5 THEN now() ELSE NULL END,
             CASE WHEN $7 THEN now() ELSE NULL END,
             $6, now()
           )
           ON CONFLICT (user_id, certification_id, lab_id)
           DO UPDATE SET
             status = EXCLUDED.status,
             completed = EXCLUDED.completed,
             started_at = CASE WHEN EXCLUDED.status = 'not_started' THEN NULL WHEN lab_progress.started_at IS NULL THEN now() ELSE lab_progress.started_at END,
             completed_at = CASE WHEN EXCLUDED.completed THEN COALESCE(lab_progress.completed_at, now()) ELSE NULL END,
             last_opened_at = CASE WHEN $7 THEN now() ELSE lab_progress.last_opened_at END,
             notes = COALESCE(EXCLUDED.notes, lab_progress.notes),
             updated_at = now()
           RETURNING lab_id, status, completed, started_at, completed_at, last_opened_at, notes, updated_at`,
          [user.id, certId, labId, status, completed, notes, isOpen]
        );
        return res.status(200).json(r.rows[0]);
      }

      return res.status(405).json({ error: 'Method not allowed' });
    });
  } catch (e) {
    console.error('[labs]', e);
    return res.status(500).json({ error: 'Erro ao salvar progresso do lab.' });
  }
};
