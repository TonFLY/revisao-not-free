'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const domain = require('../lib/case-studies-domain');
const example = require('../public/case-study-example.json');
const clone = () => structuredClone(example);
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
test('own import validates an independent case with sections and both answer types', () => {
  const cases = domain.normalizeImport(example);
  assert.equal(cases.length, 1); assert.equal(cases[0].sections.length, 4);
  assert.equal(cases[0].questions[1].type, 'multi_select');
});
test('bad imports are rejected before writing: duplicate IDs, unknown formats and broken answer keys', () => {
  for (const mutate of [
    x => x.cases.push(x.cases[0]),
    x => x.cases[0].questions.push(x.cases[0].questions[0]),
    x => x.cases[0].questions[0].correct = ['missing'],
    x => x.cases[0].questions[0].type = 'drag_drop',
    x => x.cases[0].sections[0].content = '',
    x => x.cases[0].questions[0].options.push(x.cases[0].questions[0].options[0]),
    x => x.cases[0].questions[0].correct = ['A', 'B'],
    x => x.cases[0].id = '../other',
    x => x.version = '2.0',
    x => x.cases[0].sections[0] = null,
    x => x.cases[0].questions[0] = null,
    x => x.cases[0].questions[0].options[0] = null
  ]) { const x = clone(); mutate(x); assert.throws(() => domain.normalizeImport(x), e => e.status === 400); }
});
test('multi selection is exact, unordered and never partial credit', () => {
  const q = example.cases[0].questions[1];
  assert.equal(domain.evaluate(q, ['C', 'A']), true);
  assert.equal(domain.evaluate(q, ['A']), false);
  assert.equal(domain.evaluate(q, ['A', 'C', 'D']), false);
  assert.throws(() => domain.evaluate(q, ['A', 'A']));
  assert.throws(() => domain.evaluate(q, ['Z']));
  assert.throws(() => domain.evaluate(example.cases[0].questions[0], ['A', 'B']));
});
test('unanswered public payload omits correction; saved responses expose their own feedback', () => {
  const q = example.cases[0].questions[0], answers = Object.create(null);
  let result = domain.publicCase(example.cases[0], answers);
  assert.equal(result.questions[0].correct, undefined); assert.equal(result.questions[0].explanation, undefined);
  answers[q.id] = { selected: ['B'], is_correct: false };
  result = domain.publicCase(example.cases[0], answers);
  assert.deepEqual(result.questions[0].result.correct, ['A']);
  assert.equal(result.questions[1].result, null);
});
function harness() {
  const calls = [];
  const pool = { request() {
    const params = {};
    return { input(name, _type, value) { params[name] = value; return this; },
      async batch() { return {}; },
      async query(sql) {
        calls.push({ sql, params });
        if (sql.includes('SELECT a.document')) return { recordset: [{ document: JSON.stringify(example.cases[0]) }] };
        if (sql.includes('ROW_NUMBER')) return { recordset: [] };
        if (sql.includes('SELECT a.is_correct')) return { recordset: [{ is_correct: true }] };
        return { recordset: [] };
      }
    };
  }};
  const fakeSql = { NVarChar: x => x, MAX: 'max', Bit: 'bit', UniqueIdentifier: 'uuid' };
  const ctx = { require(p) {
    if (p === './db') return { sql: fakeSql, openAttemptsPool: async () => pool };
    if (p === './case-studies-domain') return domain;
    return require(p);
  }, module: { exports: {} }, __dirname: path.join(__dirname, '../lib'), console: { error() {} } };
  vm.runInNewContext(read('lib/case-studies-handler.js'), ctx);
  const invoke = async (query, body, method = 'GET') => {
    let status, data;
    await ctx.module.exports({ method, query, body }, { setHeader() {}, status(n) { status = n; return this; }, json(x) { data = x; }, end() {} });
    return { status, data };
  };
  return { invoke, calls };
}
test('handler rejects absent owners and invalid actions before accessing SQL', async () => {
  const { invoke, calls } = harness();
  assert.equal((await invoke({ exam: 'DP-600' })).status, 400);
  assert.equal((await invoke({ uid: 'teste', exam: 'DP-600' }, { op: 'delete' }, 'POST')).status, 400);
  assert.equal(calls.length, 0);
});
test('case reads and answer writes bind owner, certification and case without touching common questions', async () => {
  const { invoke, calls } = harness();
  const query = { uid: 'teste', exam: 'DP-600', case_id: example.cases[0].id };
  const r = await invoke(query); assert.equal(r.status, 200); assert.equal(r.data.questions[0].result, null);
  const body = { op: 'answer', question_id: 'py-sales', selected: ['A'], attempt_id: 'd8736278-6cb7-426c-9f0a-7c600e0ed781' };
  const saved = await invoke(query, body, 'POST'); assert.equal(saved.status, 200); assert.equal(saved.data.is_correct, true);
  const writes = calls.filter(x => x.sql.includes('INSERT INTO'));
  assert.equal(writes.length, 1); assert.match(writes[0].sql, /UPDLOCK, HOLDLOCK/);
  assert.equal(writes[0].params.uid, 'teste'); assert.equal(writes[0].params.exam, 'DP-600');
  assert.equal(writes[0].params.attempt, body.attempt_id);
  for (const c of calls) { assert.doesNotMatch(c.sql, /dp300_questions|dbo\.question_attempts/); assert.equal(c.params.uid, 'teste'); assert.equal(c.params.exam, 'DP-600'); }
});
test('new module uses a rewrite and adds no Vercel function', () => {
  const config = JSON.parse(read('vercel.json'));
  assert.equal(config.rewrites.find(x => x.source === '/api/case-studies').destination, '/api/study-plan?mode=cases');
  assert.match(read('api/study-plan.js'), /require\('\.\.\/lib\/case-studies-handler'\)/);
  assert.ok(!fs.existsSync(path.join(__dirname, '../api/case-studies.js')));
  assert.match(read('public/index.html'), /href="\/cases.html"/);
  assert.doesNotMatch(read('public/case-studies.js'), /sQueue|startStudy|\/api\/attempts|\/api\/questions/);
});
