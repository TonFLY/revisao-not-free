'use strict';
const { withUserContext, setCorsHeaders, hasCertificationAccess } = require('../db');
const { publicInteraction,validateAnswer }=require('../public-interaction');
const { resolveRequestUser } = require('../auth');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });
  const b = req.body || {};
  const sessionId = String(b.session_id || '').trim();
  const position = parseInt(b.position, 10);
  if (!sessionId || !Number.isSafeInteger(position) || position < 1) {
    return res.status(400).json({ error: 'session_id e position sao obrigatorios.' });
  }

  try {
    return await withUserContext(user.id, async (client) => {
      const sr = await client.query(`SELECT status, certification_id, (duration_minutes IS NOT NULL AND started_at+duration_minutes*interval '1 minute'<=clock_timestamp()) AS expired FROM exam_sessions WHERE id = $1 AND user_id = $2 FOR UPDATE`, [sessionId, user.id]);
      if (!sr.rowCount) return res.status(404).json({ error: 'Sessao nao encontrada.' });
      if (!(await hasCertificationAccess(client, user.id, sr.rows[0].certification_id))) return res.status(403).json({error:'Sem acesso a esta certificacao.'});
      if (sr.rows[0].status !== 'in_progress') return res.status(409).json({ error: 'Sessao ja finalizada.' });

      if(sr.rows[0].expired)return res.status(409).json({error:'Tempo encerrado. Finalize o simulado.'});
      const qr=await client.query(`SELECT qv.id,qv.question_type,qv.interaction FROM exam_session_questions sq
        JOIN question_versions qv ON qv.id=sq.question_version_id JOIN questions q ON q.current_version_id=qv.id
        WHERE sq.session_id=$1 AND sq.position=$2 AND q.status='published' AND q.license_status='authorized'`,[sessionId,position]);
      if(!qr.rowCount)return res.status(404).json({error:'Questão indisponível.'});
      const q=qr.rows[0],opts=(await client.query('SELECT option_key,body FROM question_options WHERE version_id=$1',[q.id])).rows;
      const answer=b.answer===null?null:validateAnswer(q.question_type,b.answer,publicInteraction(q.interaction,opts));
      const updated = await client.query(
        `UPDATE exam_session_questions
         SET answer = $3, answered_at = now(), response_ms = $4
         WHERE session_id = $1 AND position = $2`,
        [sessionId, position, answer!==null?JSON.stringify(answer):null,
         Number.isFinite(Number(b.response_ms)) ? Math.max(0, Math.floor(Number(b.response_ms))) : null]
      );
      if (!updated.rowCount) return res.status(404).json({error:'Questao nao encontrada.'});
      return res.status(200).json({ ok: true, position });
    });
  } catch (e) {
    if(!e.status||e.status>=500)console.error('[exam/answer]',e.code||e.name);
    return res.status(e.status||500).json({error:e.status?e.message:'Falha ao salvar resposta.'});
  }
};
