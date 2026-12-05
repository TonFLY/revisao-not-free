'use strict';
const { withUserContext, setCorsHeaders } = require('./db');
const { resolveRequestUser } = require('./auth');

function formatVersion(v) {
  if (v == null) return null;
  return String(v).padStart(16, '0');
}

module.exports = async function studyNotes(req, res) {
  setCorsHeaders(req, res, 'GET,PUT,OPTIONS');
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const user = await resolveRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Autenticacao obrigatoria.' });

  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PUT');
    return res.status(405).end();
  }

  const { text, version } = req.body || {};
  if (req.method === 'PUT' && (typeof text !== 'string' ||
      !(version === null || version === undefined || (typeof version === 'string' && /^[0-9a-f]{1,16}$/i.test(version)) || Number.isInteger(version)))) {
    return res.status(400).json({ error: 'Envie o texto e a versao carregada.' });
  }

  try {
    return await withUserContext(user.id, async (client) => {
      const read = async () => {
        const r = await client.query(`SELECT note_text AS text, version FROM study_notes WHERE user_id = $1`, [user.id]);
        if (!r.rows.length) return { text: '', version: null };
        return { text: r.rows[0].text, version: formatVersion(r.rows[0].version) };
      };

      if (req.method === 'GET') return res.status(200).json(await read());

      let saved = null;
      if (version === null || version === undefined) {
        const r = await client.query(
          `INSERT INTO study_notes(user_id, note_text, version, updated_at)
           VALUES ($1, $2, 1, now())
           ON CONFLICT (user_id) DO NOTHING
           RETURNING version`,
          [user.id, text]
        );
        if (r.rowCount) saved = { version: formatVersion(r.rows[0].version) };
      } else {
        const expectedVer = parseInt(String(version), 10);
        const r = await client.query(
          `UPDATE study_notes SET note_text = $2, version = version + 1, updated_at = now()
           WHERE user_id = $1 AND version = $3
           RETURNING version`,
          [user.id, text, expectedVer]
        );
        if (r.rowCount) saved = { version: formatVersion(r.rows[0].version) };
      }

      if (saved) return res.status(200).json(saved);
      const current = await read();
      if (current.text === text) return res.status(200).json({ version: current.version });
      return res.status(409).json({ error: 'O texto salvo mudou em outra aba ou dispositivo.' });
    });
  } catch (error) {
    console.error('[study-notes]', error.code || error.name, error.message);
    return res.status(500).json({ error: 'Nao foi possivel acessar a anotacao.' });
  }
};
