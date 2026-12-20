'use strict';
const { cleanExam, lookupCertificationId, hasCertificationAccess, withUserContext, setCorsHeaders } = require('./db');
const { resolveRequestUser } = require('./auth');
const { sha256 } = require('./dedup');
const { normalizeImport, normalizeSelection, evaluate, feedback, publicCase, ID } = require('./case-studies-domain');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,POST,OPTIONS');
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Metodo invalido.' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const exam = cleanExam(req.query?.exam);
  const caseKey = req.query?.case_id;
  if (caseKey !== undefined && (typeof caseKey !== 'string' || !ID.test(caseKey))) {
    return res.status(400).json({ error: 'ID do caso invalido.' });
  }

  try {
    const docs = req.method === 'POST' && req.body?.op === 'import' ? normalizeImport(req.body) : null;
    if (req.method === 'POST' && !docs && req.body?.op !== 'answer') {
      return res.status(400).json({ error: 'Operacao invalida.' });
    }

    return await withUserContext(user.id, async (client) => {
      const certId = await lookupCertificationId(exam, client);
      if (!(await hasCertificationAccess(client, user.id, certId, user.roles))) {
        return res.status(403).json({ error: 'Sem acesso a esta certificacao.' });
      }

      if (docs) {
        if (!user.roles.includes('admin') && !user.roles.includes('editor')) {
          return res.status(403).json({ error: 'Permissao insuficiente para importar estudos de caso.' });
        }
        for (const doc of docs) {
          const fp = sha256(JSON.stringify(doc));
          await client.query(
            `INSERT INTO case_studies(certification_id, fingerprint, legacy_case_key, title, document, status)
             VALUES ($1, $2, $3, $4, $5, 'published')
             ON CONFLICT (fingerprint) DO NOTHING`,
            [certId, fp, doc.id, doc.title, JSON.stringify(doc)]
          );
        }
        return res.status(200).json({ ok: true, total: docs.length });
      }

      if (req.method === 'GET' && !caseKey) {
        const r = await client.query(
          `SELECT COALESCE(cs.legacy_case_key, cs.id::text) AS id,
                  cs.title,
                  jsonb_array_length(COALESCE(cs.document->'questions', '[]'::jsonb)) AS question_count,
                  COUNT(DISTINCT a.question_ref)::int AS answered
           FROM case_studies cs
           LEFT JOIN case_study_attempts a ON a.case_study_id = cs.id AND a.user_id = $1
           WHERE cs.certification_id = $2 AND cs.status = 'published' AND cs.license_status = 'authorized'
           GROUP BY cs.id, cs.legacy_case_key, cs.title, cs.document, cs.created_at
           ORDER BY cs.created_at DESC, cs.id`,
          [user.id, certId]
        );
        return res.status(200).json({ cases: r.rows });
      }

      if (!caseKey) return res.status(400).json({ error: 'Informe o ID do caso.' });
      const csRes = await client.query(
        `SELECT id, document FROM case_studies
         WHERE certification_id = $1 AND status = 'published' AND license_status = 'authorized' AND (legacy_case_key = $2 OR id::text = $2)
         LIMIT 1`,
        [certId, caseKey]
      );
      if (!csRes.rowCount) return res.status(404).json({ error: 'Estudo de caso nao encontrado.' });
      const csId = Number(csRes.rows[0].id);
      const doc = csRes.rows[0].document;

      if (req.method === 'GET') {
        const r = await client.query(
          `SELECT question_ref, selected, is_correct FROM (
             SELECT question_ref, selected, is_correct,
                    ROW_NUMBER() OVER (PARTITION BY question_ref ORDER BY answered_at DESC, id DESC) AS rn
             FROM case_study_attempts
             WHERE user_id = $1 AND case_study_id = $2
           ) t WHERE rn = 1`,
          [user.id, csId]
        );
        const answers = Object.create(null);
        for (const a of r.rows) answers[a.question_ref] = { selected: a.selected, is_correct: Boolean(a.is_correct) };
        return res.status(200).json(publicCase(doc, answers));
      }

      const { question_id: questionRef, selected, attempt_id: attemptUuid } = req.body || {};
      if (typeof attemptUuid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attemptUuid)) {
        return res.status(400).json({ error: 'Identificador da tentativa invalido.' });
      }
      const question = (doc.questions || []).find(q => q.id === questionRef);
      if (!question) return res.status(404).json({ error: 'Questao nao encontrada neste caso.' });
      const correct = evaluate(question, selected);
      const sortedSel = normalizeSelection(question, selected);

      const existing = await client.query(
        `SELECT question_ref, selected, is_correct FROM case_study_attempts
         WHERE user_id = $1 AND case_study_id = $2 AND attempt_uuid = $3`,
        [user.id, csId, attemptUuid]
      );
      if (existing.rowCount) {
        const prev = existing.rows[0];
        if (prev.question_ref !== questionRef || JSON.stringify(normalizeSelection(question, prev.selected)) !== JSON.stringify(sortedSel)) {
          return res.status(409).json({ error: 'Esta tentativa ja foi usada com outra resposta.' });
        }
        return res.status(200).json(feedback(question, sortedSel, prev.is_correct));
      }

      await client.query(
        `INSERT INTO case_study_attempts(user_id, case_study_id, attempt_uuid, question_ref, selected, is_correct)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [user.id, csId, attemptUuid, questionRef, JSON.stringify(sortedSel), Boolean(correct)]
      );
      return res.status(200).json(feedback(question, sortedSel, correct));
    });
  } catch (e) {
    console.error('[case-studies]', e.code || e.name, e.message);
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'Nao foi possivel acessar os estudos de caso.' });
  }
};
