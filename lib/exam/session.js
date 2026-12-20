'use strict';
const { withUserContext, setCorsHeaders, hasCertificationAccess } = require('../db');
const { resolveRequestUser } = require('../auth');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const sessionId = String(req.query?.session_id || '').trim();
  if (!sessionId) return res.status(400).json({ error: 'session_id obrigatorio.' });

  try {
    return await withUserContext(user.id, async (client) => {
      const sr = await client.query(
        `SELECT s.id AS session_id, s.certification_id, c.code AS exam, s.mode, s.status, s.question_count, s.duration_minutes,
                s.started_at, s.submitted_at, s.points_earned, s.points_max, s.raw_score_pct
         FROM exam_sessions s
         JOIN certifications c ON c.id = s.certification_id
         WHERE s.id = $1 AND s.user_id = $2`,
        [sessionId, user.id]
      );
      if (!sr.rowCount) return res.status(404).json({ error: 'Sessao nao encontrada.' });
      const session = sr.rows[0];
      if (!(await hasCertificationAccess(client,user.id,session.certification_id))) return res.status(403).json({error:'Sem acesso a esta certificacao.'});

      const withdrawn = await client.query(`SELECT 1 FROM exam_session_questions sq
        LEFT JOIN questions q ON q.id=sq.question_id
        WHERE sq.session_id=$1 AND (q.id IS NULL OR q.status <> 'published' OR q.license_status <> 'authorized') LIMIT 1`,[sessionId]);
      if (withdrawn.rowCount) return res.status(403).json({error:'Conteudo do simulado indisponivel.'});

      const qr = await client.query(
        `SELECT sq.position, sq.question_id, sq.question_version_id, sq.answer, sq.marked_for_review,
                sq.answered_at, sq.response_ms, sq.is_correct, sq.points_earned, sq.points_max,
                qv.question_type, qv.stem, qv.interaction, qv.points, qv.difficulty,
                t.name AS topic, d.code AS domain_code,
                CASE WHEN $2 = 'submitted' THEN qv.answer_key ELSE NULL END AS answer_key,
                CASE WHEN $2 = 'submitted' THEN qv.explanation ELSE NULL END AS explanation
         FROM exam_session_questions sq
         JOIN question_versions qv ON qv.id = sq.question_version_id
         LEFT JOIN topics t ON t.id = qv.topic_id
         LEFT JOIN certification_domains d ON d.id = qv.domain_id
         WHERE sq.session_id = $1
         ORDER BY sq.position`,
        [sessionId, session.status]
      );

      const versionIds = qr.rows.map(r => Number(r.question_version_id));
      const optsRes = versionIds.length
        ? await client.query(`SELECT version_id, option_key, position, body FROM question_options WHERE version_id = ANY($1::bigint[]) ORDER BY version_id, position`, [versionIds])
        : { rows: [] };
      const byVer = new Map();
      for (const o of optsRes.rows) {
        const vid = Number(o.version_id);
        if (!byVer.has(vid)) byVer.set(vid, []);
        byVer.get(vid).push(o);
      }

      // Nunca expoe gabarito enquanto status != 'submitted'
      const questions = qr.rows.map(r => {
        const opts = byVer.get(Number(r.question_version_id)) || [];
        const optMap = new Map(opts.map(o => [o.option_key, o.body]));
        const baseInter = r.interaction && typeof r.interaction === 'object' ? { ...r.interaction } : null;
        let hydratedInter = baseInter;
        if (opts.length) {
          const prevById = new Map();
          if (baseInter && Array.isArray(baseInter.options)) {
            for (const o of baseInter.options) {
              const id = String(o?.id ?? o?.key ?? o?.option_key ?? '').toUpperCase().trim();
              if (id) prevById.set(id, o);
            }
          }
          hydratedInter = {
            ...(baseInter || {}),
            options: opts.map(o => ({ ...(prevById.get(o.option_key) || {}), id: o.option_key, text: o.body })),
          };
        }
        return {
          position: r.position,
          question_id: Number(r.question_id),
          question_type: r.question_type,
          question: r.stem,
          option_a: optMap.get('A') ?? null,
          option_b: optMap.get('B') ?? null,
          option_c: optMap.get('C') ?? null,
          option_d: optMap.get('D') ?? null,
          option_e: optMap.get('E') ?? null,
          option_f: optMap.get('F') ?? null,
          options: opts.map(o => ({ key: o.option_key, id: o.option_key, position: o.position, body: o.body, text: o.body })),
          interaction: hydratedInter,
          interaction_json: hydratedInter ? JSON.stringify(hydratedInter) : null,
          topic: r.topic,
          domain_code: r.domain_code,
          difficulty: r.difficulty,
          points: Number(r.points || 1),
          answer: r.answer,
          marked_for_review: Boolean(r.marked_for_review),
          ...(session.status === 'submitted' ? {
            is_correct: r.is_correct,
            points_earned: r.points_earned,
            points_max: r.points_max,
            correct_payload: r.answer_key,
            explanation: r.explanation,
          } : {}),
        };
      });

      return res.status(200).json({ session, questions });
    });
  } catch (e) {
    console.error('[exam/session]', e);
    return res.status(500).json({ error: 'Falha ao carregar sessao.' });
  }
};
