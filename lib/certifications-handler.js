'use strict';
// Listagem e cadastro dinamico de certificacoes (qualquer codigo padronizado, ex.: DP-300, PMI-ACP, AWS-SAA).
const { getPool, withUserContext, normalizeExamCode, clearCertCache, setCorsHeaders } = require('./db');
const { resolveRequestUser } = require('./auth');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,POST,OPTIONS');
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.method === 'GET') {
    try {
      const user = await resolveRequestUser(req);
      const sql = `SELECT c.code,c.name,c.status,
         COUNT(DISTINCT q.id)::int AS question_count
         FROM certifications c
         LEFT JOIN question_certifications qc ON qc.certification_id=c.id
         LEFT JOIN questions q ON q.id=qc.question_id AND q.status='published' AND q.license_status='authorized'
         WHERE c.status='active' GROUP BY c.id,c.code,c.name,c.status ORDER BY c.code`;
      const r = user ? await withUserContext(user.id,client=>client.query(sql))
        : await getPool().query("SELECT code,name,status,NULL::int AS question_count FROM certifications WHERE status='active' ORDER BY code");
      return res.status(200).json({ certifications: r.rows });
    } catch (e) {
      console.error('[certifications:get]', e);
      return res.status(500).json({ error: 'Falha ao listar certificacoes.' });
    }
  }

  if (req.method === 'POST') {
    const user = await resolveRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
    const canEdit = user.roles.includes('admin') || user.roles.includes('editor');
    if (!canEdit) return res.status(403).json({ error: 'Permissao insuficiente para cadastrar certificacoes.' });

    const code = normalizeExamCode(req.body?.code || req.body?.exam);
    if (!code) {
      return res.status(400).json({ error: 'Codigo de certificacao invalido. Use de 2 a 32 caracteres (A-Z, 0-9, - ou _), ex.: PMI-ACP, DP-300, AWS-SAA.' });
    }
    const name = String(req.body?.name || code).trim().slice(0, 160) || code;

    try {
      const r = await getPool().query(
        `INSERT INTO certifications(code, name)
         VALUES ($1, $2)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, code, name, status`,
        [code, name]
      );
      clearCertCache();
      return res.status(201).json({ ok: true, certification: r.rows[0] });
    } catch (e) {
      console.error('[certifications:post]', e);
      return res.status(500).json({ error: 'Falha ao salvar certificacao.' });
    }
  }

  return res.status(405).json({ error: 'Metodo nao permitido.' });
};
