'use strict';
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { sql, openAttemptsPool } = require('./db');
const { normalizeImport, evaluate, publicCase, ID } = require('./case-studies-domain');
const schema = readFileSync(path.join(__dirname, '../sql/case-studies.sql'), 'utf8');
let ready;
function request(pool, uid, exam) {
  return pool.request().input('uid', sql.NVarChar(100), uid).input('exam', sql.NVarChar(40), exam);
}
async function readCase(pool, uid, exam, caseId) {
  const r = await request(pool, uid, exam).input('case', sql.NVarChar(80), caseId).query(`
    SELECT a.document
    FROM dbo.case_studies AS a
    WHERE a.user_id = @uid AND a.exam = @exam AND a.case_id = @case;`);
  if (!r.recordset.length) throw Object.assign(new Error('Estudo de caso não encontrado.'), { status: 404 });
  return JSON.parse(r.recordset[0].document);
}
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Allow', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Método inválido.' });
  const uid = req.query.uid, exam = req.query.exam;
  if (typeof uid !== 'string' || !/^[a-z0-9_-]{1,100}$/.test(uid) || typeof exam !== 'string' || !/^DP-\d{3}$/.test(exam)) return res.status(400).json({ error: 'Informe o perfil e a certificação.' });
  const caseId = req.query.case_id;
  if (caseId !== undefined && (typeof caseId !== 'string' || !ID.test(caseId))) return res.status(400).json({ error: 'ID do caso inválido.' });
  try {
    const docs = req.method === 'POST' && req.body?.op === 'import' ? normalizeImport(req.body) : null;
    if (req.method === 'POST' && !docs && req.body?.op !== 'answer') return res.status(400).json({ error: 'Operação inválida.' });
    const pool = await openAttemptsPool();
    if (!ready) ready = pool.request().batch(schema).catch(e => { ready = null; throw e; });
    await ready;
    if (docs) {
      const tx = new sql.Transaction(pool);
      await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        for (const doc of docs) {
          await new sql.Request(tx).input('uid', sql.NVarChar(100), uid).input('exam', sql.NVarChar(40), exam)
            .input('case', sql.NVarChar(80), doc.id).input('title', sql.NVarChar(300), doc.title)
            .input('document', sql.NVarChar(sql.MAX), JSON.stringify(doc)).input('count', sql.Int, doc.questions.length).query(`
            IF EXISTS (SELECT 1 FROM dbo.case_studies AS a WITH (UPDLOCK, HOLDLOCK)
                       WHERE a.user_id = @uid AND a.exam = @exam AND a.case_id = @case AND a.document <> @document)
                THROW 50001, 'O ID já pertence a um caso com conteúdo diferente. Use outro ID.', 1;
            IF NOT EXISTS (SELECT 1 FROM dbo.case_studies AS a WITH (UPDLOCK, HOLDLOCK)
                           WHERE a.user_id = @uid AND a.exam = @exam AND a.case_id = @case)
                INSERT INTO dbo.case_studies (user_id, exam, case_id, title, document, question_count)
                VALUES (@uid, @exam, @case, @title, @document, @count);`);
        }
        await tx.commit();
      } catch (e) { await tx.rollback().catch(() => {}); throw e; }
      return res.status(200).json({ ok: true, total: docs.length });
    }
    if (req.method === 'GET' && !caseId) {
      const r = await request(pool, uid, exam).query(`
        SELECT a.case_id AS id
              ,a.title
              ,a.question_count
              ,COUNT(DISTINCT b.question_id) AS answered
        FROM dbo.case_studies AS a
        LEFT JOIN dbo.case_study_attempts AS b ON b.user_id = a.user_id AND b.exam = a.exam AND b.case_id = a.case_id
        WHERE a.user_id = @uid AND a.exam = @exam
        GROUP BY a.case_id, a.title, a.question_count, a.created_at
        ORDER BY a.created_at DESC, a.case_id;`);
      return res.status(200).json({ cases: r.recordset });
    }
    if (!caseId) return res.status(400).json({ error: 'Informe o ID do caso.' });
    const doc = await readCase(pool, uid, exam, caseId);
    if (req.method === 'GET') {
      const r = await request(pool, uid, exam).input('case', sql.NVarChar(80), caseId).query(`
        SELECT a.question_id, a.selected_json, a.is_correct
        FROM (
            SELECT b.question_id, b.selected_json, b.is_correct
                  ,ROW_NUMBER() OVER (PARTITION BY b.question_id ORDER BY b.answered_at DESC, b.attempt_id DESC) AS position
            FROM dbo.case_study_attempts AS b
            WHERE b.user_id = @uid AND b.exam = @exam AND b.case_id = @case
        ) AS a
        WHERE a.position = 1;`);
      const answers = Object.create(null);
      r.recordset.forEach(a => { answers[a.question_id] = { selected: JSON.parse(a.selected_json), is_correct: !!a.is_correct }; });
      return res.status(200).json(publicCase(doc, answers));
    }
    const { question_id: questionId, selected, attempt_id: attemptId } = req.body || {};
    if (typeof attemptId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attemptId)) return res.status(400).json({ error: 'Identificador da tentativa inválido.' });
    const question = doc.questions.find(q => q.id === questionId);
    if (!question) return res.status(404).json({ error: 'Questão não encontrada neste caso.' });
    const correct = evaluate(question, selected);
    const r = await request(pool, uid, exam).input('case', sql.NVarChar(80), caseId)
      .input('attempt', sql.UniqueIdentifier, attemptId).input('question', sql.NVarChar(80), questionId)
      .input('selected', sql.NVarChar(sql.MAX), JSON.stringify([...selected].sort())).input('correct', sql.Bit, correct).query(`
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;
        IF EXISTS (SELECT 1 FROM dbo.case_study_attempts AS a WITH (UPDLOCK, HOLDLOCK)
                   WHERE a.user_id = @uid AND a.exam = @exam AND a.case_id = @case AND a.attempt_id = @attempt
                     AND (a.question_id <> @question OR a.selected_json <> @selected))
            THROW 50001, 'Esta tentativa já foi usada com outra resposta.', 1;
        IF NOT EXISTS (SELECT 1 FROM dbo.case_study_attempts AS a WITH (UPDLOCK, HOLDLOCK)
                       WHERE a.user_id = @uid AND a.exam = @exam AND a.case_id = @case AND a.attempt_id = @attempt)
            INSERT INTO dbo.case_study_attempts (user_id, exam, case_id, attempt_id, question_id, selected_json, is_correct)
            VALUES (@uid, @exam, @case, @attempt, @question, @selected, @correct);
        COMMIT;
        SELECT a.is_correct
        FROM dbo.case_study_attempts AS a
        WHERE a.user_id = @uid AND a.exam = @exam AND a.case_id = @case AND a.attempt_id = @attempt;`);
    return res.status(200).json({ selected, is_correct: !!r.recordset[0].is_correct, correct: question.correct, explanation: question.explanation });
  } catch (e) {
    console.error('[case-studies]', e.code || e.name, e.number);
    return res.status(e.status || (e.number === 50001 ? 409 : 500)).json({ error: e.status || e.number === 50001 ? e.message : 'Não foi possível acessar os estudos de caso. Tente novamente. Se for o primeiro acesso, confira a instalação de sql/case-studies.sql.' });
  }
};
