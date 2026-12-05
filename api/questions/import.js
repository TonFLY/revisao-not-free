'use strict';
const { cleanExam, setCorsHeaders } = require('../../lib/db');
const { resolveRequestUser } = require('../../lib/auth');
const { normalizeCapturedQuestion } = require('../../lib/question-format');
const { importQuestions } = require('../../lib/repositories/questions');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const canEdit = user.roles.includes('admin') || user.roles.includes('editor');
  if (!canEdit) return res.status(403).json({ error: 'Apenas administradores ou editores podem importar questoes.' });

  const defaultExam = cleanExam(req.query?.exam);
  const input = Array.isArray(req.body) ? req.body : req.body?.questions;
  if (!Array.isArray(input) || !input.length) {
    return res.status(400).json({ error: 'Envie { questions: [...] }.' });
  }
  if (input.length > 1000) {
    return res.status(400).json({ error: 'Maximo de 1000 questoes por importacao.' });
  }

  let normalized;
  try {
    normalized = input.map(q => normalizeCapturedQuestion(q));
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }

  try {
    const result = await importQuestions({ actorUserId: user.id, defaultExam, items: normalized });
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    console.error('[questions/import]', e);
    return res.status(500).json({ error: 'Falha ao importar questoes.' });
  }
};
