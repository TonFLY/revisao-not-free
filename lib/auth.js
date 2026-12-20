'use strict';
// Autenticacao server-side (scrypt + sessoes com SHA-256) e resolucao segura de usuario.
const crypto = require('crypto');
const { getPool, cleanUid, setCorsHeaders } = require('./db');

const COOKIE_NAME = 'revisao_sid';
const SESSION_TTL_DAYS = 14;

function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('A senha deve ter pelo menos 8 caracteres.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof password !== 'string') return false;
  const parts = String(stored).split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hexHash, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      try { out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim()); } catch { /* malformed cookie */ }
    }
  }
  return out;
}

function extractToken(req) {
  const auth = String(req.headers?.authorization || '');
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  return parseCookies(req)[COOKIE_NAME] || null;
}

async function getSessionUser(req) {
  const token = extractToken(req);
  if (!token) return null;
  const tokenHash = sha256(token);
  const r = await getPool().query(
    `SELECT u.id, u.public_id, u.handle, u.display_name, u.status,
            COALESCE(array_agg(ro.code) FILTER (WHERE ro.code IS NOT NULL), '{}') AS roles
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles ro ON ro.id = ur.role_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'
     GROUP BY u.id`,
    [tokenHash]
  );
  if (!r.rows.length) return null;
  return { ...r.rows[0], id: Number(r.rows[0].id), authMethod: 'session' };
}

// Commercial branch: only a verified server-side session resolves the identity.
async function resolveRequestUser(req) {
  return getSessionUser(req);
}

async function createSession(userId, req) {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400 * 1000);
  const ua = String(req?.headers?.['user-agent'] || '').slice(0, 500) || null;
  await getPool().query(
    `INSERT INTO user_sessions(user_id, token_hash, user_agent, expires_at) VALUES ($1, $2, $3, $4)`,
    [userId, tokenHash, ua, expiresAt]
  );
  return { token: rawToken, expiresAt };
}

async function registerUser({ handle, displayName, email, password }) {
  const clean = cleanUid(handle);
  if (!clean || clean === 'default') throw new Error('Handle invalido.');
  const hash = hashPassword(password);
  try {
    const r = await getPool().query(
      'SELECT * FROM app_register_student($1,$2,$3,$4)',
      [clean, String(displayName || clean).trim().slice(0, 120), email ? String(email).trim().toLowerCase() : null, hash]
    );
    return { ...r.rows[0], id: Number(r.rows[0].id) };
  } catch (err) {
    if (err.code === '23505') throw new Error('Usuario ou e-mail ja cadastrado.');
    throw err;
  }
}

async function handleAuthRequest(req, res) {
  setCorsHeaders(req, res, 'GET,POST,OPTIONS');
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  const action = String(req.query?.action || '').toLowerCase();

  try {
    if (action === 'me' && req.method === 'GET') {
      const user = await resolveRequestUser(req);
      if (!user) return res.status(401).json({ error: 'Nao autenticado.' });
      return res.status(200).json({ user: { id: user.id, public_id: user.public_id, handle: user.handle, display_name: user.display_name, roles: user.roles } });
    }

    if (action === 'register' && req.method === 'POST') {
      const b = req.body || {};
      const user = await registerUser({ handle: b.handle, displayName: b.display_name, email: b.email, password: b.password });
      const sess = await createSession(user.id, req);
      res.setHeader('Set-Cookie', `${COOKIE_NAME}=${sess.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_DAYS * 86400}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return res.status(201).json({ ok: true, user, token: sess.token });
    }

    if (action === 'login' && req.method === 'POST') {
      const b = req.body || {};
      const identifier = String(b.handle || b.email || '').trim().toLowerCase();
      const password = String(b.password || '');
      const r = await getPool().query(
        `SELECT id, public_id, handle, display_name, password_hash, status FROM users
         WHERE (lower(handle) = $1 OR lower(email) = $1) AND status = 'active' LIMIT 1`,
        [identifier]
      );
      const u = r.rows[0];
      if (!u || !verifyPassword(password, u.password_hash)) {
        return res.status(401).json({ error: 'Credenciais invalidas.' });
      }
      const sess = await createSession(Number(u.id), req);
      res.setHeader('Set-Cookie', `${COOKIE_NAME}=${sess.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_DAYS * 86400}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return res.status(200).json({ ok: true, user: { id: Number(u.id), public_id: u.public_id, handle: u.handle, display_name: u.display_name }, token: sess.token });
    }

    if (action === 'logout' && req.method === 'POST') {
      const token = extractToken(req);
      if (token) {
        await getPool().query(`UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1`, [sha256(token)]);
      }
      res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
      return res.status(200).json({ ok: true });
    }

    return res.status(404).json({ error: 'Acao de autenticacao desconhecida.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
  getSessionUser,
  resolveRequestUser,
  createSession,
  registerUser,
  handleAuthRequest,
};
