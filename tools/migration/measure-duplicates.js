'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { connect } = require('./mssql-ro');

const norm = (s) => String(s == null ? '' : s).normalize('NFC').replace(/\s+/g, ' ').trim();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

(async () => {
  const c = await connect(process.env.SRC_DB);
  const rows = await c.q(`SELECT id, user_id, exam, question, option_a, option_b, option_c, option_d, correct, question_type, origin,
    interaction_json, correct_json, case_id, source_name, status, created_at FROM dbo.dp300_questions`);
  const perUser = await c.q(`SELECT user_id, exam, COUNT(*) AS n FROM dbo.dp300_questions GROUP BY user_id, exam ORDER BY n DESC`);
  const origins = await c.q(`SELECT origin, question_type, COUNT(*) AS n FROM dbo.dp300_questions GROUP BY origin, question_type`);
  const sources = await c.q(`SELECT TOP 25 source_name, COUNT(*) AS n FROM dbo.dp300_questions GROUP BY source_name ORDER BY n DESC`);
  const attempts = await c.q(`SELECT COUNT(*) AS total, COUNT(DISTINCT user_id) AS users FROM dbo.question_attempts`);
  const orphanAttempts = await c.q(`SELECT COUNT(*) AS n FROM dbo.question_attempts a WHERE NOT EXISTS (SELECT 1 FROM dbo.dp300_questions q WHERE q.id=a.question_id)`);
  const crossUserAttempts = await c.q(`SELECT COUNT(*) AS n FROM dbo.question_attempts a JOIN dbo.dp300_questions q ON q.id=a.question_id WHERE q.user_id<>a.user_id OR q.exam<>a.exam`);
  const sessionCols = await c.q(`SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME IN ('exam_sessions','exam_session_questions','study_daily_queues','study_ai_focus_queues','study_learning_feedback','mcp_user_map','udemy_clean_questions','dp600_classification_backup','study_notes') ORDER BY TABLE_NAME, ORDINAL_POSITION`);

  // fingerprints
  const full = new Map(), content = new Map(), stemOnly = new Map();
  for (const r of rows) {
    const opts = [r.option_a, r.option_b, r.option_c, r.option_d].map(norm);
    const stem = norm(r.question);
    const f = sha(JSON.stringify([stem, opts, norm(r.correct), r.question_type, norm(r.interaction_json), norm(r.correct_json), norm(r.case_id)]));
    const sortedOpts = sha(JSON.stringify([stem, [...opts].sort(), r.question_type]));
    r.fp = f;
    (full.get(f) || full.set(f, []).get(f)).push(r);
    (stemOnly.get(sha(stem)) || stemOnly.set(sha(stem), []).get(sha(stem))).push(r);
    (content.get(sortedOpts) || content.set(sortedOpts, []).get(sortedOpts)).push(r);
  }
  let conflicts = 0, similarDiffAnswer = 0;
  for (const g of stemOnly.values()) {
    const keys = new Set(g.map((x) => x.fp));
    if (keys.size > 1) {
      const sameOptsDiffAnswer = new Set(g.map((x) => norm(x.correct))).size > 1;
      if (sameOptsDiffAnswer) conflicts++; else similarDiffAnswer++;
    }
  }
  const sum = {
    rows_total: rows.length,
    unique_exact_fingerprints: full.size,
    duplicate_rows_removed_if_merged: rows.length - full.size,
    unique_stems: stemOnly.size,
    groups_same_stem_diff_content: similarDiffAnswer,
    groups_same_stem_conflicting_correct: conflicts,
    unique_when_option_order_ignored: content.size,
    users_exams: perUser, origins, top_sources: sources, attempts, orphanAttempts, crossUserAttempts,
  };
  console.log(JSON.stringify(sum, null, 1));
  const dir = path.join(__dirname, 'out');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'schema-cols.json'), JSON.stringify(sessionCols));
  fs.writeFileSync(path.join(dir, 'dup-summary.json'), JSON.stringify(sum, null, 2));
  await c.close();
})().catch((e) => { console.error('ERRO:', e.code || '', e.message); process.exit(1); });
