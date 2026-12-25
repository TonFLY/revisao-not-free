'use strict';
const { getAuthPool } = require('./db');
const oidc = require('./google-oidc');
const TTL_SECONDS = 7 * 86400;
const RANDOM_RE = /^[A-Za-z0-9_-]{43}$/;
const secureName = '__Host-revisao_sid';
const secureStateName = '__Host-revisao_oauth';

function names() {
  // Only an explicitly permitted localhost HTTP environment uses unprefixed cookies.
  const c = oidc.config();
  return { session:c.secure?secureName:'revisao_dev_sid',state:c.secure?secureStateName:'revisao_dev_oauth',secure:c.secure };
}
function cookieMap(req) {
  const out=Object.create(null);
  for (const part of String(req.headers?.cookie||'').split(';')) {
    const i=part.indexOf('=');
    if(i<=0)continue;
    const key=part.slice(0,i).trim();
    if(Object.hasOwn(out,key)){out[key]=null;continue;}
    out[key]=part.slice(i+1).trim();
  }
  return out;
}
function readCookie(req,name) {
  const value=cookieMap(req)[name];
  return typeof value==='string'&&RANDOM_RE.test(value)?value:null;
}
function cookie(name,value,maxAge,secure) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure?'; Secure':''}`;
}
function sessionHash(req){const token=readCookie(req,names().session);return token?oidc.hash(token):null;}
function publicProfile(user) {
  return { public_id:user.public_id,handle:user.handle,display_name:user.display_name,roles:user.roles||[],admin_available:process.env.ADMIN_ENABLED==='true'&&(user.roles||[]).includes('admin') };
}
async function resolveRequestUser(req) {
  const n=names();
  const token=readCookie(req,n.session);
  if(!token)return null;
  const r=await getAuthPool().query('SELECT * FROM public.auth_session_user($1)',[oidc.hash(token)]);
  const u=r.rows[0];
  if(u&&req.headers?.['x-revisao-account']&&req.headers['x-revisao-account']!==String(u.public_id))return null;
  return u?{...u,id:Number(u.id),authMethod:'google'}:null;
}
async function issueGoogleSession(identity,req) {
  const token=oidc.random(), n=names();
  const prior=readCookie(req,n.session);
  await getAuthPool().query('SELECT * FROM public.auth_login_google($1,$2,$3,$4,$5,$6)',
    [identity.subject,identity.email,identity.name,oidc.hash(token),String(req.headers?.['user-agent']||'').slice(0,500),prior?oidc.hash(prior):null]);
  return token;
}
function sessionCookie(token) {
  const n=names();
  return cookie(n.session,token,TTL_SECONDS,n.secure);
}
function redirect(res,location) {
  res.setHeader('Location',location);
  return res.status(303).end();
}
// In-memory burst protection with bounded map; proxy must also enforce distributed limits.
const buckets=new Map();
function limited(req) {
  const key=req.socket?.remoteAddress || 'local';
  const now=Date.now();
  let b=buckets.get(key);
  if(!b||b.until<=now){
    for(const [k,v] of buckets)if(v.until<=now)buckets.delete(k);
    if(buckets.size>=5000)return true;
    b={until:now+60_000,count:0};buckets.set(key,b);
  }
  return ++b.count>60;
}
function createAuthHandler({exchange=oidc.exchangeCode}={}) {
  return async function handleAuthRequest(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    const action=String(req.query?.action||'');
    let c,n;
    try{c=oidc.config();n=names();}catch{return res.status(503).json({error:'Autenticação temporariamente indisponível.'});}
    if(req.method==='POST' && req.headers?.origin!==c.origin)
      return res.status(403).json({error:'Origem não permitida.'});
    try{
      if(action==='me'&&req.method==='GET'){
        const user=await resolveRequestUser(req);
        return user?res.status(200).json({user:publicProfile(user)}):res.status(401).json({error:'Não autenticado.'});
      }
      if(action==='google-start'&&req.method==='POST'){
        if(limited(req))return res.status(429).json({error:'Tente novamente em um minuto.'});
        const state=oidc.random(),browser=oidc.random(),nonce=oidc.random(),verifier=oidc.random();
        await getAuthPool().query('SELECT public.auth_begin_google($1,$2,$3,$4)',
          [oidc.hash(state),oidc.hash(browser),nonce,verifier]);
        res.setHeader('Set-Cookie',cookie(n.state,browser,600,n.secure));
        return res.status(200).json({url:oidc.authorizationUrl(c,state,nonce,verifier)});
      }
      if(action==='google-callback'&&req.method==='GET'){
        // Exact same caller browser + single-use database state; consume before contacting Google.
        const browser=readCookie(req,n.state), state=req.query.state;
        const clear=cookie(n.state,'',0,n.secure);
        res.setHeader('Set-Cookie',clear);
        if(limited(req)||!browser||typeof state!=='string'||!RANDOM_RE.test(state))
          return redirect(res,'/?login=invalid');
        const r=await getAuthPool().query('SELECT * FROM public.auth_consume_google($1,$2)',[oidc.hash(state),oidc.hash(browser)]);
        if(r.rows.length!==1)return redirect(res,'/?login=invalid');
        if(req.query.error)return redirect(res,'/?login=cancelled');
        const code=req.query.code;
        if(typeof code!=='string'||!code||code.length>4096)return redirect(res,'/?login=invalid');
        try {
          const identity=await exchange(c,code,r.rows[0].verifier,r.rows[0].nonce);
          const token=await issueGoogleSession(identity,req);
          res.setHeader('Set-Cookie',[clear,sessionCookie(token)]);
          return redirect(res,'/');
        }catch(err){
          // Do not log codes, state, tokens, email, profile or provider responses.
          console.warn('[google-login]',err.code || err.name);
          return redirect(res,'/?login='+(['23505','28000'].includes(err.code)?'account':'failed'));
        }
      }
      if(action==='logout'&&req.method==='POST'){
        const token=readCookie(req,n.session);
        if(token)await getAuthPool().query('SELECT public.auth_revoke_session($1)',[oidc.hash(token)]);
        res.setHeader('Set-Cookie',[cookie(n.session,'',0,n.secure),cookie(n.state,'',0,n.secure)]);
        return res.status(200).json({ok:true});
      }
      if(action==='login'||action==='register')return res.status(410).json({error:'Use Entrar com Google.'});
      return res.status(405).json({error:'Método ou ação não disponível.'});
    }catch(err){
      console.error('[auth]',err.code||err.name);
      return res.status(503).json({error:'Autenticação temporariamente indisponível.'});
    }
  };
}
module.exports={ sessionHash, resolveRequestUser,getSessionUser:resolveRequestUser,handleAuthRequest:createAuthHandler(),createAuthHandler,issueGoogleSession,sessionCookie,publicProfile };
