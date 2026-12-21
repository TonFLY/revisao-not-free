'use strict';
const { cleanExam, setCorsHeaders } = require('../lib/db');
const { resolveRequestUser } = require('../lib/auth');
const { evaluateAndRecordAttempt } = require('../lib/repositories/questions');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });

  const exam = cleanExam(req.query?.exam);
  const b = req.body || {};
  const questionId = parseInt(b.question_id, 10);
  if (!Number.isSafeInteger(questionId) || questionId <= 0) {
    return res.status(400).json({ error: 'question_id invalido' });
  }

  const rawAnswer = b.answer ?? (b.selected_answer ? { selected: String(b.selected_answer).toUpperCase() } : null);
  if (rawAnswer == null) return res.status(400).json({ error: 'Resposta ausente.' });

  const startedAt = process.hrtime.bigint();
  try {
    const result = await evaluateAndRecordAttempt({
      user,
      examCode: exam,
      questionId,
      rawAnswer,
      expectedVersionId:b.question_version_id??null,
      studyMode: b.study_mode || 'study',
      responseMs: b.response_ms,
      sessionId: b.session_id || null,
    });
    const totalMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
    res.setHeader('Server-Timing', `total;dur=${totalMs}`);
    return res.status(200).json(result);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[attempts]', e);
    return res.status(status).json({ error: status >= 500 ? 'Nao foi possivel registrar a tentativa.' : e.message });
  }
};
