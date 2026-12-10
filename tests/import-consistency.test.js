'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const path = require('path');

// Stub 'pg' so unit tests run even without local node_modules installed.
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'pg') return { Pool: class {} };
  return origLoad.apply(this, arguments);
};

const db = require('../lib/db');
const { normalizeCapturedQuestion } = require('../lib/question-format');

let activeMockClient = null;
db.withTransaction = async (fn) => fn(activeMockClient);

function createInMemoryPgState() {
  let seq = 1;
  const state = {
    certifications: new Map([['DP-800', 1]]),
    domains: new Map(),
    topics: new Map(),
    questions: new Map(),       // id -> { id, status, origin, license_status, current_version_id }
    versions: new Map(),        // id -> { id, question_id, fingerprint, question_type, stem, answer_key }
    options: [],
    certLinks: new Set(),       // `${qid}:${certId}`
    reviewQueue: new Set(),
    auditLogs: [],
  };

  function normStemSql(s) {
    return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  const client = {
    async query(sql, params = []) {
      const q = sql.replace(/\s+/g, ' ').trim();

      if (q.startsWith('SELECT id FROM certifications')) {
        const id = state.certifications.get(params[0]);
        return id ? { rows: [{ id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (q.startsWith('INSERT INTO certifications')) {
        if (!state.certifications.has(params[0])) state.certifications.set(params[0], seq++);
        return { rows: [], rowCount: 1 };
      }
      if (q.startsWith('SELECT id FROM certification_domains')) {
        const id = state.domains.get(`${params[0]}:${params[1]}`);
        return id ? { rows: [{ id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (q.startsWith('INSERT INTO certification_domains')) {
        const k = `${params[0]}:${params[1]}`;
        if (!state.domains.has(k)) state.domains.set(k, seq++);
        return { rows: [], rowCount: 1 };
      }
      if (q.startsWith('SELECT id FROM topics')) {
        const id = state.topics.get(`${params[0]}:${params[1]}`);
        return id ? { rows: [{ id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (q.startsWith('INSERT INTO topics')) {
        const k = `${params[0]}:${params[1]}`;
        if (!state.topics.has(k)) state.topics.set(k, seq++);
        return { rows: [], rowCount: 1 };
      }

      // Pre-fetch fingerprints joined with questions
      if (q.includes('FROM question_versions qv JOIN questions q ON q.id = qv.question_id WHERE qv.fingerprint = ANY')) {
        const fpSet = new Set(params[0] || []);
        const rows = [];
        for (const v of state.versions.values()) {
          if (!fpSet.has(v.fingerprint)) continue;
          const quest = state.questions.get(v.question_id);
          rows.push({
            fingerprint: v.fingerprint,
            question_id: v.question_id,
            version_id: v.id,
            status: quest.status,
            current_version_id: quest.current_version_id,
          });
        }
        rows.sort((a, b) => {
          const pubDiff = Number(b.status === 'published') - Number(a.status === 'published');
          if (pubDiff) return pubDiff;
          const curDiff = Number(b.current_version_id === b.version_id) - Number(a.current_version_id === a.version_id);
          if (curDiff) return curDiff;
          return b.version_id - a.version_id;
        });
        return { rows, rowCount: rows.length };
      }

      // Active sameStem check (only published + current_version_id)
      if (q.includes('FROM question_versions qv JOIN questions q ON q.id = qv.question_id AND q.current_version_id = qv.id AND q.status = \'published\'')) {
        const targetStem = normStemSql(params[0]);
        const targetType = params[1];
        const excludeQid = params.length >= 3 ? Number(params[2]) : null;
        const rows = [];
        for (const v of state.versions.values()) {
          const quest = state.questions.get(v.question_id);
          if (!quest || quest.status !== 'published' || quest.current_version_id !== v.id) continue;
          if (excludeQid != null && quest.id === excludeQid) continue;
          if (v.question_type === targetType && normStemSql(v.stem) === targetStem) {
            rows.push({ question_id: v.question_id, version_id: v.id, answer_key: v.answer_key });
          }
        }
        return { rows: rows.slice(0, 5), rowCount: Math.min(rows.length, 5) };
      }

      if (q.startsWith('SELECT option_key, body FROM question_options WHERE version_id = $1')) {
        const vid = Number(params[0]);
        const rows = state.options
          .filter(o => o.version_id === vid)
          .sort((a, b) => a.position - b.position)
          .map(o => ({ option_key: o.option_key, body: o.body }));
        return { rows, rowCount: rows.length };
      }

      if (q.startsWith('UPDATE questions SET status = \'published\'')) {
        const qid = Number(params[0]);
        const vid = Number(params[1]);
        const quest = state.questions.get(qid);
        if (quest && quest.status !== 'published') {
          quest.status = 'published';
          if (!quest.current_version_id) quest.current_version_id = vid;
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (q.startsWith('INSERT INTO questions(')) {
        const id = seq++;
        state.questions.set(id, {
          id,
          status: params[0],
          origin: params[1],
          license_status: params[2],
          current_version_id: null,
        });
        return { rows: [{ id }], rowCount: 1 };
      }

      if (q.startsWith('INSERT INTO question_versions(')) {
        const id = seq++;
        state.versions.set(id, {
          id,
          question_id: Number(params[0]),
          fingerprint: params[1],
          question_type: params[2],
          stem: params[3],
          interaction: params[4] ? JSON.parse(params[4]) : null,
          answer_key: JSON.parse(params[5]),
        });
        return { rows: [{ id }], rowCount: 1 };
      }

      if (q.startsWith('UPDATE questions SET current_version_id =')) {
        const quest = state.questions.get(Number(params[1]));
        if (quest) quest.current_version_id = Number(params[0]);
        return { rows: [], rowCount: 1 };
      }

      if (q.includes('INSERT INTO question_options') && q.includes('FROM UNNEST')) {
        const vid = Number(params[0]);
        const [keys, positions, bodies, whyWrongs] = [params[1], params[2], params[3], params[4]];
        for (let i = 0; i < keys.length; i++) {
          state.options.push({ version_id: vid, option_key: keys[i], position: positions[i], body: bodies[i], why_wrong: whyWrongs[i] });
        }
        return { rows: [], rowCount: keys.length };
      }

      if (q.startsWith('INSERT INTO question_certifications')) {
        state.certLinks.add(`${params[0]}:${params[1]}`);
        return { rows: [], rowCount: 1 };
      }

      if (q.startsWith('INSERT INTO dedup_review_queue')) {
        state.reviewQueue.add(params[0]);
        return { rows: [], rowCount: 1 };
      }

      if (q.startsWith('INSERT INTO audit_logs')) {
        state.auditLogs.push(JSON.parse(params[1]));
        return { rows: [], rowCount: 1 };
      }

      throw new Error(`Unhandled SQL in mock: ${q}`);
    },
  };

  return { state, client };
}

function makeQuestions(count, exam = 'DP-800') {
  return Array.from({ length: count }, (_, i) => normalizeCapturedQuestion({
    exam,
    question_type: 'single_choice',
    question: `Questão DP-800 #${i + 1}: Qual recurso do Azure SQL Database resolve o cenário ${i + 1}?`,
    option_a: `Alternativa A (${i + 1})`,
    option_b: `Alternativa B (${i + 1})`,
    option_c: `Alternativa C (${i + 1})`,
    option_d: `Alternativa D (${i + 1})`,
    correct: 'A',
    topic: `Tópico ${(i % 5) + 1}`,
    domain_code: `D${(i % 3) + 1}`,
    origin: 'import',
  }));
}

test('importQuestions: consistencia em lotes de 25, soft-delete (retired) + reimportacao e conflitos ativos', async () => {
  const { state, client } = createInMemoryPgState();
  activeMockClient = client;
  db.clearCertCache();

  const { importQuestions } = require('../lib/repositories/questions');
  const all188 = makeQuestions(188, 'DP-800');

  // 1) Importa parcialmente 88 questoes (simulando carga interrompida)
  const partial = await importQuestions({ actorUserId: 1, defaultExam: 'DP-800', items: all188.slice(100) });
  assert.equal(partial.inserted, 88);
  assert.equal(partial.published, 88);
  assert.equal(partial.reactivated, 0);

  // 2) Usuario "deleta tudo" (soft-retire: status = 'retired')
  for (const q of state.questions.values()) q.status = 'retired';
  const activeAfterDelete = [...state.questions.values()].filter(q => q.status === 'published').length;
  assert.equal(activeAfterDelete, 0);

  // 3) Reimporta todas as 188 em lotes de 25 -> 100 novas + 88 reativadas = 188 publicadas!
  let totIns = 0, totReact = 0, totReused = 0, totPub = 0, totConf = 0;
  for (let i = 0; i < all188.length; i += 25) {
    const r = await importQuestions({ actorUserId: 1, defaultExam: 'DP-800', items: all188.slice(i, i + 25) });
    totIns += r.inserted;
    totReact += r.reactivated;
    totReused += r.reused_existing;
    totPub += r.published;
    totConf += r.conflicts;
    assert.equal(r.published + r.conflicts + r.rejected, r.received);
  }
  assert.equal(totIns, 100);
  assert.equal(totReact, 88);
  assert.equal(totReused, 0);
  assert.equal(totPub, 188);
  assert.equal(totConf, 0);
  assert.equal([...state.questions.values()].filter(q => q.status === 'published').length, 188);

  // 4) Reimportar novamente com todas ativas -> 0 inseridas, 0 reativadas, 188 reutilizadas, 188 publicadas
  const rIdem = await importQuestions({ actorUserId: 1, defaultExam: 'DP-800', items: all188.slice(0, 25) });
  assert.equal(rIdem.inserted, 0);
  assert.equal(rIdem.reactivated, 0);
  assert.equal(rIdem.reused_existing, 25);
  assert.equal(rIdem.published, 25);

  // 5) Conflito de gabarito contra questao ATIVA -> vai para review (conflicts=1, published=0)
  const conflictQ = normalizeCapturedQuestion({ ...all188[0], correct: 'B' });
  const rConf = await importQuestions({ actorUserId: 1, defaultExam: 'DP-800', items: [conflictQ] });
  assert.equal(rConf.conflicts, 1);
  assert.equal(rConf.published, 0);
  const reviewQid = rConf.question_ids[0];
  assert.equal(state.questions.get(reviewQid).status, 'review');

  // 6) Aposenta a questao original (published -> retired) e reimporta a versao corrigida (que estava em review)
  //    -> promove automaticamente de review para published (reactivated=1, conflicts=0)
  const origQid = [...state.questions.values()].find(q => q.id !== reviewQid && state.versions.get(q.current_version_id).stem === all188[0].question).id;
  state.questions.get(origQid).status = 'retired';
  const rPromoted = await importQuestions({ actorUserId: 1, defaultExam: 'DP-800', items: [conflictQ] });
  assert.equal(rPromoted.reactivated, 1);
  assert.equal(rPromoted.published, 1);
  assert.equal(rPromoted.conflicts, 0);
  assert.equal(state.questions.get(reviewQid).status, 'published');

  // 7) Aposentar uma questao e importar nova versao com gabarito diferente NAO gera falso conflito
  state.questions.get(reviewQid).status = 'retired';
  const fixedQ = normalizeCapturedQuestion({ ...all188[0], correct: 'C' });
  const rFixed = await importQuestions({ actorUserId: 1, defaultExam: 'DP-800', items: [fixedQ] });
  assert.equal(rFixed.inserted, 1);
  assert.equal(rFixed.published, 1);
  assert.equal(rFixed.conflicts, 0);
  assert.equal(state.questions.get(rFixed.question_ids[0]).status, 'published');
});

test('alternativas A-F: preserva options em interaction com source/attachments, hidrata registros antigos e evita duplicata na reimportacao', async () => {
  const { state, client } = createInMemoryPgState();
  state.certifications.set('DP-600', 2);
  activeMockClient = client;
  db.clearCertCache();

  const { importQuestions } = require('../lib/repositories/questions');
  const studyChatDomain = require('../lib/study-chat-domain');

  // Questao DP-600 estilo q0021 (6 opcoes A-F + interaction.source ja presente!)
  const q6Raw = {
    id: 'dp600-q0021',
    exam: 'DP-600',
    question_number: 21,
    question: 'Workspace1 usa uma capacidade Fabric. Quais tres acoes no Fabric Admin portal fazem parte da configuracao?',
    options: [
      { id: 'A', text: 'Habilitar Allow XMLA Endpoints.' },
      { id: 'B', text: 'Habilitar guest users.' },
      { id: 'C', text: 'Habilitar edit data model.' },
      { id: 'D', text: 'Definir XMLA Endpoint como Read Write.' },
      { id: 'E', text: 'Habilitar Users can create Fabric items.' },
      { id: 'F', text: 'Habilitar Publish to Web.' },
    ],
    correct_answers: ['A', 'D', 'E'],
    question_type: 'multi_select',
    origin: 'real',
    domain_code: 'maintain-analytics',
    topic: 'Maintain the analytics development lifecycle',
    interaction: {
      source: { id: 'dp600-q0021', question_number: 21, page_start: 68, page_end: 70 },
    },
  };

  // 1) normalizeCapturedQuestion deve manter interaction.source E popular interaction.options com A..F
  const norm = normalizeCapturedQuestion(q6Raw);
  assert.equal(norm.interaction.options.length, 6);
  assert.deepEqual(norm.interaction.options.map(o => o.id), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.equal(norm.interaction.source.page_start, 68);
  assert.equal(norm.option_e, 'Habilitar Users can create Fabric items.');
  assert.equal(norm.option_f, 'Habilitar Publish to Web.');

  // 2) Importa e verifica persistencia de todas as 6 opcoes + interaction.options
  const r1 = await importQuestions({ actorUserId: 1, defaultExam: 'DP-600', items: [norm] });
  assert.equal(r1.inserted, 1);
  assert.equal(r1.published, 1);
  const qid = r1.question_ids[0];
  const savedVer = [...state.versions.values()].find(v => v.question_id === qid);
  assert.equal(savedVer.interaction.options.length, 6);
  const savedOpts = state.options.filter(o => o.version_id === savedVer.id);
  assert.deepEqual(savedOpts.map(o => o.option_key), ['A', 'B', 'C', 'D', 'E', 'F']);

  // 3) Simula registro legado salvo antes do fix (fingerprint diferente, sem interaction.options) e reimporta -> NAO duplica!
  savedVer.fingerprint = '0'.repeat(64);
  savedVer.interaction = { source: { id: 'dp600-q0021' } };
  const rReimport = await importQuestions({ actorUserId: 1, defaultExam: 'DP-600', items: [norm] });
  assert.equal(rReimport.inserted, 0);
  assert.equal(rReimport.reused_existing, 1);
  assert.equal(rReimport.published, 1);
  assert.equal(state.questions.size, 1);

  // 4) StudyChat context deve enxergar todas as 6 alternativas mesmo quando options vem no formato { key, body } do PG sem interaction.options
  const chatCtxJson = studyChatDomain.context(
    {
      question: q6Raw.question,
      question_type: 'multi_select',
      option_a: q6Raw.options[0].text,
      option_b: q6Raw.options[1].text,
      option_c: q6Raw.options[2].text,
      option_d: q6Raw.options[3].text,
      options: savedOpts.map(o => ({ key: o.option_key, body: o.body })),
      interaction: { source: { id: 'dp600-q0021' } },
    },
    { exam: 'DP-600', revealed: false },
    null
  );
  const chatCtx = JSON.parse(chatCtxJson);
  assert.deepEqual(chatCtx.options.map(o => o.id), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.equal(chatCtx.options[4].text, 'Habilitar Users can create Fabric items.');
  assert.equal(chatCtx.options[5].text, 'Habilitar Publish to Web.');
});
