'use strict';
// Reconciliacao independente origem (SQL Server RO) vs destino (PostgreSQL).
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { connect: connectMssql } = require('./mssql-ro');

async function reconcile() {
  const keepUsers = (process.env.KEEP_USERS || 'wellington')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const src = await connectMssql(process.env.SRC_DB || 'NossaRotina');
  const pg = new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: parseInt(process.env.PGPORT || '5432', 10),
    database: process.env.PGDATABASE || 'revisao',
    user: process.env.PGUSER || 'revisao_migrator',
    password: process.env.PGPASSWORD,
  });
  await pg.connect();

  try {
    const u = keepUsers[0];
    const checks = [];
    const check = (name, srcVal, dstVal, ok = srcVal === dstVal, note = '') =>
      checks.push({ name, source: srcVal, destination: dstVal, ok, note });

    const sQ = (await src.q(`SELECT COUNT(*) AS n FROM dbo.dp300_questions WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dMap = (await pg.query(`SELECT COUNT(*)::int AS n FROM legacy_question_map`)).rows[0].n;
    const dQ = (await pg.query(`SELECT COUNT(*)::int AS n FROM questions`)).rows[0].n;
    check('questions_mapped_vs_source_in_scope', sQ, dMap, sQ === dMap, `${dQ} questoes globais unicas apos deduplicacao`);

    const sAtt = (await src.q(`SELECT COUNT(*) AS n FROM dbo.question_attempts WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dAtt = (await pg.query(`SELECT COUNT(*)::int AS n FROM question_attempts`)).rows[0].n;
    check('question_attempts', sAtt, dAtt);

    const sAttCorrect = (await src.q(`SELECT SUM(CASE WHEN is_correct=1 THEN 1 ELSE 0 END) AS n FROM dbo.question_attempts WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n || 0;
    const dAttCorrect = (await pg.query(`SELECT COUNT(*)::int AS n FROM question_attempts WHERE is_correct`)).rows[0].n;
    check('question_attempts_correct_sum', sAttCorrect, dAttCorrect);

    const sCs = (await src.q(`SELECT COUNT(*) AS n FROM dbo.case_studies WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dCs = (await pg.query(`SELECT COUNT(*)::int AS n FROM case_studies`)).rows[0].n;
    check('case_studies', sCs, dCs, dCs <= sCs && dCs > 0, 'deduplicados por SHA-256');

    const sCsa = (await src.q(`SELECT COUNT(*) AS n FROM dbo.case_study_attempts WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dCsa = (await pg.query(`SELECT COUNT(*)::int AS n FROM case_study_attempts`)).rows[0].n;
    check('case_study_attempts', sCsa, dCsa);

    const sFc = (await src.q(`SELECT COUNT(*) AS n FROM dbo.dp300_flashcards WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dFc = (await pg.query(`SELECT COUNT(*)::int AS n FROM flashcards`)).rows[0].n;
    check('flashcards', sFc, dFc);

    const sFcp = (await src.q(`SELECT COUNT(*) AS n FROM dbo.dp300_flashcard_progress WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dFcp = (await pg.query(`SELECT COUNT(*)::int AS n FROM flashcard_progress`)).rows[0].n;
    check('flashcard_progress', sFcp, dFcp);

    const sLab = (await src.q(`SELECT COUNT(*) AS n FROM dbo.dp300_lab_progress WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dLab = (await pg.query(`SELECT COUNT(*)::int AS n FROM lab_progress`)).rows[0].n;
    check('lab_progress', sLab, dLab);

    const sPlans = (await src.q(`SELECT COUNT(*) AS n FROM dbo.study_plans WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dPlans = (await pg.query(`SELECT COUNT(*)::int AS n FROM study_plans`)).rows[0].n;
    check('study_plans', sPlans, dPlans);

    const sQueues = (await src.q(`SELECT COUNT(*) AS n FROM dbo.study_daily_queues WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dQueues = (await pg.query(`SELECT COUNT(*)::int AS n FROM study_daily_queues`)).rows[0].n;
    check('study_daily_queues', sQueues, dQueues);

    const sTopics = (await src.q(`SELECT COUNT(*) AS n FROM dbo.study_daily_topics WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dTopics = (await pg.query(`SELECT COUNT(*)::int AS n FROM study_daily_topics`)).rows[0].n;
    check('study_daily_topics', sTopics, dTopics);

    const sFocus = (await src.q(`SELECT COUNT(*) AS n FROM dbo.study_ai_focus_queues WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dFocus = (await pg.query(`SELECT COUNT(*)::int AS n FROM study_ai_focus_queues`)).rows[0].n;
    check('study_ai_focus_queues', sFocus, dFocus);

    const sFb = (await src.q(`SELECT COUNT(*) AS n FROM dbo.study_learning_feedback WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dFb = (await pg.query(`SELECT COUNT(*)::int AS n FROM study_learning_feedback`)).rows[0].n;
    check('study_learning_feedback', sFb, dFb);

    const sNotes = (await src.q(`SELECT COUNT(*) AS n FROM dbo.study_notes WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dNotes = (await pg.query(`SELECT COUNT(*)::int AS n FROM study_notes`)).rows[0].n;
    check('study_notes', sNotes, dNotes);

    const sChat = (await src.q(`SELECT COUNT(*) AS n FROM dbo.study_chat_requests WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dChat = (await pg.query(`SELECT COUNT(*)::int AS n FROM study_chat_requests`)).rows[0].n;
    check('study_chat_requests', sChat, dChat);

    const sLessons = (await src.q(`SELECT COUNT(*) AS n FROM courses.Lesson`))[0].n;
    const dLessons = (await pg.query(`SELECT COUNT(*)::int AS n FROM courses.lessons`)).rows[0].n;
    check('courses.lessons', sLessons, dLessons);

    const sLp = (await src.q(`SELECT COUNT(*) AS n FROM courses.LessonProgress WHERE LOWER(LTRIM(RTRIM(user_id)))=@u`, { u }))[0].n;
    const dLp = (await pg.query(`SELECT COUNT(*)::int AS n FROM courses.lesson_progress`)).rows[0].n;
    check('courses.lesson_progress', sLp, dLp);

    const allOk = checks.every(c => c.ok);
    const out = { ok: allOk, checked_at: new Date().toISOString(), checks };
    const outDir = path.join(__dirname, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'reconcile-report.json'), JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));
    if (!allOk) process.exit(1);
  } finally {
    await src.close().catch(() => {});
    await pg.end().catch(() => {});
  }
}

if (require.main === module) reconcile();
module.exports = { reconcile };
