'use strict';
// Camada central de acesso ao PostgreSQL (pg.Pool) com suporte a Row-Level Security (RLS).
const { Pool } = require('pg');

let poolInstance = null;
let authPoolInstance = null;
let billingPoolInstance = null;
let adminPoolInstance = null;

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

function getAuthPool() {
  if (!authPoolInstance) {
    const config = buildPgConfig();
    const password = process.env.AUTH_PGPASSWORD;
    if (!password) throw new Error('Configure AUTH_PGPASSWORD para revisao_auth.');
    if (config.connectionString) {
      const url = new URL(config.connectionString);
      url.username = 'revisao_auth';
      url.password = password;
      config.connectionString = url.toString();
    } else {
      config.user = 'revisao_auth';
      config.password = password;
    }
    authPoolInstance = new Pool({ ...config, max: Math.min(config.max, 5) });
    authPoolInstance.on('error', err => console.error('[auth-pool]', err.code || err.name));
  }
  return authPoolInstance;
}

function getBillingPool() {
  if (!billingPoolInstance) {
    const config=buildPgConfig(), password=process.env.BILLING_PGPASSWORD;
    if(!password)throw new Error('Configure BILLING_PGPASSWORD para revisao_billing.');
    if(config.connectionString){
      const url=new URL(config.connectionString);url.username='revisao_billing';url.password=password;config.connectionString=url.toString();
    }else{config.user='revisao_billing';config.password=password;}
    billingPoolInstance=new Pool({...config,max:Math.min(config.max,5)});
    billingPoolInstance.on('error',err=>console.error('[billing-pool]',err.code||err.name));
  }
  return billingPoolInstance;
}

function getAdminPool() {
  if(!adminPoolInstance){
    const config=buildPgConfig(),password=process.env.ADMIN_PGPASSWORD;
    if(!password)throw Error('Configure ADMIN_PGPASSWORD para revisao_admin.');
    if(config.connectionString){
      const url=new URL(config.connectionString);url.username='revisao_admin';url.password=password;config.connectionString=url.toString();
    }else{config.user='revisao_admin';config.password=password;}
    adminPoolInstance=new Pool({...config,max:Math.min(config.max,3),statement_timeout:15000});
    adminPoolInstance.on('error',err=>console.error('[admin-pool]',err.code||err.name));
  }
  return adminPoolInstance;
}

async function closePool() {
  if(adminPoolInstance){const p=adminPoolInstance;adminPoolInstance=null;await p.end();}
  if(billingPoolInstance){const p=billingPoolInstance;billingPoolInstance=null;await p.end();}
  if (authPoolInstance) {
    const p = authPoolInstance;
    authPoolInstance = null;
    await p.end();
  }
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
    SELECT current_user AS role, rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb AS bypass,
           EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname IN ('public','courses') AND c.relrowsecurity
               AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owner,
           EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema='public' AND table_name='user_certifications' AND column_name='revoked_at') AS migrated,
           to_regprocedure('public.auth_session_user(text)') IS NOT NULL AS auth_migrated,
           to_regclass('public.study_materials') IS NOT NULL AS study_migrated,
           to_regclass('public.billing_subscriptions') IS NOT NULL AS billing_migrated,
           to_regclass('public.admin_action_log') IS NOT NULL AS admin_migrated,
           NOT has_function_privilege(current_user,'public.admin_rpc(text,text,jsonb)','EXECUTE')
             AND NOT EXISTS(SELECT 1 FROM pg_roles a WHERE a.rolname='revisao_admin' AND pg_has_role(current_user,a.oid,'MEMBER')) AS admin_separated,
           NOT has_function_privilege(current_user,'public.billing_sync_grant(text)','EXECUTE')
             AND NOT has_function_privilege(current_user,'public.billing_reserve(bigint,text,integer,text)','EXECUTE')
             AND NOT EXISTS(SELECT 1 FROM pg_roles b WHERE b.rolname='revisao_billing' AND pg_has_role(current_user,b.oid,'MEMBER')) AS billing_separated,
           NOT has_function_privilege(current_user,'public.auth_login_google(text,text,text,text,text,text)','EXECUTE')
             AND NOT pg_has_role(current_user,'revisao_auth','MEMBER')
             AND NOT has_schema_privilege(current_user,'public','CREATE') AS auth_separated
    FROM pg_roles WHERE rolname=current_user`);
  const role = r.rows[0];
  if (!role || role.role !== 'revisao_app' || role.bypass || role.owner || !role.migrated || !role.auth_migrated || !role.study_migrated || !role.auth_separated || !role.billing_migrated || !role.billing_separated || !role.admin_migrated || !role.admin_separated)
    throw new Error('Banco comercial deve usar revisao_app sem BYPASSRLS/ownership e migrations 008–012 aplicadas e auth separada.');
  const a = (await getAuthPool().query(`
    SELECT current_user AS role, rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb AS privileged,
      EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname IN ('public','courses') AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owner,
      has_function_privilege(current_user,'public.auth_session_user(text)','EXECUTE') AS can_auth,
      has_table_privilege(current_user,'public.user_sessions','SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege(current_user,'public.user_identities','SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege(current_user,'public.auth_oauth_states','SELECT,INSERT,UPDATE,DELETE')
       OR has_schema_privilege(current_user,'public','CREATE') AS raw_sessions,
      has_table_privilege(current_user,'public.question_versions','SELECT') AS raw_catalog,
      pg_has_role(current_user,'revisao_app','MEMBER')
       OR has_function_privilege(current_user,'public.billing_sync_grant(text)','EXECUTE')
       OR has_function_privilege(current_user,'public.billing_reserve(bigint,text,integer,text)','EXECUTE')
       OR EXISTS(SELECT 1 FROM pg_roles b WHERE b.rolname='revisao_billing' AND pg_has_role(current_user,b.oid,'MEMBER'))
       OR has_function_privilege(current_user,'public.admin_rpc(text,text,jsonb)','EXECUTE')
       OR EXISTS(SELECT 1 FROM pg_roles a WHERE a.rolname='revisao_admin' AND pg_has_role(current_user,a.oid,'MEMBER')) AS app_member
      FROM pg_roles WHERE rolname=current_user`)).rows[0];
  if (!a || a.role !== 'revisao_auth' || a.privileged || a.owner || !a.can_auth || a.raw_sessions || a.raw_catalog || a.app_member)
    throw new Error('Role revisao_auth deve ser exclusiva de autenticacao, sem acesso direto às tabelas.');
}

async function assertBillingDatabase(){
  const r=(await getBillingPool().query(`
    SELECT current_user AS role,rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb AS privileged,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','courses') AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owner,
      has_function_privilege(current_user,'public.billing_reserve(bigint,text,integer,text)','EXECUTE')
       AND has_function_privilege(current_user,'public.billing_sync_grant(text)','EXECUTE') AS can_bill,
      has_table_privilege(current_user,'public.user_certifications','SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege(current_user,'public.user_sessions','SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege(current_user,'public.question_versions','SELECT')
       OR has_any_column_privilege(current_user,'public.users','SELECT,INSERT,UPDATE')
       OR has_function_privilege(current_user,'public.auth_session_user(text)','EXECUTE')
       OR has_function_privilege(current_user,'public.auth_login_google(text,text,text,text,text,text)','EXECUTE')
       OR has_schema_privilege(current_user,'public','CREATE')
       OR pg_has_role(current_user,'revisao_app','MEMBER') OR pg_has_role(current_user,'revisao_auth','MEMBER')
       OR has_function_privilege(current_user,'public.admin_rpc(text,text,jsonb)','EXECUTE')
       OR EXISTS(SELECT 1 FROM pg_roles a WHERE a.rolname='revisao_admin' AND pg_has_role(current_user,a.oid,'MEMBER')) AS excessive
    FROM pg_roles WHERE rolname=current_user`)).rows[0];
  if(!r||r.role!=='revisao_billing'||r.privileged||r.owner||!r.can_bill||r.excessive)throw Error('Role revisao_billing inválida.');
}

async function assertAdminDatabase(){
  const r=(await getAdminPool().query(`
    SELECT current_user AS role,rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb AS privileged,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','courses') AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owner,
      has_function_privilege(current_user,'public.admin_rpc(text,text,jsonb)','EXECUTE') AS can_admin,
      EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname IN ('revisao_app','revisao_auth','revisao_billing') AND pg_has_role(current_user,p.oid,'MEMBER'))
       OR has_schema_privilege(current_user,'public','CREATE')
       OR has_function_privilege(current_user,'public.auth_session_user(text)','EXECUTE')
       OR has_function_privilege(current_user,'public.auth_login_google(text,text,text,text,text,text)','EXECUTE')
       OR has_function_privilege(current_user,'public.billing_reserve(bigint,text,integer,text)','EXECUTE')
       OR has_function_privilege(current_user,'public.billing_sync_grant(text)','EXECUTE')
       OR has_function_privilege(current_user,'public.admin_actor(text)','EXECUTE')
       OR has_function_privilege(current_user,'public.admin_record(bigint,text,text,text,text,jsonb)','EXECUTE')
       OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname IN ('public','courses') AND c.relkind IN ('r','p','v','m','f')
           AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
                OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE'))) AS excessive
    FROM pg_roles WHERE rolname=current_user`)).rows[0];
  if(!r||r.role!=='revisao_admin'||r.privileged||r.owner||!r.can_admin||r.excessive)throw Error('Role revisao_admin inválida.');
}

function setCorsHeaders(req, res, methods = 'GET,POST,PUT,DELETE,OPTIONS') {
  // Same-origin cookie API; never reflect an Origin or allow cross-origin credentials.
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

module.exports = {
  getPool,
  getAuthPool,
  getBillingPool,
  getAdminPool,
  assertAdminDatabase,
  assertBillingDatabase,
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

