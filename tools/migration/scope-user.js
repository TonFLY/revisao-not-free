'use strict';
const { connect } = require('./mssql-ro');
(async () => {
  const c = await connect(process.env.SRC_DB);
  const u = process.env.KEEP_USER || 'wellington';
  const p = { u };
  const out = {};
  out.questions = await c.q(`SELECT exam, origin, COUNT(*) AS n FROM dbo.dp300_questions WHERE user_id=@u GROUP BY exam, origin ORDER BY exam, origin`, p);
  for (const t of ['question_attempts','exam_sessions','dp300_flashcards','dp300_flashcard_progress','dp300_lab_progress','case_studies','case_study_attempts','study_plans','study_daily_queues','study_daily_topics','study_ai_focus_queues','study_learning_feedback','study_notes','study_chat_requests','courses.LessonProgress','courses.ModuleProgress']) {
    try { out[t] = (await c.q(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id=@u`, p))[0].n; } catch (e) { out[t] = 'ERR ' + e.message.slice(0, 60); }
  }
  out.mcp_user_map = await c.q(`SELECT COUNT(*) AS n FROM dbo.mcp_user_map`);
  out.comments_authors = await c.q(`SELECT author_name, COUNT(*) AS n FROM dbo.question_option_comments GROUP BY author_name`);
  console.log(JSON.stringify(out, null, 1));
  await c.close();
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
