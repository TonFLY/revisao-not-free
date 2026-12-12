'use strict';
// Motor de deduplicacao deterministica (SHA-256) compartilhado entre importacao da API e migracao.
const crypto = require('crypto');

function normText(v) {
  if (v == null) return '';
  return String(v).normalize('NFC').replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
}

function stableStringify(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(stableStringify).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(val[k])).join(',') + '}';
}

function canonicalJson(v) {
  if (v == null || v === '') return null;
  let obj = v;
  if (typeof v === 'string') {
    try { obj = JSON.parse(v); } catch { return normText(v); }
  }
  return stableStringify(obj);
}

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function extractOptions(row) {
  const opts = [];
  if (Array.isArray(row.options) && row.options.length) {
    row.options.forEach((o, i) => {
      const key = String(o.option_key || o.key || o.id || o.letter || String.fromCharCode(65 + i)).toUpperCase().trim();
      const body = o.body ?? o.text ?? o.label ?? o.value ?? '';
      if (/^[A-Z]{1,2}$/.test(key) && String(body).trim() !== '') {
        const whyFromRow = row['why_' + key.toLowerCase() + '_wrong'];
        const why = o.why_wrong ?? whyFromRow ?? null;
        opts.push({ key, body: String(body), whyWrong: why ? String(why) : null });
      }
    });
    if (opts.length) return opts;
  }
  const letters = [
    ['A', row.option_a, row.why_a_wrong],
    ['B', row.option_b, row.why_b_wrong],
    ['C', row.option_c, row.why_c_wrong],
    ['D', row.option_d, row.why_d_wrong],
    ['E', row.option_e, row.why_e_wrong],
    ['F', row.option_f, row.why_f_wrong],
  ];
  for (const [key, body, whyWrong] of letters) {
    if (body != null && String(body).trim() !== '') {
      opts.push({ key, body: String(body), whyWrong: whyWrong ? String(whyWrong) : null });
    }
  }
  const interRaw = row.interaction ?? row.interaction_json;
  if (interRaw) {
    try {
      const inter = typeof interRaw === 'string' ? JSON.parse(interRaw) : interRaw;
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
    } catch { /* ignore */ }
  }
  return opts;
}

function buildAnswerKey(row) {
  const cj = row.answer_key ?? row.correct_json ?? row.correct_payload;
  if (cj != null && cj !== '') {
    if (typeof cj === 'object') return cj;
    try { return JSON.parse(cj); } catch { return { raw: String(cj) }; }
  }
  if (row.correct != null && String(row.correct).trim() !== '') {
    return [String(row.correct).trim().toUpperCase()];
  }
  return [];
}

function fingerprintQuestion(row) {
  const stem = normText(row.question ?? row.stem);
  const qtype = normText(row.question_type || 'single_choice').toLowerCase() || 'single_choice';
  const opts = extractOptions(row);
  const normOpts = opts.map(o => normText(o.body));
  const answerKey = buildAnswerKey(row);
  const interCanon = canonicalJson(row.interaction ?? row.interaction_json);
  const ansCanon = stableStringify(answerKey);
  const caseKey = normText(row.case_id);

  const exactFp = sha256(JSON.stringify([stem, normOpts, ansCanon, qtype, interCanon, caseKey]));
  const stemOptsNoAnswerFp = sha256(JSON.stringify([stem, normOpts, qtype, interCanon, caseKey]));
  const orderInsensitiveFp = sha256(JSON.stringify([stem, [...normOpts].sort(), qtype, caseKey]));
  const stemFp = sha256(stem);

  return { exactFp, stemOptsNoAnswerFp, orderInsensitiveFp, stemFp, options: opts, answerKey, questionType: qtype };
}

function classifyLicense(sourceName) {
  const s = normText(sourceName).toLowerCase();
  if (!s) return 'unreviewed';
  if (/examtopics|certiace|udemy|dump|braindump|pass4sure|examcollection/.test(s)) return 'restricted';
  if (/microsoft learn|microsoft docs|learn\.microsoft\.com/.test(s)) return 'authorized';
  return 'unreviewed';
}

module.exports = { normText, stableStringify, canonicalJson, sha256, extractOptions, buildAnswerKey, fingerprintQuestion, classifyLicense };

