'use strict';
const { cleanExam, resolveCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('../lib/db');
const { resolveRequestUser, handleAuthRequest } = require('../lib/auth');
const { buildSchedule, dayString } = require('../lib/study-scheduler');

module.exports = async function handler(req, res) {
  const mode = req.query?.mode;
  if (mode === 'certifications') return require('../lib/certifications-handler')(req, res);
  if (mode === 'auth') return handleAuthRequest(req, res);
  if (mode === 'study-chat') return require('../lib/study-chat-handler')(req, res);
  if (mode === 'cases') return require('../lib/case-studies-handler')(req, res);
  if (mode === 'oauth') return require('../lib/mcp-oauth-handler')(req, res);
  if (mode === 'mcp-public') return require('../lib/mcp-public-handler')(req, res);
  if (mode === 'mcp') return require('../lib/mcp-handler')(req, res);
  if (mode === 'feedback') return require('../lib/study-feedback-handler')(req, res);
  if (mode === 'notes') return require('../lib/study-notes-handler')(req, res);
  if (mode === 'ai-focus') return require('../lib/ai-focus-handler')(req, res);
  if (mode === 'daily-mission') return require('../lib/daily-mission-handler')(req, res);

  setCorsHeaders(req, res, 'GET,PUT,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET', 'PUT'].includes(req.method)) return res.status(405).json({ error: 'Metodo invalido' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const exam = cleanExam(req.query?.exam);
  const clientDay = String(req.query?.day || '');
  const todayLocal = /^\d{4}-\d{2}-\d{2}$/.test(clientDay) && Number.isFinite(Date.parse(clientDay + 'T12:00:00Z'))
    ? clientDay : dayString(new Date());
  const requestedOffset = Number(req.query?.tz_offset);
  const tzOffset = Number.isInteger(requestedOffset) && requestedOffset >= -840 && requestedOffset <= 840 ? requestedOffset : 0;

  try {
    return await withUserContext(user.id, async (client) => {
      const certId = await resolveCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId, user.roles))) {
        return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });
      }

      if (req.method === 'PUT') {
        const date = String(req.body?.exam_date || '');
        const days = req.body?.study_days;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date + 'T12:00:00Z')) || date <= new Date().toISOString().slice(0, 10)) {
          return res.status(400).json({ error: 'Informe uma data futura valida.' });
        }
        if (!Array.isArray(days) || !days.length || days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) {
          return res.status(400).json({ error: 'Selecione os dias de estudo.' });
        }
        const uniqueDays = [...new Set(days)].sort((a, b) => a - b);
        await client.query(
          `INSERT INTO study_plans(user_id, certification_id, exam_date, study_days)
           VALUES ($1, $2, $3, $4::smallint[])
           ON CONFLICT (user_id, certification_id)
           DO UPDATE SET exam_date = EXCLUDED.exam_date, study_days = EXCLUDED.study_days, updated_at = now()`,
          [user.id, certId, date, uniqueDays]
        );
      }

      const planRes = await client.query(
        `SELECT to_char(exam_date, 'YYYY-MM-DD') AS exam_date, study_days
         FROM study_plans WHERE user_id = $1 AND certification_id = $2`,
        [user.id, certId]
      );
      const todayRes = await client.query(
        `SELECT DISTINCT question_id FROM question_attempts
         WHERE user_id = $1 AND certification_id = $2
           AND answered_at >= ($3::timestamp AT TIME ZONE 'UTC') + ($4 * interval '1 minute')
           AND answered_at < ($3::timestamp AT TIME ZONE 'UTC') + interval '1 day' + ($4 * interval '1 minute')`,
        [user.id, certId, todayLocal, tzOffset]
      );

      const currentPlan = planRes.rows[0]
        ? { exam_date: planRes.rows[0].exam_date, study_days: (planRes.rows[0].study_days || []).join(',') }
        : null;
      const answeredTodayIds = todayRes.rows.map(r => Number(r.question_id));
      let schedule = null;
      let daily_queue = null;

      if (currentPlan) {
        const qRes = await client.query(
          `SELECT q.id, COALESCE(uq.status, 'pendente') AS status, uq.last_reviewed_at AS last_reviewed,
                  qv.question_type, qv.answer_key, qv.interaction
           FROM question_certifications qc
           JOIN questions q ON q.id = qc.question_id AND q.status = 'published'
           JOIN question_versions qv ON qv.id = q.current_version_id
           LEFT JOIN user_questions uq ON uq.user_id = $1 AND uq.question_id = q.id
           WHERE qc.certification_id = $2`,
          [user.id, certId]
        );
        const questions = qRes.rows.map(q => ({
          id: Number(q.id), status: q.status, last_reviewed: q.last_reviewed,
          question_type: q.question_type, correct: q.answer_key ? 'X' : null,
          correct_json: q.answer_key ? JSON.stringify(q.answer_key) : null,
          interaction_json: q.interaction ? JSON.stringify(q.interaction) : null,
        }));

        schedule = buildSchedule({
          questions, examDate: currentPlan.exam_date,
          studyDays: planRes.rows[0].study_days.map(Number),
          today: todayLocal, answeredToday: answeredTodayIds,
        });

        const proposedSlot = schedule.today || { new: [], reviews: [] };
        const proposedNew = [...new Set((proposedSlot.new || []).map(Number))].filter(n => n > 0);
        const proposedRev = [...new Set((proposedSlot.reviews || []).map(Number))].filter(n => n > 0 && !proposedNew.includes(n));

        const qRow = await client.query(
          `INSERT INTO study_daily_queues(user_id, certification_id, study_date)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, certification_id, study_date) DO UPDATE SET study_date = study_daily_queues.study_date
           RETURNING id`,
          [user.id, certId, todayLocal]
        );
        const queueId = Number(qRow.rows[0].id);

        const existingItems = await client.query(
          `SELECT kind, question_id FROM study_daily_queue_items WHERE queue_id = $1 ORDER BY kind, position`,
          [queueId]
        );
        if (existingItems.rowCount === 0 && (proposedNew.length || proposedRev.length)) {
          let pos = 0;
          for (const qid of proposedNew) {
            await client.query(`INSERT INTO study_daily_queue_items(queue_id, kind, position, question_id) VALUES ($1,'new',$2,$3) ON CONFLICT DO NOTHING`, [queueId, pos++, qid]);
          }
          pos = 0;
          for (const qid of proposedRev) {
            await client.query(`INSERT INTO study_daily_queue_items(queue_id, kind, position, question_id) VALUES ($1,'review',$2,$3) ON CONFLICT DO NOTHING`, [queueId, pos++, qid]);
          }
          daily_queue = { new: proposedNew, reviews: proposedRev };
        } else {
          daily_queue = {
            new: existingItems.rows.filter(i => i.kind === 'new').map(i => Number(i.question_id)),
            reviews: existingItems.rows.filter(i => i.kind === 'review').map(i => Number(i.question_id)),
          };
        }

        schedule.today = { date: todayLocal, ...daily_queue };
        const todaySlot = schedule.days.find(d => d.date === todayLocal);
        if (todaySlot) { todaySlot.new = daily_queue.new; todaySlot.reviews = daily_queue.reviews; }

        const topicsRes = await client.query(
          `SELECT to_char(study_date, 'YYYY-MM-DD') AS date, topic FROM study_daily_topics
           WHERE user_id = $1 AND certification_id = $2 AND study_date >= $3`,
          [user.id, certId, todayLocal]
        );
        const dayMap = new Map(schedule.days.map(d => [d.date, d]));
        for (const t of topicsRes.rows) {
          const day = dayMap.get(t.date);
          if (day) day.topic = t.topic;
          if (t.date === todayLocal) { schedule.topic = t.topic; schedule.today.topic = t.topic; }
        }
      }

      return res.status(200).json({ plan: currentPlan, answered_today: answeredTodayIds, schedule, daily_queue });
    });
  } catch (e) {
    console.error('[study-plan]', e);
    return res.status(500).json({ error: 'Falha ao carregar plano de estudos.' });
  }
};
