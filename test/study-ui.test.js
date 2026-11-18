'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assets = path.join(__dirname, '..', 'public');
const read = name => fs.readFileSync(path.join(assets, name), 'utf8');

test('all pages share tokens and dialogs, including the offline course shell', () => {
  const common = ['/study-ui.css', '/study-ui.js'];
  for (const page of ['index.html', 'real.html', 'flashcards.html', 'courses.html']) {
    const html = read(page);
    for (const asset of common) assert.ok(html.includes('"'+asset+'"'), page+' lacks '+asset);
  }
  const courseAssets = Array.from(read('courses.html').matchAll(/(?:src|href)="(\/[^"]+\.(?:css|js))"/g), match => match[1]);
  for (const asset of courseAssets) assert.ok(read('courses-offline-sw.js').includes("'"+asset+"'"), asset);
});

test('a live exam that expires in its confirmation dialog is submitted exactly once', async () => {
  const html = read('real.html');
  const excerpt = html.slice(html.indexOf('let submittingExam'), html.indexOf('function renderResults'));
  const calls = [];
  let resolveConfirm;
  const ctx = vm.createContext({
    StudyUI: {
      confirm: () => new Promise(resolve => { resolveConfirm = resolve; }),
      dismiss: () => resolveConfirm(false)
    },
    state: { timer: 1, session: { user_id: 'teste', session_id: 's1' } },
    clearInterval: () => {}, saveCurrent: async () => {},
    api: async (url, options) => { calls.push([url, JSON.parse(options.body)]); return {}; },
    renderResults: () => {}, fetch: async () => {}
  });
  vm.runInContext(excerpt, ctx);
  const manual = ctx.submitExam(false);
  await Promise.all([manual, ctx.submitExam(true)]);
  assert.deepEqual(calls, [['/api/exam/submit', {uid:'teste', session_id:'s1'}]]);
});
