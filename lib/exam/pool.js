'use strict';
const { cleanExam, lookupCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('../db');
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
      const certId = await lookupCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId, user.roles))) {
        return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });
      }
      const r = await client.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE q.origin = 'real')::int AS real_count,
                COUNT(*) FILTER (WHERE q.origin <> 'real')::int AS legacy_count
         FROM question_certifications qc
         JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
         WHERE qc.certification_id = $1`,
        [certId]
      );
      const domRes = await client.query(
        `SELECT COALESCE(d.code, 'geral') AS code,
                COALESCE(d.name, d.code, 'Geral') AS name,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE q.origin = 'real')::int AS real_count
         FROM question_certifications qc
         JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
         JOIN question_versions qv ON qv.id = q.current_version_id
         LEFT JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
         WHERE qc.certification_id = $1
         GROUP BY COALESCE(d.code, 'geral'), COALESCE(d.name, d.code, 'Geral')
         ORDER BY total DESC, code ASC`,
        [certId]
      );
      const counts = r.rows[0] || { total: 0, real_count: 0, legacy_count: 0 };
      const byCode = Object.fromEntries(domRes.rows.map(row => [String(row.code).toLowerCase(), Number(row.real_count || row.total || 0)]));
      return res.status(200).json({
        exam,
        ...counts,
        real_total: counts.real_count,
        fallback_total: counts.legacy_count,
        domains: domRes.rows,
        platform: byCode.platform || 0,
        security: byCode.security || 0,
        performance: byCode.performance || 0,
        automation: byCode.automation || 0,
        hadr: byCode.hadr || 0,
      });
    });
  } catch (e) {
    console.error('[exam/pool]', e);
    return res.status(500).json({ error: 'Falha ao consultar banco de questoes.' });
  }
};
