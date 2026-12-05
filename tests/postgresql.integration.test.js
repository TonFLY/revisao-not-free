'use strict';
// Suite completa de testes funcionais, seguranca (RLS/RBAC/anti-vazamento) e concorrencia contra PostgreSQL 17.
const test = require('node:test');
const assert = require('node:assert/strict');
const { getPool, closePool, clearCertCache, resolveCertificationId, withUserContext } = require('../lib/db');
const { registerUser, createSession } = require('../lib/auth');
const questionsHandler = require('../api/questions');
const questionByIdHandler = require('../api/questions/[id]');
const importHandler = require('../api/questions/import');
const attemptsHandler = require('../api/attempts');
const studyPlanHandler = require('../api/study-plan');
const flashcardsHandler = require('../api/flashcards');
const examHandler = require('../api/exam');
const mcpHandler = require('../lib/mcp-handler');

function mockReq({ method = 'GET', query = {}, body = undefined, headers = {} } = {}) {
  return { method, query, body, headers };
}
function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(obj) { this.body = obj; return this; },
    send(d) { this.body = d; return this; },
    end() { return this; },
  };
  return res;
}

function make100Dp600Questions() {
  return Array.from({ length: 100 }, (_, i) => ({
    exam: 'DP-600',
    question: `Questao oficial DP-600 #${i + 1}: Qual recurso do Microsoft Fabric otimiza leitura em Direct Lake?`,
    option_a: `Opcao A (${i + 1})`,
    option_b: `Opcao B correta (${i + 1})`,
    option_c: `Opcao C (${i + 1})`,
    option_d: `Opcao D (${i + 1})`,
    correct: 'B',
    explanation: `Explicacao detalhada da questao #${i + 1}`,
    topic: i % 2 === 0 ? 'Semantic Models' : 'Lakehouse',
    difficulty: 'medio',
    origin: 'real',
    domain_code: i % 2 === 0 ? 'performance' : 'platform',
    source_name: 'Microsoft Learn',
  }));
}

let wellingtonToken, thiagoToken, wellingtonId, thiagoId, firstQuestionId;

test('cenario obrigatorio completo: Wellington + Thiago, 100 questoes DP-600, RLS, versionamento, seguranca, simulado e MCP', async (t) => {
  const pool = getPool();
  clearCertCache();

  await t.test('1. Cadastro, autenticacao, RBAC e acesso por certificacao', async () => {
    const w = await registerUser({ handle: 'wellington_test', displayName: 'Wellington Teste', email: 'w@test.local', password: 'Password#1234' });
    const th = await registerUser({ handle: 'thiago_test', displayName: 'Thiago Teste', email: 't@test.local', password: 'Password#1234' });
    wellingtonId = w.id;
    thiagoId = th.id;

    const adminRole = (await pool.query(`SELECT id FROM roles WHERE code='admin'`)).rows[0].id;
    // Concede acesso DP-600 para ambos usando papel migrator/admin (revisao_app nao pode auto-conceder acesso!)
    const dp600Id = await resolveCertificationId('DP-600');
    const { Client } = require('pg');
    const adminCli = new Client({
      host: process.env.PGHOST || '127.0.0.1',
      port: parseInt(process.env.PGPORT || '5432', 10),
      database: process.env.PGDATABASE || 'revisao_ci',
      user: 'revisao_migrator',
      password: process.env.PG_MIGRATOR_PASSWORD || process.env.PGPASSWORD,
    });
    await adminCli.connect();
    await adminCli.query(`INSERT INTO user_roles(user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [wellingtonId, adminRole]);
    await adminCli.query(`INSERT INTO user_certifications(user_id, certification_id, source) VALUES ($1,$3,'manual'),($2,$3,'manual')`, [wellingtonId, thiagoId, dp600Id]);
    await adminCli.end();

    wellingtonToken = (await createSession(wellingtonId, {})).token;
    thiagoToken = (await createSession(thiagoId, {})).token;

    // Sem token -> 401
    const r401 = mockRes();
    await questionsHandler(mockReq({ method: 'GET', query: { exam: 'DP-600' } }), r401);
    assert.equal(r401.statusCode, 401);

    // Thiago sem acesso a DP-700 -> 403
    const r403 = mockRes();
    await questionsHandler(mockReq({ method: 'GET', query: { exam: 'DP-700' }, headers: { authorization: `Bearer ${thiagoToken}` } }), r403);
    assert.equal(r403.statusCode, 403);

    // Thiago (student) tentando importar questoes -> 403 (RBAC)
    const rImport403 = mockRes();
    await importHandler(mockReq({ method: 'POST', query: { exam: 'DP-600' }, body: { questions: make100Dp600Questions().slice(0, 1) }, headers: { authorization: `Bearer ${thiagoToken}` } }), rImport403);
    assert.equal(rImport403.statusCode, 403);
  });

  await t.test('2. Importacao de 100 questoes DP-600 + deduplicacao e idempotencia', async () => {
    const batch = make100Dp600Questions();
    const r1 = mockRes();
    await importHandler(mockReq({ method: 'POST', query: { exam: 'DP-600' }, body: { questions: batch }, headers: { authorization: `Bearer ${wellingtonToken}` } }), r1);
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.body.inserted, 100);
    assert.equal(r1.body.reused_existing, 0);
    firstQuestionId = r1.body.question_ids[0];

    // Reimportar as mesmas 100 questoes -> 0 inseridas, 100 reutilizadas!
    const r2 = mockRes();
    await importHandler(mockReq({ method: 'POST', query: { exam: 'DP-600' }, body: { questions: batch }, headers: { authorization: `Bearer ${wellingtonToken}` } }), r2);
    assert.equal(r2.statusCode, 200);
    assert.equal(r2.body.inserted, 0);
    assert.equal(r2.body.reused_existing, 100);

    // Confirmar exatamente 100 questoes globais no banco e 0 linhas em user_questions (sob demanda!)
    const cntQ = (await pool.query(`SELECT COUNT(*)::int AS n FROM questions`)).rows[0].n;
    const cntUQ = (await pool.query(`SELECT COUNT(*)::int AS n FROM user_questions`)).rows[0].n;
    assert.equal(cntQ, 100);
    assert.equal(cntUQ, 0);

    // Conflito de gabarito vai para dedup_review_queue
    const conflictQ = { ...batch[0], correct: 'C' };
    const rConf = mockRes();
    await importHandler(mockReq({ method: 'POST', query: { exam: 'DP-600' }, body: { questions: [conflictQ] }, headers: { authorization: `Bearer ${wellingtonToken}` } }), rConf);
    assert.equal(rConf.statusCode, 200);
    assert.equal(rConf.body.conflicts, 1);
  });

  await t.test('3. Anti-vazamento de gabarito, resposta de Wellington e isolamento total de Thiago (RLS)', async () => {
    // Thiago lista questoes DP-600 -> ve 100 publicadas e NAO recebe gabarito (correct === undefined)
    const rListT = mockRes();
    await questionsHandler(mockReq({ method: 'GET', query: { exam: 'DP-600', origin: 'all' }, headers: { authorization: `Bearer ${thiagoToken}` } }), rListT);
    assert.equal(rListT.statusCode, 200);
    assert.equal(rListT.body.length, 100);
    assert.equal(rListT.body[0].correct, undefined);
    assert.equal(rListT.body[0].status, 'pendente');

    // Wellington responde corretamente (B) a primeira questao
    const rAtt = mockRes();
    await attemptsHandler(mockReq({
      method: 'POST',
      query: { exam: 'DP-600' },
      body: { question_id: firstQuestionId, selected_answer: 'B', response_ms: 1200 },
      headers: { authorization: `Bearer ${wellingtonToken}` },
    }), rAtt);
    assert.equal(rAtt.statusCode, 200);
    assert.equal(rAtt.body.is_correct, true);
    assert.equal(rAtt.body.status, 'acertei');

    // Confirmar que o progresso de Thiago permanece 100% inalterado!
    const rListT2 = mockRes();
    await questionsHandler(mockReq({ method: 'GET', query: { exam: 'DP-600', origin: 'all' }, headers: { authorization: `Bearer ${thiagoToken}` } }), rListT2);
    const qT = rListT2.body.find(q => q.id === firstQuestionId);
    assert.equal(qT.status, 'pendente');
  });

  await t.test('4. Versionamento imutavel: alterar gabarito para v2 preserva tentativa historica de Wellington', async () => {
    const rEdit = mockRes();
    await questionByIdHandler(mockReq({
      method: 'PUT',
      query: { id: String(firstQuestionId), exam: 'DP-600' },
      body: {
        question: 'Questao oficial DP-600 #1 (corrigida v2): Novo gabarito A',
        option_a: 'Nova A correta',
        option_b: 'Opcao B antiga',
        option_c: 'Opcao C',
        option_d: 'Opcao D',
        correct: 'A',
      },
      headers: { authorization: `Bearer ${wellingtonToken}` },
    }), rEdit);
    assert.equal(rEdit.statusCode, 200);
    assert.equal(rEdit.body.version_no, 2);

    // Tentativa historica continua is_correct = true com correct_snapshot = { selected: "B" }
    const att = await withUserContext(wellingtonId, async (client) =>
      (await client.query(`SELECT is_correct, correct_snapshot, question_version_id FROM question_attempts WHERE user_id = $1 AND question_id = $2`, [wellingtonId, firstQuestionId])).rows[0]
    );
    assert.equal(att.is_correct, true);
    assert.equal(att.correct_snapshot.selected, 'B');
    assert.notEqual(Number(att.question_version_id), rEdit.body.version_id);

    // Sem contexto RLS, revisao_app nao enxerga nenhuma tentativa (isolamento estrito!)
    const leaked = (await pool.query(`SELECT COUNT(*)::int AS n FROM question_attempts`)).rows[0].n;
    assert.equal(leaked, 0);
  });

  await t.test('5. Simulado completo, anotacoes privadas, flashcards e MCP sem vazar gabarito', async () => {
    // Simulado
    const rStart = mockRes();
    await examHandler(mockReq({ method: 'POST', query: { action: 'start', exam: 'DP-600' }, body: { exam: 'DP-600', question_count: 5 }, headers: { authorization: `Bearer ${thiagoToken}` } }), rStart);
    assert.equal(rStart.statusCode, 200);
    const sid = rStart.body.session_id;

    const rSess = mockRes();
    await examHandler(mockReq({ method: 'GET', query: { action: 'session', session_id: sid }, headers: { authorization: `Bearer ${thiagoToken}` } }), rSess);
    assert.equal(rSess.statusCode, 200);
    assert.equal(rSess.body.questions.length, 5);
    assert.equal(rSess.body.questions[0].correct_payload, undefined); // sem gabarito antes de enviar!

    const rAns = mockRes();
    await examHandler(mockReq({ method: 'POST', query: { action: 'answer' }, body: { session_id: sid, position: 1, answer: { selected: 'B' } }, headers: { authorization: `Bearer ${thiagoToken}` } }), rAns);
    assert.equal(rAns.statusCode, 200);

    const rSub = mockRes();
    await examHandler(mockReq({ method: 'POST', query: { action: 'submit' }, body: { session_id: sid }, headers: { authorization: `Bearer ${thiagoToken}` } }), rSub);
    assert.equal(rSub.statusCode, 200);
    assert.equal(rSub.body.results.length, 5);

    // Anotacoes privadas (Wellington grava, Thiago nao ve!)
    const rNoteW = mockRes();
    await studyPlanHandler(mockReq({ method: 'PUT', query: { mode: 'notes' }, body: { text: 'Nota privada Wellington', version: null }, headers: { authorization: `Bearer ${wellingtonToken}` } }), rNoteW);
    assert.equal(rNoteW.statusCode, 200);

    const rNoteT = mockRes();
    await studyPlanHandler(mockReq({ method: 'GET', query: { mode: 'notes' }, headers: { authorization: `Bearer ${thiagoToken}` } }), rNoteT);
    assert.equal(rNoteT.statusCode, 200);
    assert.equal(rNoteT.body.text, '');

    // Flashcards
    const rFc = mockRes();
    await flashcardsHandler(mockReq({ method: 'POST', query: { exam: 'DP-600' }, body: { action: 'create', front: 'Direct Lake', back: 'Delta Parquet direto do OneLake' }, headers: { authorization: `Bearer ${wellingtonToken}` } }), rFc);
    assert.equal(rFc.statusCode, 200);
    assert.equal(rFc.body.imported, 1);

    // MCP (com token administrativo)
    process.env.MCP_STUDY_TOKEN = 'test-mcp-token-with-more-than-32-characters-12345';
    const rMcp = mockRes();
    await mcpHandler(mockReq({
      method: 'POST',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_study_context', arguments: { user_id: 'wellington_test', exam: 'DP-600', limit: 5 } } },
      headers: { authorization: `Bearer ${process.env.MCP_STUDY_TOKEN}` },
    }), rMcp);
    assert.equal(rMcp.statusCode, 200);
    const payload = JSON.parse(rMcp.body.result.content[0].text);
    assert.equal(payload.rows.length, 5);
    assert.equal(payload.rows[0].answer_key, undefined);
    assert.equal(payload.rows[0].correct, undefined);
  });

  await t.test('6. Concorrencia: 20 tentativas paralelas simultaneas sem erros', async () => {
    const promises = Array.from({ length: 20 }, (_, i) => {
      const r = mockRes();
      return attemptsHandler(mockReq({
        method: 'POST',
        query: { exam: 'DP-600' },
        body: { question_id: firstQuestionId, selected_answer: i % 2 === 0 ? 'A' : 'B', response_ms: 500 + i },
        headers: { authorization: `Bearer ${wellingtonToken}` },
      }), r).then(() => r.statusCode);
    });
    const statuses = await Promise.all(promises);
    assert.ok(statuses.every(s => s === 200));
  });

  await closePool();
});
