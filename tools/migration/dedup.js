'use strict';
// Motor de deduplicacao deterministica por SHA-256 para migracao e futuras importacoes.
const crypto = require('crypto');

function normText(v) {
  if (v == null) return '';
  return String(v).normalize('NFC').replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
}

function canonicalJson(v) {
  if (v == null || v === '') return null;
  let obj = v;
  if (typeof v === 'string') {
    try { obj = JSON.parse(v); } catch { return normText(v); }
  }
  return stableStringify(obj);
}

function stableStringify(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(stableStringify).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(val[k])).join(',') + '}';
}

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function extractOptions(row) {
  const opts = [];
  const letters = [
    ['A', row.option_a, row.why_a_wrong],
    ['B', row.option_b, row.why_b_wrong],
    ['C', row.option_c, row.why_c_wrong],
    ['D', row.option_d, row.why_d_wrong],
  ];
  for (const [key, body, whyWrong] of letters) {
    if (body != null && String(body).trim() !== '') {
      opts.push({ key, body: String(body), whyWrong: whyWrong ? String(whyWrong) : null });
    }
  }
  // Suporte a opcoes extras (E, F...) se presentes em interaction_json
  if (row.interaction_json) {
    try {
      const inter = typeof row.interaction_json === 'string' ? JSON.parse(row.interaction_json) : row.interaction_json;
      if (inter && Array.isArray(inter.options)) {
        const existingKeys = new Set(opts.map(o => o.key));
        for (const o of inter.options) {
          const k = String(o.key || o.id || '').toUpperCase().trim();
          const b = o.text || o.body || o.label || '';
          if (k && /^[A-Z]{1,2}$/.test(k) && !existingKeys.has(k) && String(b).trim() !== '') {
            opts.push({ key: k, body: String(b), whyWrong: o.why_wrong || null });
            existingKeys.add(k);
          }
        }
      }
    } catch { /* interaction_json nao-padrao */ }
  }
  return opts;
}

function buildAnswerKey(row) {
  if (row.correct_json != null && String(row.correct_json).trim() !== '') {
    try { return JSON.parse(row.correct_json); } catch { return { raw: String(row.correct_json) }; }
  }
  if (row.correct != null && String(row.correct).trim() !== '') {
    return [String(row.correct).trim().toUpperCase()];
  }
  return [];
}

function fingerprintQuestion(row) {
  const stem = normText(row.question);
  const qtype = normText(row.question_type || 'single_choice').toLowerCase() || 'single_choice';
  const opts = extractOptions(row);
  const normOpts = opts.map(o => normText(o.body));
  const answerKey = buildAnswerKey(row);
  const interCanon = canonicalJson(row.interaction_json);
  const ansCanon = stableStringify(answerKey);
  const caseKey = normText(row.case_id);

  const exactFp = sha256(JSON.stringify([stem, normOpts, ansCanon, qtype, interCanon, caseKey]));
  const rawExactFp = sha256(JSON.stringify([
    String(row.question || ''), opts.map(o => o.body), String(row.correct || ''),
    String(row.correct_json || ''), String(row.interaction_json || ''), String(row.case_id || '')
  ]));
  const orderInsensitiveFp = sha256(JSON.stringify([stem, [...normOpts].sort(), qtype, caseKey]));
  const stemFp = sha256(stem);
  const stemOptsNoAnswerFp = sha256(JSON.stringify([stem, normOpts, qtype, interCanon, caseKey]));

  return {
    exactFp,
    rawExactFp,
    orderInsensitiveFp,
    stemFp,
    stemOptsNoAnswerFp,
    options: opts,
    answerKey,
    questionType: qtype,
  };
}

function classifyLicense(sourceName) {
  const s = normText(sourceName).toLowerCase();
  if (!s) return 'unreviewed';
  if (/examtopics|certiace|udemy|dump|braindump|pass4sure|examcollection/.test(s)) return 'restricted';
  if (/microsoft learn|microsoft docs|learn\.microsoft\.com/.test(s)) return 'authorized';
  return 'unreviewed';
}

function explanationRichness(row) {
  return [row.explanation, row.why_correct, row.why_a_wrong, row.why_b_wrong, row.why_c_wrong, row.why_d_wrong, row.memory_rule, row.trap, row.source_url]
    .reduce((acc, v) => acc + (v ? String(v).trim().length : 0), 0);
}

/**
 * Deduplica um conjunto de linhas de dbo.dp300_questions.
 * Retorna grupos canonicos, fila de revisao manual e metricas completas.
 */
function deduplicateQuestions(rows) {
  const byExact = new Map();
  const byStemOptsNoAnswer = new Map();
  const byOrderInsensitive = new Map();
  const byStem = new Map();
  const rejected = [];

  for (const row of rows) {
    if (!row.question || normText(row.question).length < 3) {
      rejected.push({ id: row.id, reason: 'empty_stem' });
      continue;
    }
    const fp = fingerprintQuestion(row);
    const item = { row, fp, richness: explanationRichness(row) };

    if (!byExact.has(fp.exactFp)) byExact.set(fp.exactFp, []);
    byExact.get(fp.exactFp).push(item);

    if (!byStemOptsNoAnswer.has(fp.stemOptsNoAnswerFp)) byStemOptsNoAnswer.set(fp.stemOptsNoAnswerFp, []);
    byStemOptsNoAnswer.get(fp.stemOptsNoAnswerFp).push(item);

    if (!byOrderInsensitive.has(fp.orderInsensitiveFp)) byOrderInsensitive.set(fp.orderInsensitiveFp, []);
    byOrderInsensitive.get(fp.orderInsensitiveFp).push(item);

    if (!byStem.has(fp.stemFp)) byStem.set(fp.stemFp, []);
    byStem.get(fp.stemFp).push(item);
  }

  const reviewQueue = [];
  const conflictingExactFps = new Set();

  // 1. Conflitos de gabarito (mesmo enunciado + opcoes + tipo + caso, mas gabarito diferente)
  for (const [k, items] of byStemOptsNoAnswer.entries()) {
    const distinctAnswers = new Set(items.map(i => stableStringify(i.fp.answerKey)));
    if (distinctAnswers.size > 1) {
      for (const i of items) conflictingExactFps.add(i.fp.exactFp);
      reviewQueue.push({
        kind: 'answer_conflict',
        groupKey: 'ans:' + k,
        legacyIds: items.map(i => i.row.id),
        details: {
          stem_preview: normText(items[0].row.question).slice(0, 200),
          variants: items.map(i => ({ id: i.row.id, exam: i.row.exam, answer: i.fp.answerKey })),
        },
      });
    }
  }

  // 2. Ordem diferente de alternativas
  for (const [k, items] of byOrderInsensitive.entries()) {
    const distinctExact = new Set(items.map(i => i.fp.exactFp));
    if (distinctExact.size > 1) {
      const anyConflict = items.some(i => conflictingExactFps.has(i.fp.exactFp));
      if (!anyConflict) {
        reviewQueue.push({
          kind: 'option_order',
          groupKey: 'ord:' + k,
          legacyIds: items.map(i => i.row.id),
          details: { stem_preview: normText(items[0].row.question).slice(0, 200), exact_variants: distinctExact.size },
        });
      }
    }
  }

  // 3. Mesmo enunciado em estudos de caso diferentes
  for (const [k, items] of byStem.entries()) {
    const cases = new Set(items.map(i => normText(i.row.case_id)).filter(Boolean));
    if (cases.size > 1) {
      reviewQueue.push({
        kind: 'case_mismatch',
        groupKey: 'case:' + k,
        legacyIds: items.map(i => i.row.id),
        details: { cases: [...cases], stem_preview: normText(items[0].row.question).slice(0, 200) },
      });
    }
  }

  let exactDuplicates = 0;
  let formattingOnlyDuplicates = 0;
  let explanationDifferences = 0;
  const canonicalGroups = [];

  for (const [exactFp, items] of byExact.entries()) {
    // Escolhe a copia com explicacao mais rica (desempate: mais antiga / menor id)
    items.sort((a, b) => (b.richness - a.richness) || (a.row.id - b.row.id));
    const canonical = items[0];
    if (items.length > 1) {
      exactDuplicates += items.length - 1;
      const rawFps = new Set(items.map(i => i.fp.rawExactFp));
      if (rawFps.size > 1) formattingOnlyDuplicates += rawFps.size - 1;
      const expls = new Set(items.map(i => normText(i.row.explanation)).filter(Boolean));
      if (expls.size > 1) explanationDifferences++;
    }
    canonicalGroups.push({
      exactFp,
      canonical,
      members: items,
      hasAnswerConflict: conflictingExactFps.has(exactFp),
    });
  }

  const rawBytes = rows.reduce((s, r) => s + Buffer.byteLength(JSON.stringify(r), 'utf8'), 0);
  const uniqueBytes = canonicalGroups.reduce((s, g) => s + Buffer.byteLength(JSON.stringify(g.canonical.row), 'utf8'), 0);

  return {
    canonicalGroups,
    reviewQueue,
    rejected,
    stats: {
      total_original_rows: rows.length,
      total_unique_questions: canonicalGroups.length,
      exact_duplicates_merged: exactDuplicates,
      formatting_only_duplicates: formattingOnlyDuplicates,
      groups_with_different_explanations: explanationDifferences,
      potential_duplicates_option_order: reviewQueue.filter(r => r.kind === 'option_order').length,
      answer_conflicts_for_manual_review: reviewQueue.filter(r => r.kind === 'answer_conflict').length,
      case_mismatches: reviewQueue.filter(r => r.kind === 'case_mismatch').length,
      rejected_rows: rejected.length,
      estimated_raw_bytes: rawBytes,
      estimated_unique_bytes: uniqueBytes,
      estimated_storage_reduction_pct: rawBytes > 0 ? Number(((1 - uniqueBytes / rawBytes) * 100).toFixed(2)) : 0,
    },
  };
}

module.exports = {
  normText,
  canonicalJson,
  sha256,
  extractOptions,
  buildAnswerKey,
  fingerprintQuestion,
  classifyLicense,
  deduplicateQuestions,
};
