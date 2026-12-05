'use strict';
const { cleanExam, resolveCertificationId, withUserContext, setCorsHeaders } = require('../lib/db');
const { resolveRequestUser } = require('../lib/auth');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const exam = cleanExam(req.query?.exam || 'DP-300');

  try {
    const summary = await withUserContext(user.id, async (client) => {
      const certId = await resolveCertificationId(exam, client);
      const r = await client.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'acertei')::int AS acertei,
                COUNT(*) FILTER (WHERE status = 'errei')::int AS errei,
                COUNT(*) FILTER (WHERE status = 'revisar')::int AS revisar,
                COUNT(*) FILTER (WHERE status = 'pendente')::int AS pendente
         FROM v_question_performance
         WHERE user_pk = $1 AND exam = $2 AND lower(ltrim(COALESCE(topic, ''))) NOT LIKE 'decoreba%'`,
        [user.id, exam]
      );
      const topics = await client.query(
        `SELECT topic, COUNT(*)::int AS total,
                COALESCE(SUM(total_attempts), 0)::int AS attempts,
                COALESCE(SUM(correct_attempts), 0)::int AS correct_attempts,
                COALESCE(SUM(wrong_attempts), 0)::int AS wrong_attempts
         FROM v_question_performance
         WHERE user_pk = $1 AND exam = $2 AND lower(ltrim(COALESCE(topic, ''))) NOT LIKE 'decoreba%'
         GROUP BY topic ORDER BY wrong_attempts DESC, topic`,
        [user.id, exam]
      );
      return { user: user.handle, exam, resumo: r.rows[0] || {}, topics: topics.rows };
    });

    if (process.env.GEMINI_SYNC_URL) {
      const resp = await fetch(process.env.GEMINI_SYNC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(summary),
      });
      return res.status(200).json({ ok: resp.ok, synced: true, summary });
    }
    return res.status(200).json({ ok: true, synced: false, summary });
  } catch (e) {
    console.error('[gemini-sync]', e);
    return res.status(500).json({ error: 'Falha ao gerar resumo de sincronizacao.' });
  }
};
