'use strict';
const { cleanExam, normalizeExamCode, setCorsHeaders } = require('../lib/db');
const { resolveRequestUser } = require('../lib/auth');
const { normalizeCapturedQuestion } = require('../lib/question-format');
const { listQuestionsForUser, importQuestions } = require('../lib/repositories/questions');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  if (req.query?.exam !== undefined && String(req.query.exam).trim() !== '' && !normalizeExamCode(req.query.exam)) {
    return res.status(400).json({ error: 'Codigo de certificacao invalido. Use de 2 a 32 caracteres (A-Z, 0-9, - ou _).' });
  }
  const exam = cleanExam(req.query?.exam);

  try {
    if (req.method === 'GET') {
      const origin = String(req.query?.origin || 'legacy').toLowerCase();
      const legacyPersonalMode = String(process.env.ALLOW_LEGACY_UID || '').toLowerCase() === 'true';
      const rows = await listQuestionsForUser({
        user,
        examCode: exam,
        origin,
        includeAnswers: req.query?.include_answers === 'true' || legacyPersonalMode,
        limit: req.query?.limit,
        offset: req.query?.offset,
      });
      return res.status(200).json(rows);
    }

    if (req.method === 'POST') {
      const canEdit = user.roles.includes('admin') || user.roles.includes('editor');
      if (!canEdit) return res.status(403).json({ error: 'Permissao insuficiente para criar questoes.' });
      let b;
      try { b = normalizeCapturedQuestion(req.body || {}); }
      catch (e) { return res.status(400).json({ error: e.message }); }
      if (b.exam !== undefined && String(b.exam).trim() !== '' && !normalizeExamCode(b.exam)) {
        return res.status(400).json({ error: 'Codigo de certificacao invalido na questao.' });
      }
      const result = await importQuestions({ actorUserId: user.id, defaultExam: cleanExam(b.exam || exam), items: [b] });
      return res.status(201).json({ ok: true, id: result.question_ids[0] || null, ...result });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[questions]', e);
    return res.status(status).json({ error: status >= 500 ? 'Erro interno ao processar questoes.' : e.message });
  }
};
