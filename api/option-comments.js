const crypto = require('crypto');
const { sql, openPool } = require('../lib/db');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET','POST','DELETE'].includes(req.method)) return res.status(405).json({error:'Método não permitido.'});
  const id = Number(req.method === 'GET' ? req.query.question_id : req.body?.question_id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({error:'Questão inválida.'});
  const option = String(req.body?.option_key || '').trim().toUpperCase();
  const author = String(req.body?.author_name || '').trim().slice(0,60);
  const body = String(req.body?.body || '').trim();
  if (req.method === 'POST' && (!/^[A-F]$/.test(option) || author.length < 2 || body.length < 3 || body.length > 1500))
    return res.status(400).json({error:'Informe alternativa, nome e comentário de 3 a 1500 caracteres.'});
  let pool;
  try {
    pool = await openPool();
    const exists = await pool.request().input('id',sql.Int,id)
      .query('SELECT id FROM dbo.dp300_questions WHERE id=@id');
    if (!exists.recordset.length) return res.status(404).json({error:'Questão não encontrada.'});
    if (req.method === 'DELETE') {
      const commentId = Number(req.body?.comment_id);
      const token = String(req.body?.delete_token || '');
      if (!Number.isSafeInteger(commentId) || commentId < 1 || !/^[a-f0-9]{64}$/.test(token))
        return res.status(400).json({error:'Identificação de exclusão inválida.'});
      const hash = crypto.createHash('sha256').update(token).digest('hex');
      const deleted = await pool.request().input('qid',sql.Int,id).input('commentId',sql.BigInt,commentId)
        .input('hash',sql.Char(64),hash)
        .query('DELETE FROM dbo.question_option_comments WHERE id=@commentId AND question_id=@qid AND delete_token_hash=@hash');
      if (!deleted.rowsAffected[0]) return res.status(403).json({error:'Você não tem autorização para excluir este comentário.'});
      return res.status(200).json({ok:true});
    }
    if (req.method === 'GET') {
      const r = await pool.request().input('id',sql.Int,id).query(
        'SELECT TOP (150) id,question_id,option_key,author_name,body,created_at FROM dbo.question_option_comments WHERE question_id=@id ORDER BY created_at DESC,id DESC');
      return res.status(200).json(r.recordset);
    }
    // Limite simples por nome/questão, sem alegar autenticação de identidade.
    const recent = await pool.request().input('id',sql.Int,id).input('author',sql.NVarChar(60),author)
      .query('SELECT COUNT(*) AS n FROM dbo.question_option_comments WHERE question_id=@id AND author_name=@author AND created_at>DATEADD(MINUTE,-1,SYSUTCDATETIME())');
    if (recent.recordset[0].n >= 3) return res.status(429).json({error:'Aguarde um minuto antes de comentar novamente.'});
    const deleteToken = crypto.randomBytes(32).toString('hex');
    const deleteHash = crypto.createHash('sha256').update(deleteToken).digest('hex');
    const inserted = await pool.request().input('id',sql.Int,id).input('option',sql.VarChar(12),option)
      .input('author',sql.NVarChar(60),author).input('body',sql.NVarChar(1500),body)
      .input('hash',sql.Char(64),deleteHash)
      .query('INSERT INTO dbo.question_option_comments(question_id,option_key,author_name,body,delete_token_hash) OUTPUT INSERTED.id VALUES(@id,@option,@author,@body,@hash)');
    return res.status(201).json({ok:true,comment_id:inserted.recordset[0].id,delete_token:deleteToken});
  } catch(e) {
    console.error('[option-comments]',e);
    if (e.number === 208 || /Invalid object name/i.test(e.message || ''))
      return res.status(503).json({error:'Comentários ainda não disponíveis. É necessário executar a migração SQL 003.'});
    return res.status(500).json({error:'Não foi possível acessar os comentários agora.'});
  } finally { if(pool) await pool.close().catch(()=>{}); }
};
