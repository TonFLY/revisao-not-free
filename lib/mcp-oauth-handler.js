'use strict';
// OAuth 2.1 authorization server for administrative ChatGPT MCP connection (PostgreSQL).
const crypto = require('crypto');
const { getPool } = require('./db');

const origin = (process.env.MCP_PUBLIC_ORIGIN || 'https://revisao-umqs.vercel.app').replace(/\/+$/, '');
const resource = origin + '/api/mcp';
const scopes = 'study:read study:write';
const secret = () => String(process.env.MCP_STUDY_TOKEN || '');
const b64 = b => Buffer.from(b).toString('base64url');
const mac = s => b64(crypto.createHmac('sha256', secret()).update(s).digest());
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const safe = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const epoch = () => Math.floor(Date.now() / 1000);
const validSecret = () => secret().length >= 32;

function sign(payload) { const data = b64(JSON.stringify(payload)); return data + '.' + mac(data); }
function unpack(value) {
  const [data, sig, ...rest] = String(value || '').split('.');
  if (rest.length || !data || !sig || !safe(mac(data), sig)) throw Error('Assinatura invalida');
  const p = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  if (!p || typeof p !== 'object' || p.exp <= epoch()) throw Error('Registro expirado');
  return p;
}
function jwt(payload) {
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), body = b64(JSON.stringify(payload));
  return head + '.' + body + '.' + mac(head + '.' + body);
}
function verifyAccessToken(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3 || !safe(mac(parts[0] + '.' + parts[1]), parts[2])) return null;
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (header.alg !== 'HS256' || header.typ !== 'JWT' || claims.iss !== origin || claims.aud !== resource ||
        claims.exp <= epoch() || claims.iat > epoch() + 30 || claims.sub !== 'mcp-admin') return null;
    return claims;
  } catch { return null; }
}
function validRedirect(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname === 'chatgpt.com' && !u.username && !u.password && !u.hash &&
      (u.pathname === '/connector_platform_oauth_redirect' || /^\/connector\/oauth\/[a-zA-Z0-9_-]{8,120}$/.test(u.pathname)) && !u.search;
  } catch { return false; }
}
function clientInfo(id) {
  if (id === 'sqlserver-chatgpt') return { uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] };
  try { const c = unpack(id); if (c.type !== 'client' || !Array.isArray(c.uris) || !c.uris.length || !c.uris.every(validRedirect)) return null; return c; } catch { return null; }
}
function form(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  return Object.fromEntries(new URLSearchParams(typeof req.body === 'string' ? req.body : ''));
}
function oauthError(res, status, error, desc) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json({ error, error_description: desc });
}
function json(res, status, data) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(data);
}
function html(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${origin} https://chatgpt.com; base-uri 'none'; frame-ancestors 'none'`);
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(status).send(body);
}
function h(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function authorizeArgs(q) {
  const client = clientInfo(q.client_id);
  if (!client || !client.uris.includes(q.redirect_uri) || q.response_type !== 'code') throw Error('Cliente ou callback invalido');
  if (q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge || '')) throw Error('PKCE S256 obrigatorio');
  if (q.resource !== resource) throw Error('Recurso invalido');
  const scope = String(q.scope || scopes);
  if (scope.split(' ').some(s => !scopes.split(' ').includes(s))) throw Error('Escopo invalido');
  if (typeof q.state !== 'string' || q.state.length > 2000) throw Error('Estado invalido');
  return { client_id: q.client_id, redirect_uri: q.redirect_uri, challenge: q.code_challenge, resource, scope, state: q.state };
}

async function refreshFor(pool, client_id, scope) {
  const value = b64(crypto.randomBytes(48));
  await pool.query(
    `INSERT INTO mcp_oauth_refresh(token_hash, client_id, resource, scope, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '30 days')`,
    [hash(value), client_id, resource, scope]
  );
  return value;
}

async function tokens(res, pool, client_id, scope) {
  const refresh_token = await refreshFor(pool, client_id, scope);
  const iat = epoch();
  return json(res, 200, {
    access_token: jwt({ iss: origin, sub: 'mcp-admin', aud: resource, client_id, scope, iat, exp: iat + 3600 }),
    token_type: 'Bearer', expires_in: 3600, refresh_token, scope,
  });
}

module.exports = async (req, res) => {
  const kind = String(req.query?.kind || '');
  if (kind === 'health' && req.method === 'GET') {
    return json(res, 200, {
      service: 'postgresql-mcp-oauth', issuer: origin, resource,
      oauth_ready: validSecret(), registration_path: '/oauth/register',
      issue: validSecret() ? null : 'Configure MCP_STUDY_TOKEN com no minimo 32 caracteres',
    });
  }
  if (!validSecret()) return oauthError(res, 503, 'server_error', 'MCP_STUDY_TOKEN deve ter pelo menos 32 caracteres');
  if (kind === 'resource' && req.method === 'GET') return json(res, 200, { resource, authorization_servers: [origin], scopes_supported: scopes.split(' ') });
  if (kind === 'metadata' && req.method === 'GET') {
    return json(res, 200, {
      issuer: origin, authorization_endpoint: origin + '/oauth/authorize', token_endpoint: origin + '/oauth/token',
      registration_endpoint: origin + '/oauth/register', response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], scopes_supported: scopes.split(' '),
      authorization_response_iss_parameter_supported: true,
    });
  }
  if (kind === 'register' && req.method === 'POST') {
    const data = form(req), uris = data.redirect_uris;
    if (!Array.isArray(uris) || uris.length < 1 || uris.length > 4 || !uris.every(validRedirect))
      return oauthError(res, 400, 'invalid_redirect_uri', 'Somente callbacks oficiais do ChatGPT sao permitidos');
    if (data.token_endpoint_auth_method && data.token_endpoint_auth_method !== 'none')
      return oauthError(res, 400, 'invalid_client_metadata', 'Utilize token_endpoint_auth_method=none');
    const client_id = sign({ type: 'client', uris: [...new Set(uris)], exp: epoch() + 365 * 86400 });
    return json(res, 201, { client_id, client_id_issued_at: epoch(), redirect_uris: uris, client_name: 'ChatGPT Revisao PG', token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
  }
  if (kind === 'authorize' && req.method === 'GET') {
    let request;
    try { request = authorizeArgs(req.query); } catch (e) { return html(res, 400, 'Solicitacao OAuth invalida: ' + h(e.message)); }
    const signed = sign({ type: 'request', ...request, exp: epoch() + 600 });
    return html(res, 200, '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Autorizar MCP</title><body style="font:16px system-ui;max-width:420px;margin:10vh auto;padding:20px"><h2>Conectar Revisao (PostgreSQL) ao ChatGPT</h2><form action="/oauth/authorize" method="post"><input type="hidden" name="request" value="' + h(signed) + '"><label>Senha administrativa do MCP<br><input type="password" name="password" required autocomplete="off" style="box-sizing:border-box;width:100%;padding:12px;margin:10px 0"></label><button type="submit" style="padding:12px">Autorizar ChatGPT</button></form></body></html>');
  }
  if (kind === 'authorize' && req.method === 'POST') {
    const b = form(req); let request;
    try { request = unpack(b.request); if (request.type !== 'request') throw Error('invalida'); authorizeArgs({ ...request, response_type: 'code', code_challenge: request.challenge, code_challenge_method: 'S256' }); }
    catch { return html(res, 400, 'Autorizacao expirada ou invalida.'); }
    const pass = String(process.env.MCP_OAUTH_ADMIN_PASSWORD || secret());
    if (!safe(String(b.password || ''), pass)) return html(res, 403, 'Senha incorreta.');
    try {
      const pool = getPool();
      const code = b64(crypto.randomBytes(36));
      await pool.query(
        `INSERT INTO mcp_oauth_codes(code_hash, client_id, redirect_uri, challenge, resource, scope, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6, now() + interval '3 minutes')`,
        [hash(code), request.client_id, request.redirect_uri, request.challenge, resource, request.scope]
      );
      const u = new URL(request.redirect_uri); u.searchParams.set('code', code); u.searchParams.set('state', request.state); u.searchParams.set('iss', origin);
      return res.redirect(302, u.toString());
    } catch (e) { console.error('[mcp-oauth authorize]', e); return html(res, 503, 'Falha ao gravar autorizacao no PostgreSQL.'); }
  }
  if (kind === 'token' && req.method === 'POST') {
    const b = form(req), grant = b.grant_type, client_id = String(b.client_id || '');
    if (!clientInfo(client_id)) return oauthError(res, 401, 'invalid_client', 'Cliente desconhecido');
    if (grant === 'authorization_code') {
      if (typeof b.code !== 'string' || b.code.length > 256 || typeof b.code_verifier !== 'string' || !/^[-._~A-Za-z0-9]{43,128}$/.test(b.code_verifier) ||
          typeof b.redirect_uri !== 'string' || b.resource !== resource) return oauthError(res, 400, 'invalid_grant', 'Parametros invalidos');
      try {
        const pool = getPool();
        const r = await pool.query(
          `DELETE FROM mcp_oauth_codes
           WHERE code_hash = $1 AND client_id = $2 AND redirect_uri = $3 AND resource = $4 AND expires_at > now()
           RETURNING challenge, scope`,
          [hash(b.code), client_id, b.redirect_uri, resource]
        );
        const item = r.rows[0];
        if (!item || !safe(b64(crypto.createHash('sha256').update(b.code_verifier).digest()), item.challenge)) return oauthError(res, 400, 'invalid_grant', 'Codigo ou PKCE invalido');
        return tokens(res, pool, client_id, item.scope);
      } catch (e) { console.error('[mcp-oauth token]', e); return oauthError(res, 503, 'temporarily_unavailable', 'Falha no banco de dados'); }
    }
    if (grant === 'refresh_token') {
      if (typeof b.refresh_token !== 'string' || b.refresh_token.length > 256 || b.resource !== resource) return oauthError(res, 400, 'invalid_grant', 'Refresh invalido');
      try {
        const pool = getPool();
        const r = await pool.query(
          `DELETE FROM mcp_oauth_refresh
           WHERE token_hash = $1 AND client_id = $2 AND resource = $3 AND expires_at > now()
           RETURNING scope`,
          [hash(b.refresh_token), client_id, resource]
        );
        if (!r.rowCount) return oauthError(res, 400, 'invalid_grant', 'Refresh expirado ou utilizado');
        return tokens(res, pool, client_id, r.rows[0].scope);
      } catch (e) { console.error('[mcp-oauth refresh]', e); return oauthError(res, 503, 'temporarily_unavailable', 'Falha no banco de dados'); }
    }
    return oauthError(res, 400, 'unsupported_grant_type', 'Grant nao suportado');
  }
  return oauthError(res, 405, 'invalid_request', 'Metodo ou rota invalidos');
};
module.exports.verifyAccessToken = verifyAccessToken;
module.exports.resource = resource;
module.exports.origin = origin;
