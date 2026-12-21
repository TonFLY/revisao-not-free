'use strict';
const crypto = require('crypto');
const { cleanExam, lookupCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('../db');
const { resolveRequestUser } = require('../auth');

const DOMAIN_WEIGHTS = [
  ['platform', 0.18],
  ['security', 0.22],
  ['performance', 0.22],
  ['automation', 0.16],
  ['hadr', 0.22],
];

function quotas(total) {
  const out = {};
  let used = 0;
  DOMAIN_WEIGHTS.forEach(([d, w], i) => {
    const n = i === DOMAIN_WEIGHTS.length - 1 ? total - used : Math.round(total * w);
    out[d] = Math.max(0, n);
    used += out[d];
  });
  while (used > total) {
    const key = DOMAIN_WEIGHTS.slice().reverse().find(([d]) => out[d] > 0)?.[0];
    if (!key) break;
    out[key]--; used--;
  }
  while (used < total) { out.hadr++; used++; }
  return out;
}

function equalQuotas(domains, total) {
  const out = {};
  if (!domains.length) return out;
  const base = Math.floor(total / domains.length);
  let rem = total - base * domains.length;
  for (const d of domains) {
    out[d] = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem--;
  }
  return out;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function groupCases(rows) {
  const groups = [];
  const byCase = new Map();
  rows.forEach(r => {
    if (r.case_study_id) {
      if (!byCase.has(r.case_study_id)) {
        const g = [];
        byCase.set(r.case_study_id, g);
        groups.push(g);
      }
      byCase.get(r.case_study_id).push(r);
    } else {
      groups.push([r]);
    }
  });
  return shuffle(groups).flat();
}

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });

  const b = req.body || {};
  const exam = cleanExam(b.exam || req.query?.exam);
  const requestedCount = Math.min(60, Math.max(5, parseInt(b.question_count || 50, 10)));
  const duration = Math.min(180, Math.max(10, parseInt(b.duration_minutes || 100, 10)));
  if(!Number.isInteger(requestedCount)||!Number.isInteger(duration))return res.status(400).json({error:'Quantidade/duração inválida.'});
  const qQuotas = quotas(requestedCount);

  try {
    return await withUserContext(user.id, async (client) => {
      const certId = await lookupCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId, user.roles))) {
        return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });
      }

      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,30101))",[String(user.id)+':'+String(certId)]);
      const active=await client.query("SELECT id FROM exam_sessions WHERE user_id=$1 AND certification_id=$2 AND status='in_progress' ORDER BY started_at DESC LIMIT 1",[user.id,certId]);
      if(active.rowCount)return res.status(409).json({error:'Já existe simulado em andamento. Retome ou finalize.',session_id:active.rows[0].id});
      const picked = [];
      let domainPlan = [];
      if (exam === 'DP-300') {
        domainPlan = DOMAIN_WEIGHTS.map(([domain]) => [domain, qQuotas[domain]]);
      } else {
        const domRes = await client.query(
          `SELECT DISTINCT d.code
           FROM question_certifications qc
           JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
           JOIN question_versions qv ON qv.id = q.current_version_id
           JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
           WHERE qc.certification_id = $1
           ORDER BY d.code`,
          [certId]
        );
        const codes = domRes.rows.map(r => r.code).filter(Boolean);
        const eq = equalQuotas(codes, requestedCount);
        domainPlan = codes.map(code => [code, eq[code]]);
      }

      for (const [domain, n] of domainPlan) {
        if (!n) continue;
        const r = await client.query(
          `WITH perf AS (
             SELECT question_id, MAX(answered_at) AS last_attempt
             FROM question_attempts
             WHERE user_id = $1 AND certification_id = $2
             GROUP BY question_id
           )
           SELECT q.id, qv.id AS version_id, qv.case_study_id, d.code AS domain_code, q.origin
           FROM question_certifications qc
           JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
           JOIN question_versions qv ON qv.id = q.current_version_id
           LEFT JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
           LEFT JOIN perf p ON p.question_id = q.id
           WHERE qc.certification_id = $2 AND d.code = $3
             ${exam === 'DP-300' ? "AND q.origin = 'real'" : ''}
           ORDER BY CASE WHEN q.origin = 'real' THEN 0 ELSE 1 END,
                    CASE WHEN p.last_attempt IS NULL THEN 0 ELSE 1 END,
                    p.last_attempt ASC NULLS FIRST,
                    qv.realism_level DESC,
                    random()
           LIMIT $4`,
          [user.id, certId, domain, n]
        );
        picked.push(...r.rows);
      }

      const unique = new Map(picked.map(x => [Number(x.id), x]));
      let selected = [...unique.values()];

      if (selected.length < requestedCount) {
        const missing = requestedCount - selected.length;
        const excludeIds = selected.map(x => Number(x.id));
        const r = await client.query(
          `WITH perf AS (
             SELECT question_id, MAX(answered_at) AS last_attempt
             FROM question_attempts WHERE user_id = $1 AND certification_id = $2 GROUP BY question_id
           )
           SELECT q.id, qv.id AS version_id, qv.case_study_id, d.code AS domain_code, q.origin
           FROM question_certifications qc
           JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
           JOIN question_versions qv ON qv.id = q.current_version_id
           LEFT JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
           LEFT JOIN perf p ON p.question_id = q.id
           WHERE qc.certification_id = $2 AND NOT (q.id = ANY($3::bigint[]))
           ORDER BY CASE WHEN q.origin = 'real' THEN 0 ELSE 1 END,
                    CASE WHEN p.last_attempt IS NULL THEN 0 ELSE 1 END,
                    p.last_attempt ASC NULLS FIRST,
                    random()
           LIMIT $4`,
          [user.id, certId, excludeIds, missing]
        );
        selected.push(...r.rows);
      }

      if (!selected.length) {
        return res.status(400).json({ error: 'Nenhuma questao publicada disponivel para este exame.' });
      }

      const ordered = groupCases(selected);
      const sessionId = crypto.randomUUID();

      await client.query(
        `INSERT INTO exam_sessions(id, user_id, certification_id, mode, status, question_count, duration_minutes, started_at)
         VALUES ($1, $2, $3, $4, 'in_progress', $5, $6, now())`,
        [sessionId, user.id, certId, 'real', ordered.length, duration]
      );

      for (let i = 0; i < ordered.length; i++) {
        const item = ordered[i];
        await client.query(
          `INSERT INTO exam_session_questions(session_id, position, question_id, question_version_id)
           VALUES ($1, $2, $3, $4)`,
          [sessionId, i + 1, item.id, item.version_id]
        );
      }

      return res.status(200).json({
        ok: true,
        session_id: sessionId,
        exam,
        question_count: ordered.length,
        duration_minutes: duration,
      });
    });
  } catch (e) {
    console.error('[exam/start]', e);
    return res.status(500).json({ error: 'Falha ao iniciar simulado.' });
  }
};
