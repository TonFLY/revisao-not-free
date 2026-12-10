'use strict';
const { cleanExam, setCorsHeaders, withUserContext, withTransaction } = require('../../lib/db');
const { resolveRequestUser } = require('../../lib/auth');
const { getQuestionForUser, createQuestionVersion } = require('../../lib/repositories/questions');

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,PUT,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });

  const id = parseInt(req.query?.id, 10);
  const exam = cleanExam(req.query?.exam);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'ID invalido' });

  try {
    if (req.method === 'GET') {
      const q = await getQuestionForUser({
        user,
        examCode: exam,
        questionId: id,
        includeAnswers: req.query?.include_answers === 'true',
      });
      if (!q) return res.status(404).json({ error: 'Questao nao encontrada' });
      return res.status(200).json(q);
    }

    if (req.method === 'PUT') {
      const b = req.body || {};
      const contentFields = ['question','option_a','option_b','option_c','option_d','option_e','option_f','options','correct','correct_json','explanation','why_correct','why_a_wrong','why_b_wrong','why_c_wrong','why_d_wrong','why_e_wrong','why_f_wrong','topic','domain_code','difficulty','interaction','interaction_json'];
      const editsContent = contentFields.some(k => b[k] !== undefined);

      // Atualizacao de estado individual do usuario (status, favorito, alternativas descartadas)
      if (!editsContent && (b.status !== undefined || b.favorite !== undefined || b.discarded_options !== undefined)) {
        const updated = await withUserContext(user.id, async (client) => {
          const r = await client.query(
            `INSERT INTO user_questions(user_id, question_id, status, favorite, discarded_options, last_reviewed_at)
             VALUES ($1, $2, COALESCE($3, 'pendente'), COALESCE($4, false), COALESCE($5, '{}'), now())
             ON CONFLICT (user_id, question_id)
             DO UPDATE SET
               status = COALESCE($3, user_questions.status),
               favorite = COALESCE($4, user_questions.favorite),
               discarded_options = COALESCE($5, user_questions.discarded_options),
               last_reviewed_at = now()
             RETURNING user_id, question_id, status, favorite, discarded_options, last_reviewed_at`,
            [
              user.id,
              id,
              b.status !== undefined ? String(b.status).slice(0, 40) : null,
              b.favorite !== undefined ? Boolean(b.favorite) : null,
              Array.isArray(b.discarded_options) ? b.discarded_options.map(String) : null,
            ]
          );
          return r.rows[0];
        });
        return res.status(200).json({ ok: true, progress: updated });
      }

      const canEdit = user.roles.includes('admin') || user.roles.includes('editor');
      if (!canEdit) return res.status(403).json({ error: 'Permissao insuficiente para editar conteudo da questao.' });

      const ver = await createQuestionVersion({ actorUserId: user.id, questionId: id, examCode: cleanExam(b.exam || exam), patch: b });
      if (!ver) return res.status(404).json({ error: 'Questao nao encontrada' });
      return res.status(200).json({ ok: true, ...ver });
    }

    if (req.method === 'DELETE') {
      if (!user.roles.includes('admin')) return res.status(403).json({ error: 'Apenas administradores podem aposentar questoes.' });
      // Soft-retire: nunca apaga historico nem tentativas!
      const ok = await withTransaction(async (client) => {
        const r = await client.query(`UPDATE questions SET status = 'retired' WHERE id = $1 RETURNING id`, [id]);
        if (!r.rowCount) return false;
        await client.query(
          `INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id) VALUES ($1, 'questions.retire', 'questions', $2)`,
          [user.id, String(id)]
        );
        return true;
      });
      if (!ok) return res.status(404).json({ error: 'Questao nao encontrada' });
      return res.status(200).json({ ok: true, status: 'retired' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[questions/id]', e);
    return res.status(status).json({ error: status >= 500 ? 'Erro interno.' : e.message });
  }
};
