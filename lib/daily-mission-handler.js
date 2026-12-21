'use strict';
const { cleanExam, lookupCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('./db');
const { resolveRequestUser } = require('./auth');
const { classifyStudyQuestion } = require('./ai-topic-classifier');
const { buildDailyMission, DAYS, EXAM_DATE } = require('./daily-mission');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const exam = cleanExam(req.query?.exam);
  if (exam !== 'DP-300') return res.status(400).json({ error: 'Esta missao e exclusiva da DP-300.' });
  const passes = Number(req.query?.passes || 2);
  if (![2, 3].includes(passes)) return res.status(400).json({ error: 'Selecione 2 ou 3 voltas.' });
  const date = String(req.query?.date || DAYS[0]);
  if (!DAYS.includes(date)) return res.status(400).json({ error: 'Data fora da reta final.' });
  const rawOffset = Number(req.query?.tz_offset);
  const offset = Number.isInteger(rawOffset) && Math.abs(rawOffset) <= 840 ? rawOffset : 180;

  try {
    return await withUserContext(user.id, async (client) => {
      const certId = await lookupCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId, user.roles))) {
        return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });
      }

      const qRes = await client.query(
        `SELECT q.id, COALESCE(t.name, 'Outro') AS topic, qv.stem AS question,
                d.code AS domain_code, qv.exam_keyword, COALESCE(uq.status, 'pendente') AS status
         FROM question_certifications qc
         JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
         JOIN question_versions qv ON qv.id = q.current_version_id
         LEFT JOIN topics t ON t.id = qv.topic_id
         LEFT JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
         LEFT JOIN certification_question_progress uq ON uq.user_id = $1 AND uq.question_id = q.id AND uq.certification_id=$2
         WHERE qc.certification_id = $2
           AND lower(ltrim(COALESCE(t.name, ''))) NOT LIKE 'decoreba%'
         ORDER BY q.id`,
        [user.id, certId]
      );

      const questions = qRes.rows.map(q => {
        const category = classifyStudyQuestion(q);
        return {
          id: Number(q.id), topic: q.topic, status: q.status,
          domain: category?.domain || 'other', category: category?.category || q.topic || 'Outros',
        };
      });

      const histRes = await client.query(
        `WITH attempts AS (
           SELECT question_id, study_mode, is_correct,
                  ROW_NUMBER() OVER (PARTITION BY question_id, study_mode ORDER BY answered_at DESC, id DESC) AS rn
           FROM question_attempts
           WHERE user_id = $1 AND certification_id = $2
             AND study_mode IN ('daily23-p1', 'daily23-p2', 'daily23-p3')
             AND answered_at >= ($3::timestamp AT TIME ZONE 'UTC') + ($5 * interval '1 minute')
             AND answered_at < ($4::timestamp AT TIME ZONE 'UTC') + ($5 * interval '1 minute')
         )
         SELECT question_id, study_mode, is_correct FROM attempts WHERE rn = 1`,
        [user.id, certId, DAYS[0], EXAM_DATE, offset]
      );

      const mission = buildDailyMission({ questions, attempts: histRes.rows, passes });
      return res.status(200).json({
        ...mission, date, user_id: user.handle, exam,
        source: 'postgresql-question-bank',
      });
    });
  } catch (err) {
    console.error('[daily-mission]', err?.code || err?.message);
    return res.status(500).json({ error: 'Nao foi possivel montar a missao.' });
  }
};
