'use strict';
// Camada central de acesso ao PostgreSQL (pg.Pool) com suporte a Row-Level Security (RLS).
const { Pool } = require('pg');

let poolInstance = null;

function buildPgConfig() {
  if (process.env.DATABASE_URL) {
    const sslMode = String(process.env.PGSSLMODE || '').toLowerCase();
    return {
      connectionString: process.env.DATABASE_URL,
      max: parseInt(process.env.PGPOOL_MAX || '10', 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: sslMode === 'disable' ? false : (sslMode === 'require' || sslMode === 'verify-full' ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' } : undefined),
    };
  }
  const host = process.env.PGHOST || process.env.DB_HOST || '127.0.0.1';
  const sslMode = String(process.env.PGSSLMODE || '').toLowerCase();
  return {
    host,
    port: parseInt(process.env.PGPORT || process.env.DB_PORT || '5432', 10),
    database: process.env.PGDATABASE || process.env.DB_NAME || 'revisao',
    user: process.env.PGUSER || process.env.DB_USER || 'revisao_app',
    password: process.env.PGPASSWORD || process.env.DB_PASSWORD,
    max: parseInt(process.env.PGPOOL_MAX || '10', 10),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: sslMode === 'require' || sslMode === 'verify-full'
      ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' }
      : false,
  };
}

function getPool() {
  if (!poolInstance) {
    poolInstance = new Pool(buildPgConfig());
    poolInstance.on('error', (err) => {
      console.error('[pg-pool]', err.message);
    });
  }
  return poolInstance;
}

async function closePool() {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    await p.end();
  }
}

async function query(text, params) {
  return getPool().query(text, params);
}

async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function withUserContext(userId, fn) {
  const uid = Number(userId);
  if (!Number.isSafeInteger(uid) || uid <= 0) {
    throw new Error('userId invalido para contexto RLS.');
  }
  return withTransaction(async (client) => {
    await client.query(`SELECT set_config('app.user_id', $1, true)`, [String(uid)]);
    return fn(client);
  });
}

function cleanUid(value) {
  return String(value || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 100) || 'default';
}

const EXAM_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;
const MICROSOFT_EXAM_RE = /^(?:DP|AZ|AI|PL|SC|MS|MB|MD|GH)-\d{3}$/;

function normalizeExamCode(value) {
  const v = String(value || '').trim().toUpperCase();
  return EXAM_CODE_RE.test(v) ? v : null;
}

function cleanExam(value) {
  return normalizeExamCode(value) || 'DP-300';
}

function isMicrosoftExam(value) {
  const v = normalizeExamCode(value);
  return Boolean(v && MICROSOFT_EXAM_RE.test(v));
}

const certCache = new Map();
async function resolveCertificationId(code, client = null) {
  const exam = cleanExam(code);
  if (certCache.has(exam)) return certCache.get(exam);
  const runner = client || getPool();
  let r = await runner.query(`SELECT id FROM certifications WHERE code = $1`, [exam]);
  let insertedNew = false;
  if (!r.rowCount) {
    await runner.query(`INSERT INTO certifications(code, name) VALUES ($1, $1) ON CONFLICT (code) DO NOTHING`, [exam]);
    r = await runner.query(`SELECT id FROM certifications WHERE code = $1`, [exam]);
    insertedNew = true;
  }
  const id = Number(r.rows[0].id);
  if (!client || !insertedNew) certCache.set(exam, id);
  return id;
}

function clearCertCache() { certCache.clear(); }

async function getUserByHandle(handle, client = null) {
  const clean = cleanUid(handle);
  const runner = client || getPool();
  const r = await runner.query(
    `SELECT u.id, u.public_id, u.handle, u.display_name, u.status,
            COALESCE(array_agg(r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     WHERE lower(u.handle) = lower($1) AND u.status = 'active'
     GROUP BY u.id`,
    [clean]
  );
  if (!r.rows.length) return null;
  const row = r.rows[0];
  return { ...row, id: Number(row.id) };
}

// Read-only lookup; unknown or inactive certifications never get auto-created by a student.
async function lookupCertificationId(code, client) {
  const exam = normalizeExamCode(code);
  if (!exam) return null;
  const r = await client.query("SELECT id FROM certifications WHERE code = $1 AND status = 'active'", [exam]);
  return r.rows.length ? Number(r.rows[0].id) : null;
}

async function hasCertificationAccess(client, userId, certId) {
  if (!Number.isSafeInteger(Number(certId)) || Number(certId) <= 0) return false;
  const r = await client.query(
    'SELECT (app_user_id() = $1 AND app_has_certification_access($2::smallint)) AS allowed',
    [userId, certId]
  );
  return r.rows[0]?.allowed === true;
}

// DB role protection: RLS is not a security boundary for an owner/superuser/BYPASSRLS.
async function assertCommercialDatabase() {
  const r = await getPool().query(`
    SELECT current_user AS role, rolsuper OR rolbypassrls AS bypass,
           EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname IN ('public','courses') AND c.relrowsecurity
               AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owner,
           EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema='public' AND table_name='user_certifications' AND column_name='revoked_at') AS migrated
    FROM pg_roles WHERE rolname=current_user`);
  const role = r.rows[0];
  if (!role || role.role !== 'revisao_app' || role.bypass || role.owner || !role.migrated)
    throw new Error('Banco comercial deve usar revisao_app sem BYPASSRLS/ownership e migration 008 aplicada.');
}

function setCorsHeaders(req, res, methods = 'GET,POST,PUT,DELETE,OPTIONS') {
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers?.origin;
  if (allowed.length) {
    if (origin && allowed.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

module.exports = {
  getPool,
  closePool,
  query,
  withTransaction,
  withUserContext,
  cleanUid,
  EXAM_CODE_RE,
  normalizeExamCode,
  cleanExam,
  isMicrosoftExam,
  resolveCertificationId,
  lookupCertificationId,
  assertCommercialDatabase,
  clearCertCache,
  getUserByHandle,
  hasCertificationAccess,
  setCorsHeaders,
};

