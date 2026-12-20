'use strict';
const { withUserContext, setCorsHeaders } = require('../lib/db');
const { resolveRequestUser } = require('../lib/auth');
module.exports = async function handler(req, res) {
  setCorsHeaders(req, res, 'GET,POST,OPTIONS');
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Metodo nao permitido.' });
  }

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria para acessar Cursos.' });

  try {
    return await withUserContext(user.id, async (client) => {
      if (req.method === 'GET') {
        const lr = await client.query(`SELECT lesson_id AS id, completed, favorite, notes FROM courses.lesson_progress WHERE user_id = $1`, [user.id]);
        const mr = await client.query(`SELECT module_id AS id, completed, favorite, notes FROM courses.module_progress WHERE user_id = $1`, [user.id]);
        return res.status(200).json({ items: [...lr.rows, ...mr.rows] });
      }

      const b = req.body;
      if (!b || !Array.isArray(b.items) || !b.items.length || b.items.length > 25) {
        return res.status(400).json({ error: 'Envie de 1 a 25 registros.' });
      }
      const seen = new Set();
      for (const x of b.items) {
        if (!x || typeof x.id !== 'string' || seen.has(x.id) || typeof x.done !== 'boolean' || typeof x.fav !== 'boolean' ||
            typeof x.notes !== 'string' || x.notes.length > 4000) {
          return res.status(400).json({ error: 'Progresso invalido; notas limitadas a 4000 caracteres.' });
        }
        seen.add(x.id);
      }

      // Resolve every resource through the actual course, not the caller's exam or local catalogue.
      const access = await client.query(`SELECT m.module_id AS id, 'module' AS kind FROM courses.modules m
          WHERE m.module_id=ANY($1::text[]) AND app_has_course_access(m.course_id)
          UNION ALL
          SELECT l.lesson_id, 'lesson' FROM courses.lessons l JOIN courses.modules m ON m.module_id=l.module_id
          WHERE l.lesson_id=ANY($1::text[]) AND app_has_course_access(m.course_id)`,[b.items.map(x=>x.id)]);
      const allowed = new Map(access.rows.map(r=>[r.id,r.kind]));
      if (access.rows.length !== b.items.length || b.items.some(x=>!allowed.has(x.id)))
        return res.status(403).json({error:'Curso ou material sem acesso.'});
      for (const x of b.items) {
        if (allowed.get(x.id)==='lesson') {
          await client.query(
            `INSERT INTO courses.lesson_progress(user_id, lesson_id, completed, favorite, notes, completed_at)
             VALUES ($1,$2,$3,$4,$5, CASE WHEN $3 THEN now() ELSE NULL END)
             ON CONFLICT (user_id, lesson_id)
             DO UPDATE SET completed=$3, favorite=$4, notes=$5,
               completed_at = CASE WHEN $3 THEN COALESCE(courses.lesson_progress.completed_at, now()) ELSE NULL END,
               updated_at = now()`,
            [user.id, x.id, x.done, x.fav, x.notes]
          );
        } else {
          await client.query(
            `INSERT INTO courses.module_progress(user_id, module_id, completed, favorite, notes)
             VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (user_id, module_id)
             DO UPDATE SET completed=$3, favorite=$4, notes=$5, updated_at = now()`,
            [user.id, x.id, x.done, x.fav, x.notes]
          );
        }
      }
      return res.status(200).json({ saved: b.items.length });
    });
  } catch (e) {
    console.error('[courses]', e.code || e.name, e.message);
    return res.status(503).json({ error: 'Nao foi possivel sincronizar o progresso dos cursos.' });
  }
};
