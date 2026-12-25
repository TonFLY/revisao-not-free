'use strict';
// Servidor HTTP leve (zero dependencias extras) para rodar a API na VPS atras do Nginx,
// reutilizando exatamente os mesmos handlers de api/*.js sem precisar da Vercel.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function enhanceRes(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (data) => {
    res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
    return res;
  };
  res.redirect = (code, loc) => {
    res.statusCode = code;
    res.setHeader('Location', loc);
    res.end();
    return res;
  };
  return res;
}

function readBody(req,limit=5*1024*1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Payload muito grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve(undefined);
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct.includes('application/json')) {
        try { return resolve(JSON.parse(raw)); } catch { return resolve(raw); }
      }
      return resolve(raw);
    });
    req.on('error', reject);
  });
}

function routeApi(pathname, query) {
  if(pathname==='/api/admin')return require('./lib/admin-handler').handler;
  if (pathname === '/api/questions') return require('./api/questions');
  if (pathname === '/api/questions/import') return require('./api/questions/import');
  if (pathname === '/api/questions/certiace') return require('./api/questions/certiace');
  const qm = pathname.match(/^\/api\/questions\/(\d+)$/);
  if (qm) { query.id = qm[1]; return require('./api/questions/[id]'); }
  if (pathname === '/api/question-assets') return require('./api/question-assets');
  const bm=pathname.match(/^\/api\/billing\/(catalog|checkout|refresh|cancel|webhook)$/);
  if(bm){query.action=bm[1];return require('./lib/billing-service').handler;}
  if (pathname === '/api/attempts') return require('./api/attempts');
  if (pathname === '/api/flashcards') return require('./api/flashcards');
  if (pathname === '/api/labs') return require('./api/labs');
  if (pathname === '/api/courses') return require('./api/courses');
  if (pathname === '/api/gemini-sync') return require('./api/gemini-sync');
  if (pathname === '/api/study-summary') return require('./lib/study-summary-handler');
  if (pathname === '/api/study-material') return require('./api/study-material');
  if (pathname === '/api/study-plan') return require('./api/study-plan');

  if (pathname === '/api/auth/google/start' || pathname === '/api/auth/google/callback') {
    query.action = pathname.endsWith('/start') ? 'google-start' : 'google-callback';
    return require('./lib/auth').handleAuthRequest;
  }
  const authm = pathname.match(/^\/api\/auth\/(login|register|logout|me)$/);
  if (authm) { query.mode = 'auth'; query.action = authm[1]; return require('./api/study-plan'); }
  const examm = pathname.match(/^\/api\/exam\/(start|session|answer|mark|submit|pool|history|abandon)$/);
  if (examm) { query.action = examm[1]; return require('./api/exam'); }

  const rewrites = {
    '/api/access': { mode: 'access' },
    '/api/certifications': { mode: 'certifications' },
    '/api/study-chat': { mode: 'study-chat' },
    '/api/case-studies': { mode: 'cases' },
    '/api/mcp': { mode: 'mcp' },
    '/api/mcp-public': { mode: 'mcp-public' },
    '/api/study-feedback': { mode: 'feedback' },
    '/api/notes': { mode: 'notes' },
    '/api/ai-focus': { mode: 'ai-focus' },
    '/api/daily-mission': { mode: 'daily-mission' },
    '/oauth/health': { mode: 'oauth', kind: 'health' },
    '/oauth/token': { mode: 'oauth', kind: 'token' },
    '/oauth/authorize': { mode: 'oauth', kind: 'authorize' },
    '/oauth/register': { mode: 'oauth', kind: 'register' },
    '/.well-known/oauth-authorization-server': { mode: 'oauth', kind: 'metadata' },
    '/.well-known/oauth-protected-resource': { mode: 'oauth', kind: 'resource' },
    '/.well-known/oauth-protected-resource/api/mcp': { mode: 'oauth', kind: 'resource' },
  };
  if (rewrites[pathname]) {
    Object.assign(query, rewrites[pathname]);
    return require('./api/study-plan');
  }
  return null;
}

function createServer(handleLocal) {
  return http.createServer((req, res) => handleRequest(req, res, handleLocal));
}

async function handleRequest(req, res, handleLocal) {
  enhanceRes(res);
  try {
    const url = new URL(req.url, 'http://localhost');
    if (!req.url.startsWith('/') || req.url.startsWith('//')) return res.status(400).json({error:'Requisição inválida.'});
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('Cache-Control','private, no-store');
    if (url.pathname === '/api/auth/google/callback' && ['state','code','error'].some(k=>url.searchParams.getAll(k).length>1))
      return res.status(400).json({error:'Retorno OAuth inválido.'});
    const query = Object.fromEntries(url.searchParams.entries());
    req.query = query;

    if (handleLocal && await handleLocal(req, res, url, () => readBody(req, 4096))) return;

    if (url.pathname === '/healthz') {
      return res.status(200).json({ ok: true, engine: 'postgresql' });
    }

    const handler = routeApi(url.pathname, query);
    if (handler) {
      res.setHeader('Cache-Control','private, no-store');
      // Cookie-based commercial API requires exact same-origin on every unsafe method.
      if (url.pathname !== '/api/billing/webhook' && !['GET','HEAD','OPTIONS'].includes(req.method)) {
        const expected = require('./lib/google-oidc').config().origin;
        if (req.headers.origin !== expected) return res.status(403).json({error:'Origem nao permitida.'});
      }
      // No cross-origin credentialed requests or legacy wildcard allowlist.
      if (['POST', 'PUT', 'PATCH'].includes(req.method)) req.body = await readBody(req,url.pathname.startsWith('/api/billing/')?64*1024:undefined);
      return await handler(req, res);
    }

    // Explicit commercial shell. Legacy HTML/JS contains personal configuration and
    // must not be served; the study engine remains in the repo for the next phase.
    if(url.pathname==='/admin'||url.pathname==='/admin.html'){
      if(!['GET','HEAD'].includes(req.method))return res.status(405).json({error:'Método não permitido.'});
      const status=await require('./lib/admin-handler').pageAccess(req);
      if(status===401)return res.redirect(303,'/');
      if(status!==200)return res.status(status).json({error:'Painel administrativo indisponível ou acesso não permitido.'});
    }
    const rel = url.pathname === '/' ? '/saas.html' : url.pathname==='/admin'?'/admin.html':url.pathname;
    if (!['/saas.html','/saas.js','/saas.css','/saas-theme.css','/saas-study.js','/saas-interactions.js','/saas-billing.js','/saas-glass.js','/saas-glass.css','/admin.html','/admin.css','/admin.js'].includes(rel) || !['GET','HEAD'].includes(req.method))
      return res.status(404).json({error:'Not found'});
    const safePath = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!safePath.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      return res.status(404).json({ error: 'Not found' });
    }
    const ext = path.extname(safePath).toLowerCase();
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    if(req.method==='HEAD')return res.end();
    fs.createReadStream(safePath).pipe(res);
  } catch (err) {
    console.error('[server]', err.code || err.name);
    if (!res.headersSent) res.status(500).json({ error: 'Erro interno do servidor.' });
  }
}

const server = createServer();
async function checkDatabase() {
  // Never connect this commercial branch to the existing personal deployment.
  if (process.env.ALLOW_LEGACY_UID === 'true' || process.env.REVISAO_SAAS_DB_CONFIRMED !== 'true') {
    throw Error('Configure um banco comercial separado e REVISAO_SAAS_DB_CONFIRMED=true; UID legado proibido.');
  }
  require('./lib/google-oidc').config();
  const db = require('./lib/db');
  await db.assertCommercialDatabase();
  if (process.env.ADMIN_ENABLED === 'true') await db.assertAdminDatabase();
  const cfg = require('./lib/mercado-pago').config();
  if (cfg) {
    await db.assertBillingDatabase();
    const incompatible = await db.getBillingPool().query('SELECT 1 FROM billing_subscriptions WHERE mode<>$1 LIMIT 1', [cfg.mode]);
    if (incompatible.rowCount) throw Error('Não misture assinaturas de teste e produção no mesmo banco.');
  }
}

if (require.main === module) {
  const port = parseInt(process.env.PORT || '3000', 10);
  const host = process.env.HOST || '127.0.0.1';
  checkDatabase().then(() => {
    server.listen(port, host, () => console.log(`[revisao-saas] Servidor escutando em http://${host}:${port}`));
  }).catch(async err => {
    console.error('[startup]',err.message);
    await require('./lib/db').closePool();
    process.exitCode = 1;
  });
}

module.exports = { server, routeApi, createServer, checkDatabase };

