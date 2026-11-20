'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const css=fs.readFileSync(path.join(root,'public/daily-mission.css'),'utf8');
const vercel=JSON.parse(fs.readFileSync(path.join(root,'vercel.json'),'utf8'));

test('contador usa largura real da ficha e quebra antes de cortar o relógio',()=>{
 assert.match(css, /container:\s*study-counter\s*\/\s*inline-size/);
 assert.match(css, /@container study-counter \(max-width:\s*400px\)/);
 assert.match(css,/grid-template-columns:\s*minmax\(0,1fr\)/);
 assert.match(css,/\.study-counter-link\s*\{/);
 assert.match(css,/overflow-wrap:\s*anywhere/);
 assert.match(css,/inline-size:\s*100%/);
 assert.match(css,/max-inline-size:\s*100%/);
 assert.doesNotMatch(css,/\.study-pomodoro-banner\s*\{[^}]*overflow:\s*hidden/s);
});
test('contador não impede leitura em altura curta e respeita movimento reduzido',()=>{
 assert.match(css,/@media\(max-height:420px\)/);
 assert.match(css,/\.study-pomodoro-banner\s*\{\s*position:\s*static;/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});
test('branches em desenvolvimento não acionam deploy automático',()=>{
 assert.equal(vercel.git.deploymentEnabled['feat/*'],false);
 assert.equal(vercel.git.deploymentEnabled['fix/*'],false);
});
