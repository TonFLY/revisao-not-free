'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { issueGoogleSession, sessionCookie } = require('../lib/auth');
const { profiles } = require('./local-demo-seed');

function localDemo({ origin, control, stop }) {
  const host = new URL(origin).host;
  return async (req, res, url, body) => {
    if (process.env.NODE_ENV !== 'development' || process.env.PGDATABASE !== 'revisao_homologacao_local' ||
        req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== host ||
        req.headers.forwarded || req.headers['x-forwarded-for'] || req.headers['x-forwarded-host']) {
      res.status(403).json({ error: 'Disponível somente em acesso direto ao ambiente local.' });
      return true;
    }
    if (url.pathname.startsWith('/api/auth/google/')) {
      res.status(404).json({ error: 'Use um perfil de demonstração neste ambiente.' });
      return true;
    }
    if (url.pathname === '/_local/stop') {
      if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['x-revisao-local-control'] !== control) {
        res.status(403).end();
      } else {
        res.status(202).end();
        setImmediate(() => stop().catch(error => {
          console.error('[local] Falha ao parar:', error.message);
          process.exitCode = 1;
        }));
      }
      return true;
    }
    if (url.pathname === '/_local/profiles.js' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.status(200).end(await fs.readFile(path.join(__dirname, 'local-demo-profiles.js')));
      return true;
    }
    if (url.pathname === '/perfis') {
      if (req.method === 'GET' || req.method === 'HEAD') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.status(200).end(req.method === 'HEAD' ? undefined : profilesPage());
      } else if (req.method === 'POST' && req.headers.origin === origin) {
        const selected = new URLSearchParams(await body()).get('perfil');
        const profile = profiles.find(item => item.key === selected);
        if (!profile) res.status(400).json({ error: 'Escolha um perfil de demonstração válido.' });
        else {
          try {
            const token = await issueGoogleSession(profile, req);
            res.setHeader('Set-Cookie', sessionCookie(token));
            const next = profile.key === 'admin' ? '/admin' : '/';
            if (req.headers.accept === 'application/json') res.status(200).json({ next });
            else res.redirect(303, next);
          } catch (error) {
            if (error.code !== '28000') throw error;
            const feedback = 'Este perfil está suspenso. Peça ao administrador para reativá-lo.';
            if (req.headers.accept === 'application/json') res.status(403).json({ error: feedback });
            else {
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.status(403).end(profilesPage(feedback));
            }
          }
        }
      } else res.status(403).end();
      return true;
    }
    if ((url.pathname === '/' || url.pathname === '/saas.html') && req.method === 'GET') {
      const html = await fs.readFile(path.join(__dirname, '../public/saas.html'), 'utf8');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(200).end(html
        .replace('id="google"', 'id="google" hidden')
        .replace('id="google-notice"', 'id="google-notice" hidden')
        .replace('Use sua conta Google para acessar a plataforma ou criar seu perfil.', 'Escolha um perfil para explorar a área de estudo ou o painel local.')
        .replace('<!-- local-demo-login -->', '<a class="primary" href="/perfis">Escolher perfil de demonstração</a>')
        .replace('<!-- local-demo-switch -->', '<a class="secondary admin-link" href="/perfis">Trocar perfil</a>')
        .replace('<!-- local-demo-billing -->', '<p class="muted">Pagamentos desativados no ambiente local.</p>'));
      return true;
    }
    return false;
  };
}

function profilesPage(feedback='') {
  const choices = profiles.map(profile => '<article class="cert"><h2>' + profile.name + '</h2><p>' +
    profile.description + '</p><button class="primary" name="perfil" value="' + profile.key +
    '">Entrar como ' + profile.label + '</button></article>').join('');
  return '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Perfis de demonstração · Revisão</title><link rel="stylesheet" href="/saas.css"><link rel="stylesheet" href="/saas-theme.css"><script src="/_local/profiles.js" defer></script>' +
    '<body class="saas-ui demo-profiles"><header class="header"><a href="/" class="brand">Revisão<span class="dot">.</span></a></header>' +
    '<main><span class="kicker">AMBIENTE LOCAL</span><h1>Perfis de demonstração</h1><p>Homologação local com dados sintéticos. Pagamentos desativados.</p>' +
    '<p id="profile-status" class="message" role="alert"' + (feedback ? '' : ' hidden') + '>' + feedback + '</p>' +
    '<form class="cert-grid" method="post" action="/perfis">' + choices + '</form></main></body></html>';
}
module.exports = { localDemo };
