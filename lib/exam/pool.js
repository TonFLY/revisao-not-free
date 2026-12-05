'use strict';
const { cleanExam, resolveCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('../db');
const { resolveRequestUser } = require('../auth');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const exam = cleanExam(req.query?.exam);

  try {
    return await withUserContext(user.id, async (client) => {
      const certId = await resolveCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId, user.roles))) {
        return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });
      }
      const r = await client.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE q.origin = 'real')::int AS real_count,
                COUNT(*) FILTER (WHERE q.origin <> 'real')::int AS legacy_count
         FROM question_certifications qc
         JOIN questions q ON q.id = qc.question_id AND q.status = 'published'
         WHERE qc.certification_id = $1`,
        [certId]
      );
      return res.status(200).json({ exam, ...r.rows[0] });
    });
  } catch (e) {
    console.error('[exam/pool]', e);
    return res.status(500).json({ error: 'Falha ao consultar banco de questoes.' });
  }
};
