'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Guide = require('../public/decoreba-guide');
const Config = require('../public/decoreba-collections');
const root = path.join(__dirname, '..');
const load = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const first = load('study-packs/wellington-dp300-20261021/questions.json').questions;
const supplement = load('study-packs/wellington-dp300-score-20261022/questions.json').questions;
const added = load('study-packs/wellington-dp300-reta-final-20261024/questions.json').questions;
const bank = [...new Map([...first, ...supplement, ...added].map(q => [Guide.sourceKey(q), q])).values()]
  .map((q, i) => ({...q, id:i+1}));
const collections = Guide.collections(Config, 'wellington', 'DP-300');

test('the focused block has 35 distinct questions and the final review has 70', () => {
  const snapshot = JSON.stringify(bank);
  assert.equal(Guide.select(bank, {collection:collections[0]}).length, 35);
  assert.equal(Guide.select(bank, {collection:collections[1]}).length, 70);
  assert.equal(Guide.select(bank, {collection:collections[2]}).length, 35);
  assert.deepEqual(Guide.select(bank, {collection:collections[0]}).map(Guide.sourceKey), collections[0].keys);
  assert.equal(new Set(collections[1].keys).size, 70);
  assert.equal(JSON.stringify(bank), snapshot, 'filtering preserves questions, answers and statuses');
});

test('topic and several statuses intersect with the selected collection', () => {
  const questions = bank.map((q,i) => ({...q,status:i%3===0?'revisar':i%3===1?'errei':'pendente'}));
  const result = Guide.select(questions, {collection:collections[0], topic:'Monitoramento e Diagnóstico', statuses:new Set(['revisar','errei'])});
  assert.ok(result.length>0);
  assert.ok(result.every(q => Guide.topicOf(q)==='Monitoramento e Diagnóstico'));
  assert.ok(result.every(q => ['revisar','errei'].includes(q.status)));
  assert.ok(result.every(q => collections[0].keys.includes(Guide.sourceKey(q))));
  assert.equal(Guide.select(questions,{collection:collections[0],topic:'Segurança e Acesso'}).length,0);
});

test('collections are scoped to the correct student and certification', () => {
  assert.equal(Guide.collections(Config,'WELLINGTON','dp-300').length,3);
  assert.deepEqual(Guide.collections(Config,'wellington','DP-800'),[]);
  assert.deepEqual(Guide.collections(Config,'priscilla','DP-300'),[]);
  assert.deepEqual(Guide.collections(null,'wellington','DP-300'),[]);
});

test('SQL-persisted source keys work without import-only reinforcement metadata', () => {
  const q = {...bank[0]};
  const key=Guide.sourceKey(q);
  delete q.reinforcement;
  assert.equal(Guide.sourceKey(q),key);
  assert.equal(Guide.select([q],{collection:{keys:[key]}}).length,1);
  assert.equal(Guide.isDecoreba({topic:'Decoreba - X',question_type:'multi_select'}),false);
  assert.equal(Guide.isDecoreba({topic:'Segurança e Acesso'}),false);
  assert.equal(Guide.isDecoreba(null),false);
});

function harness() {
  const html=fs.readFileSync(path.join(root,'public/index.html'),'utf8');
  const elements=new Map();
  const document={getElementById(id){
    if(!elements.has(id))elements.set(id,{innerHTML:'',textContent:'',value:'',hidden:false,classList:{toggle(){}},setAttribute(){}});
    return elements.get(id);
  }};
  const escape=x=>String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const context={window:{DecorebaGuide:Guide,DecorebaCollections:Config},document,currentUid:'wellington',currentExam:'DP-300',
    qs:bank.map(q=>({...q})),h:escape,ha:escape,renderDecorebaCard(){},Math};
  vm.createContext(context);
  const from=html.indexOf('  // ── DECOREBA ─');
  const to=html.indexOf('  function renderDecorebaCard()',from);
  assert.ok(from>0&&to>from);
  vm.runInContext(html.slice(from,to),context);
  return {context,elements,html,run:code=>vm.runInContext(code,context)};
}

test('real UI handlers preserve status filters, reset incompatible profile filters and show actual counts', () => {
  const {context,elements,run}=harness();
  run("startDecoreba('all'); startDecorebaCollection('dmvs-reta-final')");
  assert.equal(run('dQueue.length'),35);
  assert.match(elements.get('d-summary').textContent,/DMVs e diagnóstico · 35/);
  run("startDecoreba('revisar'); changeDecorebaTopic('Monitoramento e Diagnóstico')");
  assert.equal(run("startDecorebaFilters.has('revisar')"),true);
  assert.equal(run('dQueue.length'),0);
  run("startDecorebaCollection('reta-final-completa')");
  assert.equal(run('dQueue.length'),70);
  assert.equal(run('decorebaTopic'),'');
  context.currentUid='priscilla';
  run("startDecoreba('all')");
  assert.equal(run('decorebaCollection'),'');
  assert.equal(elements.get('d-shortcuts').hidden,true);
  assert.equal(elements.get('d-collection-label').hidden,true);
});

test('topic options escape HTML, and the scoped controls can actually be hidden', () => {
  const {context,elements,html,run}=harness();
  context.qs=[{topic:'Decoreba - <img src=x onerror=alert(1)>',status:'pendente'}];
  run("startDecoreba('all')");
  assert.doesNotMatch(elements.get('d-topic').innerHTML,/<img/);
  assert.match(elements.get('d-topic').innerHTML,/&lt;img/);
  assert.match(html,/\.decoreba-shortcuts\[hidden\],\.decoreba-filters label\[hidden\]/);
});
