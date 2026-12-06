'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const { EXAM_CODE_RE, normalizeExamCode, cleanExam, isMicrosoftExam } = require('../lib/db');
const { normalizeExam: normalizeMaterialExam } = require('../lib/study-materials');
const { validate: validateChat, buildPayload } = require('../lib/study-chat-domain');
const { createHandler: createChatHandler } = require('../lib/study-chat-handler');
const { routeApi } = require('../server');

test('normalizeExamCode e cleanExam aceitam qualquer certificacao padronizada (incluindo PMI-ACP)', () => {
  const valid = [
    ['pmi-acp', 'PMI-ACP'],
    ['PMI-ACP', 'PMI-ACP'],
    [' pmp ', 'PMP'],
    ['AWS-SAA-C03', 'AWS-SAA-C03'],
    ['CKA', 'CKA'],
    ['PSM-I', 'PSM-I'],
    ['ITIL-4', 'ITIL-4'],
    ['GCP_ACE', 'GCP_ACE'],
    ['DP-300', 'DP-300'],
    ['DP-600', 'DP-600'],
    ['AZ-104', 'AZ-104'],
  ];
  for (const [input, expected] of valid) {
    assert.equal(normalizeExamCode(input), expected, `esperado ${expected} para ${input}`);
    assert.equal(cleanExam(input), expected);
    assert.equal(normalizeMaterialExam(input), expected);
    assert.match(expected, EXAM_CODE_RE);
  }

  const invalid = ['', ' ', 'A', 'PMI ACP', '../etc', 'PMI-ACP;DROP', '-PMI', '_TEST', 'X'.repeat(33)];
  for (const bad of invalid) {
    assert.equal(normalizeExamCode(bad), null, `deveria rejeitar ${JSON.stringify(bad)}`);
    assert.equal(cleanExam(bad), 'DP-300');
  }

  assert.equal(isMicrosoftExam('DP-300'), true);
  assert.equal(isMicrosoftExam('DP-600'), true);
  assert.equal(isMicrosoftExam('AZ-104'), true);
  assert.equal(isMicrosoftExam('PMI-ACP'), false);
  assert.equal(isMicrosoftExam('PMP'), false);
  assert.equal(isMicrosoftExam('AWS-SAA'), false);
});

test('migration 005 remove a restricao antiga de formato e libera qualquer certificacao + seed PMI-ACP', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../db/migrations/005_any_certification_code.sql'), 'utf8');
  assert.match(sql, /DROP CONSTRAINT/);
  assert.match(sql, /CHECK \(code ~ '\^\[A-Z0-9\]\[A-Z0-9_-\]\{1,31\}\$'\)/);
  assert.match(sql, /'PMI-ACP'/);
});

test('server.js roteia /api/certifications para study-plan com mode=certifications', () => {
  const query = {};
  const handler = routeApi('/api/certifications', query);
  assert.equal(typeof handler, 'function');
  assert.equal(query.mode, 'certifications');
});

test('tutor aceita PMI-ACP sem exigir Microsoft Learn e preserva obrigatoriedade para exames Microsoft', async () => {
  const env = { LUCODING_API_KEY: 'test-key', STUDY_CHAT_ACCESS_CODE: 'local-test-access-code' };
  const pmiBody = {
    uid: 'wellington',
    exam: 'PMI-ACP',
    kind: 'question',
    question_id: 10,
    request_id: '12345678-1234-4234-8234-123456789abc',
    message: 'Por que o Product Owner prioriza o backlog por valor?',
    history: [],
    revealed: true,
  };

  const validated = validateChat(pmiBody);
  assert.equal(validated.exam, 'PMI-ACP');

  const question = {
    question: 'Em um projeto ágil, quem é responsável por maximizar o valor do produto?',
    option_a: 'Scrum Master',
    option_b: 'Product Owner',
    option_c: 'Sponsor',
    option_d: 'PMO',
    correct: 'B',
    explanation: 'O Product Owner maximiza o valor gerenciando o Product Backlog.',
  };

  const { payload } = buildPayload(validated, question, null, env, { status: 'not_applicable', version: 1, sources: [] });
  assert.match(payload.instructions, /PMI-ACP/);
  assert.doesNotMatch(payload.instructions, /Tutor de certificações Microsoft/);

  let docsCalled = 0;
  let upstreamCalled = 0;
  const req = new EventEmitter();
  req.method = 'POST';
  req.headers = { host: 'revisao.test', origin: 'https://revisao.test', authorization: 'Bearer ' + env.STUDY_CHAT_ACCESS_CODE };
  req.body = pmiBody;

  const res = new EventEmitter();
  res.headers = {};
  res.text = '';
  res.statusCode = 200;
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (v) => { res.data = v; res.writableEnded = true; return res; };
  res.write = (v) => { res.text += v; };
  res.end = () => { res.writableEnded = true; };

  const handler = createChatHandler({
    env,
    store: {
      async loadQuestion() { return { question }; },
      async reserve() {},
      async settle() {},
    },
    retrieveDocumentation: async () => { docsCalled++; throw new Error('nao deveria consultar Microsoft Learn para PMI-ACP'); },
    fetch: async () => {
      upstreamCalled++;
      return Response.json({
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'O Product Owner prioriza por valor de negócio.' }] }],
        usage: { input_tokens: 50, output_tokens: 20, total_tokens: 70 },
      });
    },
  });

  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(docsCalled, 0);
  assert.equal(upstreamCalled, 1);
  assert.match(res.text, /"status":"not_applicable"/);
  assert.match(res.text, /Product Owner/);
});

test('frontend (index.html, real.html, case-studies.js) compila e aceita PMI-ACP e outras certificacoes', () => {
  const indexHtml = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const scripts = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(scripts.length >= 1, 'script inline em index.html nao encontrado');
  for (const script of scripts) {
    assert.doesNotThrow(() => new vm.Script(script));
  }

  // Testa normalizeExamCode diretamente extraido do index.html
  const fnMatch = indexHtml.match(/const EXAM_CODE_RE[\s\S]*?function normalizeExamCode\(value\)\s*\{[\s\S]*?\}/);
  assert.ok(fnMatch, 'normalizeExamCode nao encontrado em index.html');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fnMatch[0], ctx);
  assert.equal(ctx.normalizeExamCode('pmi-acp'), 'PMI-ACP');
  assert.equal(ctx.normalizeExamCode('PMP'), 'PMP');
  assert.equal(ctx.normalizeExamCode('AWS-SAA-C03'), 'AWS-SAA-C03');
  assert.equal(ctx.normalizeExamCode('DP-300'), 'DP-300');
  assert.equal(ctx.normalizeExamCode('invalido com espaco'), null);

  // Confirma que maxlength antigo (6) foi removido e ftop aceita topico livre
  assert.doesNotMatch(indexHtml, /maxlength="6"/);
  assert.match(indexHtml, /id="ftop"[^>]*list="topicOptions"/);
  assert.match(indexHtml, /id="fdomain"/);

  const caseJs = fs.readFileSync(path.join(__dirname, '../public/case-studies.js'), 'utf8');
  assert.doesNotMatch(caseJs, /\^DP-\\d\{3\}\$/);
  assert.match(caseJs, /\^\[A-Z0-9\]\[A-Z0-9_-\]\{1,31\}\$/);

  const realHtml = fs.readFileSync(path.join(__dirname, '../public/real.html'), 'utf8');
  assert.match(realHtml, /\/api\/certifications/);
  assert.match(realHtml, /\^\[A-Z0-9\]\[A-Z0-9_-\]\{1,31\}\$/);
});
