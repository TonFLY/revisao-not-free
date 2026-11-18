'use strict';

const { readFileSync } = require('node:fs');
const path = require('node:path');
const { sql, openAttemptsPool } = require('./db');

const schema = readFileSync(path.join(__dirname, '../sql/study-notes.sql'), 'utf8');
let schemaReady;

async function notesPool() {
  const pool = await openAttemptsPool();
  if (!schemaReady) {
    schemaReady = pool.request().batch(schema).catch(error => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
  return pool;
}

async function readNote(pool, uid) {
  const result = await pool.request().input('uid', sql.NVarChar(100), uid).query(`
    SELECT CONVERT(NVARCHAR(MAX), note_text) AS text,
           CONVERT(VARCHAR(16), CONVERT(BINARY(8), note_version), 2) AS version
    FROM dbo.study_notes WHERE user_id = @uid;`);
  return result.recordset[0] || { text: '', version: null };
}

async function writeNote(pool, uid, text, version) {
  // O parâmetro Unicode evita conversão para a code page padrão antes da coluna UTF-8.
  const request = pool.request()
    .input('uid', sql.NVarChar(100), uid)
    .input('text', sql.NVarChar(sql.MAX), text);
  let result;
  if (version === null) {
    result = await request.query(`
      INSERT INTO dbo.study_notes (user_id, note_text)
      OUTPUT CONVERT(VARCHAR(16), CONVERT(BINARY(8), inserted.note_version), 2) AS version
      SELECT @uid, @text COLLATE Latin1_General_100_CI_AS_SC_UTF8 WHERE NOT EXISTS (
        SELECT 1 FROM dbo.study_notes WITH (UPDLOCK, HOLDLOCK) WHERE user_id = @uid
      );`);
  } else {
    result = await request.input('version', sql.Binary(8), Buffer.from(version, 'hex')).query(`
      UPDATE dbo.study_notes SET note_text = @text COLLATE Latin1_General_100_CI_AS_SC_UTF8
      OUTPUT CONVERT(VARCHAR(16), CONVERT(BINARY(8), inserted.note_version), 2) AS version
      WHERE user_id = @uid AND note_version = @version;`);
  }
  return result.recordset[0];
}

module.exports = async function studyNotes(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const uid = req.query.uid;
  if (uid !== 'wellington') return res.status(403).json({ error: 'Aba indisponível para este perfil.' });
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PUT');
    return res.status(405).end();
  }

  const { text, version } = req.body || {};
  if (req.method === 'PUT' && (typeof text !== 'string' ||
      !(version === null || (typeof version === 'string' && /^[0-9a-f]{16}$/i.test(version))))) {
    return res.status(400).json({ error: 'Envie o texto e a versão carregada.' });
  }

  try {
    const pool = await notesPool();
    if (req.method === 'GET') return res.status(200).json(await readNote(pool, uid));
    const saved = await writeNote(pool, uid, text, version);
    if (saved) return res.status(200).json(saved);

    // Uma repetição após perda da resposta pode encontrar o próprio texto já salvo.
    const current = await readNote(pool, uid);
    if (current.text === text) return res.status(200).json({ version: current.version });
    return res.status(409).json({ error: 'O texto salvo mudou em outra aba ou dispositivo.' });
  } catch (error) {
    console.error('study-notes', error.code || error.name, error.number);
    return res.status(500).json({ error: 'Não foi possível acessar a anotação. Tente novamente.' });
  }
};
