'use strict';
const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');

const CALLBACK = '/api/auth/google/callback';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const random = () => crypto.randomBytes(32).toString('base64url');
const hash = v => crypto.createHash('sha256').update(v).digest('hex');
const challenge = verifier => crypto.createHash('sha256').update(verifier).digest('base64url');

function config() {
  const origin = process.env.APP_ORIGIN;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!origin || !clientId || !clientSecret) throw new Error('OAuth Google não configurado.');
  const url = new URL(origin);
  const local = url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
    && process.env.AUTH_ALLOW_INSECURE_LOCALHOST === 'true' && process.env.NODE_ENV !== 'production';
  if (url.origin !== origin || url.username || url.password || (url.protocol !== 'https:' && !local))
    throw new Error('APP_ORIGIN deve ser uma origem HTTPS exata.');
  return { origin, clientId, clientSecret, redirectUri: origin+CALLBACK, secure: !local };
}
function authorizationUrl(c, state, nonce, verifier) {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({ client_id:c.clientId, redirect_uri:c.redirectUri,
    response_type:'code', scope:'openid email profile', state, nonce,
    code_challenge:challenge(verifier), code_challenge_method:'S256', prompt:'select_account' });
  return url.toString();
}
// Only called after cryptographic validation of Google's signed ID token.
function validateClaims(p, c, nonce) {
  if (!p || !['https://accounts.google.com','accounts.google.com'].includes(p.iss) ||
      p.aud !== c.clientId || (p.azp && p.azp !== c.clientId) ||
      typeof p.exp !== 'number' || p.exp <= Math.floor(Date.now()/1000) ||
      typeof p.iat !== 'number' || p.iat > Math.floor(Date.now()/1000)+60 ||
      p.nonce !== nonce || typeof p.sub !== 'string' || !p.sub || p.sub.length>255 ||
      p.email_verified !== true || typeof p.email !== 'string' || p.email.length>320 ||
      !/^[^\s@]+@[^\s@]+$/.test(p.email)) {
    throw new Error('Identidade Google inválida.');
  }
  return { subject:p.sub, email:p.email.trim().toLowerCase(),
    name:typeof p.name==='string' ? p.name.trim().slice(0,120) : 'Estudante' };
}
const verifierClient = new OAuth2Client();
async function exchangeCode(c, code, verifier, nonce) {
  const response = await fetch(TOKEN_URL, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,
      redirect_uri:c.redirectUri,grant_type:'authorization_code',code,code_verifier:verifier}),
  });
  if (!response.ok) throw new Error('Falha na troca de código OAuth.');
  const tokens = await response.json();
  if (typeof tokens.id_token !== 'string' || tokens.id_token.length>20000)
    throw new Error('ID token ausente.');
  const ticket = await verifierClient.verifyIdToken({idToken:tokens.id_token,audience:c.clientId});
  return validateClaims(ticket.getPayload(),c,nonce);
}
module.exports = { config,authorizationUrl,validateClaims,exchangeCode,random,hash,challenge,CALLBACK };
