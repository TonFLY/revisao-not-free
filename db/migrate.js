'use strict';
// Runner idempotente de migrations PostgreSQL.
// Registra cada arquivo aplicado em public.schema_migrations com checksum SHA-256.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

async function runMigrations({ client, migrationsDir = path.join(__dirname, 'migrations') } = {}) {
  const ownClient = !client;
  if (ownClient) {
    client = new Client({
      host: process.env.PGHOST || '127.0.0.1',
      port: parseInt(process.env.PGPORT || '5432', 10),
      database: process.env.PGDATABASE || 'revisao',
      user: process.env.PGUSER || 'revisao_migrator',
      password: process.env.PGPASSWORD,
      ssl: process.env.PGSSLMODE === 'require' ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' } : false,
    });
    await client.connect();
  }
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        filename   text PRIMARY KEY,
        sha256     char(64) NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const existing = new Map(
      (await client.query('SELECT filename, sha256 FROM public.schema_migrations')).rows.map(r => [r.filename, r.sha256])
    );
    const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
    const applied = [];
    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      const sum = crypto.createHash('sha256').update(sql).digest('hex');
      if (existing.has(file)) {
        if (existing.get(file) !== sum) {
          throw new Error(`Checksum divergente para migration ja aplicada: ${file}`);
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO public.schema_migrations(filename, sha256) VALUES ($1, $2)', [file, sum]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Falha na migration ${file}: ${err.message}`);
      }
    }
    return { applied, total: files.length };
  } finally {
    if (ownClient) await client.end();
  }
}

if (require.main === module) {
  runMigrations()
    .then(r => console.log('MIGRATIONS_OK', JSON.stringify(r)))
    .catch(e => { console.error('MIGRATIONS_ERR:', e.message); process.exit(1); });
}

module.exports = { runMigrations };
