const { sql, openPool } = require('../lib/db');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET','POST'].includes(req.method)) return res.status(405).json({error:'Método não permitido.'});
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
    if (req.method === 'GET') {
      const r = await pool.request().input('id',sql.Int,id).query(
        'SELECT TOP (150) id,question_id,option_key,author_name,body,created_at FROM dbo.question_option_comments WHERE question_id=@id ORDER BY created_at DESC,id DESC');
      return res.status(200).json(r.recordset);
    }
    // Limite simples por nome/questão, sem alegar autenticação de identidade.
    const recent = await pool.request().input('id',sql.Int,id).input('author',sql.NVarChar(60),author)
      .query('SELECT COUNT(*) AS n FROM dbo.question_option_comments WHERE question_id=@id AND author_name=@author AND created_at>DATEADD(MINUTE,-1,SYSUTCDATETIME())');
    if (recent.recordset[0].n >= 3) return res.status(429).json({error:'Aguarde um minuto antes de comentar novamente.'});
    await pool.request().input('id',sql.Int,id).input('option',sql.VarChar(12),option)
      .input('author',sql.NVarChar(60),author).input('body',sql.NVarChar(1500),body)
      .query('INSERT INTO dbo.question_option_comments(question_id,option_key,author_name,body) VALUES(@id,@option,@author,@body)');
    return res.status(201).json({ok:true});
  } catch(e) {
    console.error('[option-comments]',e);
    if (e.number === 208 || /Invalid object name/i.test(e.message || ''))
      return res.status(503).json({error:'Comentários ainda não disponíveis. É necessário executar a migração SQL 003.'});
    return res.status(500).json({error:'Não foi possível acessar os comentários agora.'});
  } finally { if(pool) await pool.close().catch(()=>{}); }
};
