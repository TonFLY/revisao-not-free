'use strict';
// Cliente SQL Server SOMENTE LEITURA para inventario/ETL.
// Credenciais exclusivamente via variaveis de ambiente (SRC_HOST, SRC_PORT, SRC_DB, SRC_USER, SRC_PASSWORD).
const sql = require('mssql');

const ALLOWED = /^\s*(SELECT|WITH)\b/i;
const FORBIDDEN = /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|EXEC|EXECUTE|GRANT|REVOKE|DENY|INTO\s+#?\w+|xp_\w+|sp_\w+)\b/i;

function guard(text) {
  if (!ALLOWED.test(text) || FORBIDDEN.test(text.replace(/'[^']*'/g, "''"))) {
    throw new Error('Consulta rejeitada pelo guarda somente-leitura.');
  }
}

async function connect(database) {
  const pool = new sql.ConnectionPool({
    server: process.env.SRC_HOST,
    port: parseInt(process.env.SRC_PORT || '1433', 10),
    database: database || process.env.SRC_DB || 'master',
    user: process.env.SRC_USER,
    password: process.env.SRC_PASSWORD,
    connectionTimeout: 15000,
    requestTimeout: 120000,
    options: { encrypt: true, trustServerCertificate: true, readOnlyIntent: true, appName: 'pg-migration-readonly' },
  });
  await pool.connect();
  const q = async (text, params = {}) => {
    guard(text);
    const r = pool.request();
    for (const [k, v] of Object.entries(params)) r.input(k, v);
    return (await r.query(text)).recordset;
  };
  return { pool, q, close: () => pool.close() };
}

module.exports = { connect, guard, sql };
