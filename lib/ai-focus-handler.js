'use strict';
const { cleanExam, lookupCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('./db');
const { resolveRequestUser } = require('./auth');
const collections = require('../public/ai-collections');
const { classifyStudyQuestion } = require('./ai-topic-classifier');

const validDay = (d) => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const n = new Date(d + 'T12:00:00Z');
  return Number.isFinite(n.valueOf()) && n.toISOString().slice(0, 10) === d;
};

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const exam = cleanExam(req.query?.exam);
  const date = String(req.query?.date || '');
  const group = String(req.query?.group || 'daily');
  if (group !== 'daily' && !Object.hasOwn(collections, group)) return res.status(400).json({ error: 'Grupo invalido' });
  if (!validDay(date)) return res.status(400).json({ error: 'Data invalida' });
  const offset = Number(req.query?.tz_offset);
  const minutes = Number.isInteger(offset) && Math.abs(offset) <= 840 ? offset : 0;

  try {
    return await withUserContext(user.id, async (client) => {
      const certId = await lookupCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId, user.roles))) {
        return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });
      }

      if (group !== 'daily') {
        const result = await client.query(
          `SELECT q.id, COALESCE(t.name, 'Outro') AS topic, qv.stem AS question,
                  d.code AS domain_code, qv.exam_keyword,
                  EXISTS (SELECT 1 FROM question_attempts a WHERE a.question_id = q.id AND a.user_id = $1 AND a.certification_id = $2) AS answered
           FROM question_certifications qc
           JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
           JOIN question_versions qv ON qv.id = q.current_version_id
           LEFT JOIN topics t ON t.id = qv.topic_id
           LEFT JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
           WHERE qc.certification_id = $2
           ORDER BY q.id`,
          [user.id, certId]
        );
        const items = [];
        const answeredIds = [];
        for (const row of result.rows) {
          const classification = classifyStudyQuestion(row);
          if (classification?.domain !== group) continue;
          const id = Number(row.id);
          items.push({ id, category: classification.category });
          if (row.answered) answeredIds.push(id);
        }
        return res.status(200).json({
          date, user_id: user.handle, exam, group, title: collections[group],
          rationale: 'Questoes agrupadas por dominio da certificacao.',
          source: 'postgresql-topic-filter', ids: items.map(i => i.id), items, answered_ids: answeredIds,
        });
      }

      const fqRes = await client.query(
        `SELECT id, title, rationale FROM study_ai_focus_queues
         WHERE user_id = $1 AND certification_id = $2 AND study_date = $3`,
        [user.id, certId, date]
      );
      const rec = fqRes.rows[0] || null;
      let valid = [];
      if (rec) {
        const itemsRes = await client.query(
          `SELECT i.question_id FROM study_ai_focus_queue_items i
           JOIN questions q ON q.id = i.question_id AND q.status = 'published' AND q.license_status = 'authorized'
           WHERE i.queue_id = $1 ORDER BY i.position`,
          [rec.id]
        );
        valid = itemsRes.rows.map(r => Number(r.question_id));
      }

      const attemptsRes = await client.query(
        `SELECT DISTINCT question_id FROM question_attempts
         WHERE user_id = $1 AND certification_id = $2
           AND (study_mode = $3 OR (
             answered_at >= ($4::timestamp AT TIME ZONE 'UTC') + ($5 * interval '1 minute')
             AND answered_at < ($4::timestamp AT TIME ZONE 'UTC') + interval '1 day' + ($5 * interval '1 minute')
           ))`,
        [user.id, certId, 'ai-daily:' + date, date, minutes]
      );
      const validSet = new Set(valid);
      return res.status(200).json({
        date, user_id: user.handle, exam, group: 'daily',
        title: rec?.title || 'Recomendacoes do dia',
        rationale: rec?.rationale || '',
        source: rec ? 'postgresql' : 'none',
        ids: valid,
        items: [],
        answered_ids: attemptsRes.rows.map(r => Number(r.question_id)).filter(id => validSet.has(id)),
      });
    });
  } catch (e) {
    console.error('[ai-focus]', e.code || e.name, e.message);
    return res.status(500).json({ error: 'Falha ao carregar a fila personalizada.' });
  }
};
