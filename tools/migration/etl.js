'use strict';
// ETL idempotente SQL Server (somente leitura) -> PostgreSQL normalizado.
// Credenciais exclusivamente via variaveis de ambiente (SRC_* e PG*).
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { Client } = require('pg');
const { connect: connectMssql } = require('./mssql-ro');
const { normText, sha256, deduplicateQuestions, classifyLicense } = require('./dedup');

const SOURCE_SYSTEM = 'mssql:NossaRotina';
const ALLOWED_QTYPES = new Set(['single_choice','multi_select','hotspot_dropdown','build_list','drag_drop','hot_area','yes_no_matrix']);
const ALLOWED_ORIGINS = new Set(['legacy','real','ai','import','editorial']);
const CERT_NAMES = {
  'DP-300': 'Administering Microsoft Azure SQL Solutions',
  'DP-600': 'Implementing Analytics Solutions Using Microsoft Fabric',
  'DP-700': 'Implementing Data Engineering Solutions Using Microsoft Fabric',
  'DP-800': 'Microsoft Fabric / Azure SQL (DP-800)',
};

function normDifficulty(v) {
  const s = normText(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (s === 'facil' || s === 'easy') return 'facil';
  if (s === 'dificil' || s === 'hard') return 'dificil';
  return 'medio';
}

function normQType(v) {
  const s = normText(v).toLowerCase();
  return ALLOWED_QTYPES.has(s) ? s : 'single_choice';
}

function normOrigin(v) {
  const s = normText(v).toLowerCase();
  return ALLOWED_ORIGINS.has(s) ? s : 'legacy';
}

function safeJson(v, fallback = null) {
  if (v == null || v === '') return fallback;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

function cleanHandle(v) {
  return String(v || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 100) || 'default';
}

function gitSha() {
  try { return execSync('git rev-parse --short HEAD', { cwd: path.join(__dirname, '..', '..') }).toString().trim(); }
  catch { return null; }
}

async function runEtl() {
  const keepUsers = (process.env.KEEP_USERS || 'wellington')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const keepSet = new Set(keepUsers);
  const snapshotAt = new Date().toISOString();

  const src = await connectMssql(process.env.SRC_DB || 'NossaRotina');
  const pg = new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: parseInt(process.env.PGPORT || '5432', 10),
    database: process.env.PGDATABASE || 'revisao',
    user: process.env.PGUSER || 'revisao_migrator',
    password: process.env.PGPASSWORD,
  });
  await pg.connect();

  let runId = null;
  const metrics = { keep_users: keepUsers, counts: {}, warnings: [] };

  try {
    const runRes = await pg.query(
      `INSERT INTO migration_runs(source_system, source_snapshot_at, git_sha, params)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [SOURCE_SYSTEM, snapshotAt, gitSha(), JSON.stringify({ keep_users: keepUsers })]
    );
    runId = runRes.rows[0].id;

    // 1. Extracao somente-leitura do SQL Server
    const allQuestions = await src.q(`
      SELECT id, user_id, exam, question, option_a, option_b, option_c, option_d, correct,
             explanation, why_correct, why_a_wrong, why_b_wrong, why_c_wrong, why_d_wrong,
             exam_keyword, memory_rule, trap, source_name, source_url, verified,
             topic, difficulty, status, created_at, updated_at, last_reviewed,
             question_type, origin, domain_code, interaction_json, correct_json,
             case_id, case_json, points, realism_level
      FROM dbo.dp300_questions ORDER BY id
    `);
    const scopedQuestions = allQuestions.filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    metrics.counts.source_questions_total = allQuestions.length;
    metrics.counts.source_questions_in_scope = scopedQuestions.length;

    const allAttempts = await src.q(`
      SELECT attempt_id, question_id, user_id, exam, selected_answer, correct_answer,
             selected_json, correct_json, question_type, is_correct, points_earned,
             points_max, study_mode, session_id, response_ms, answered_at
      FROM dbo.question_attempts ORDER BY attempt_id
    `);
    const scopedAttempts = allAttempts.filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));

    const allCaseStudies = await src.q(`SELECT user_id, exam, case_id, title, document, question_count, created_at FROM dbo.case_studies`);
    const scopedCaseStudies = allCaseStudies.filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));

    const allCaseAttempts = await src.q(`SELECT user_id, exam, case_id, attempt_id, question_id, selected_json, is_correct, answered_at FROM dbo.case_study_attempts`);
    const scopedCaseAttempts = allCaseAttempts.filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));

    const allExamSessions = await src.q(`SELECT * FROM dbo.exam_sessions`);
    const scopedExamSessions = allExamSessions.filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const scopedSessionIds = new Set(scopedExamSessions.map(s => String(s.session_id).toLowerCase()));
    const allExamSessionQs = await src.q(`SELECT * FROM dbo.exam_session_questions`);
    const scopedExamSessionQs = allExamSessionQs.filter(q => scopedSessionIds.has(String(q.session_id).toLowerCase()));

    const studyPlans = (await src.q(`SELECT * FROM dbo.study_plans`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const dailyQueues = (await src.q(`SELECT * FROM dbo.study_daily_queues`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const dailyTopics = (await src.q(`SELECT * FROM dbo.study_daily_topics`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const aiFocusQueues = (await src.q(`SELECT * FROM dbo.study_ai_focus_queues`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const feedbackRows = (await src.q(`SELECT * FROM dbo.study_learning_feedback`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const notesRows = (await src.q(`SELECT user_id, note_text FROM dbo.study_notes`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const chatRows = (await src.q(`SELECT * FROM dbo.study_chat_requests`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const flashcards = (await src.q(`SELECT * FROM dbo.dp300_flashcards`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const flashcardProgress = (await src.q(`SELECT * FROM dbo.dp300_flashcard_progress`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const labProgress = (await src.q(`SELECT * FROM dbo.dp300_lab_progress`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const mcpUserMap = (await src.q(`SELECT * FROM dbo.mcp_user_map`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));

    const coursesRows = await src.q(`SELECT * FROM courses.Course`);
    const tracksRows = await src.q(`SELECT * FROM courses.Track`);
    const modulesRows = await src.q(`SELECT * FROM courses.Module`);
    const lessonsRows = await src.q(`SELECT * FROM courses.Lesson`);
    const materialsRows = await src.q(`SELECT * FROM courses.Material`);
    const lessonProgRows = (await src.q(`SELECT * FROM courses.LessonProgress`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));
    const moduleProgRows = (await src.q(`SELECT * FROM courses.ModuleProgress`)).filter(r => keepSet.has(String(r.user_id || '').trim().toLowerCase()));

    // 2. Deduplicacao das questoes no escopo (e tambem estatisticas globais para relatorio)
    const fullDedup = deduplicateQuestions(allQuestions);
    const dedup = deduplicateQuestions(scopedQuestions);
    metrics.dedup_in_scope = dedup.stats;
    metrics.dedup_full_source = fullDedup.stats;

    // 3. Carga transacional idempotente no PostgreSQL
    await pg.query('BEGIN');

    // 3a. Certificacoes
    const certMap = new Map();
    const examsFound = new Set([
      ...Object.keys(CERT_NAMES),
      ...scopedQuestions.map(r => String(r.exam || 'DP-300').trim().toUpperCase()),
      ...studyPlans.map(r => String(r.exam || 'DP-300').trim().toUpperCase()),
      ...scopedCaseStudies.map(r => String(r.exam || 'DP-300').trim().toUpperCase()),
    ]);
    for (const code of examsFound) {
      if (!/^[A-Z]{2,4}-[0-9]{3}$/.test(code)) continue;
      const r = await pg.query(
        `INSERT INTO certifications(code, name) VALUES ($1, $2)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        [code, CERT_NAMES[code] || code]
      );
      certMap.set(code, r.rows[0].id);
    }

    // 3b. Usuarios + roles
    const userMap = new Map();
    const roleRows = (await pg.query('SELECT id, code FROM roles')).rows;
    const roleIdByCode = new Map(roleRows.map(r => [r.code, r.id]));
    for (const h of keepUsers) {
      const handle = cleanHandle(h);
      const disp = handle.charAt(0).toUpperCase() + handle.slice(1);
      const r = await pg.query(
        `INSERT INTO users(handle, display_name) VALUES ($1, $2)
         ON CONFLICT (lower(handle)) DO UPDATE SET display_name = users.display_name RETURNING id`,
        [handle, disp]
      );
      const uid = r.rows[0].id;
      userMap.set(handle, uid);
      for (const rc of (handle === 'wellington' ? ['student', 'admin'] : ['student'])) {
        await pg.query(
          `INSERT INTO user_roles(user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [uid, roleIdByCode.get(rc)]
        );
      }
    }

    // 3c. Conceder user_certifications para os exames do usuario (idempotente)
    const userExams = new Set(scopedQuestions.map(r => `${cleanHandle(r.user_id)}|${String(r.exam || 'DP-300').trim().toUpperCase()}`));
    for (const pair of userExams) {
      const [h, code] = pair.split('|');
      const uid = userMap.get(h);
      const cid = certMap.get(code);
      if (!uid || !cid) continue;
      const exists = await pg.query(
        `SELECT 1 FROM user_certifications WHERE user_id=$1 AND certification_id=$2 AND source='legacy' LIMIT 1`,
        [uid, cid]
      );
      if (exists.rowCount === 0) {
        await pg.query(
          `INSERT INTO user_certifications(user_id, certification_id, source) VALUES ($1, $2, 'legacy')`,
          [uid, cid]
        );
      }
    }

    // 3d. Case studies globais deduplicados
    const caseStudyMap = new Map(); // legacy_case_key -> case_studies.id
    for (const cs of scopedCaseStudies) {
      const cid = certMap.get(String(cs.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      const doc = safeJson(cs.document, { raw: String(cs.document || '') });
      const fp = sha256(JSON.stringify(doc));
      const r = await pg.query(
        `INSERT INTO case_studies(certification_id, fingerprint, legacy_case_key, title, document, status, created_at)
         VALUES ($1, $2, $3, $4, $5, 'published', COALESCE($6, now()))
         ON CONFLICT (fingerprint) DO UPDATE SET title = case_studies.title RETURNING id`,
        [cid, fp, cs.case_id, cs.title, JSON.stringify(doc), cs.created_at]
      );
      caseStudyMap.set(String(cs.case_id), r.rows[0].id);
    }

    // Helpers de topic / domain
    const topicCache = new Map();
    async function getTopicId(certId, name) {
      const clean = normText(name);
      if (!clean) return null;
      const key = `${certId}|${clean}`;
      if (topicCache.has(key)) return topicCache.get(key);
      const r = await pg.query(
        `INSERT INTO topics(certification_id, name) VALUES ($1, $2)
         ON CONFLICT (certification_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        [certId, clean]
      );
      topicCache.set(key, r.rows[0].id);
      return r.rows[0].id;
    }

    const domainCache = new Map();
    async function getDomainId(certId, code) {
      const clean = normText(code);
      if (!clean) return null;
      const key = `${certId}|${clean}`;
      if (domainCache.has(key)) return domainCache.get(key);
      const r = await pg.query(
        `INSERT INTO certification_domains(certification_id, code, name) VALUES ($1, $2, $2)
         ON CONFLICT (certification_id, code) DO UPDATE SET code = EXCLUDED.code RETURNING id`,
        [certId, clean]
      );
      domainCache.set(key, r.rows[0].id);
      return r.rows[0].id;
    }

    // 3e. Fila de revisao manual de deduplicacao (idempotente)
    for (const rq of dedup.reviewQueue) {
      await pg.query(
        `INSERT INTO dedup_review_queue(kind, group_key, legacy_ids, details)
         VALUES ($1, $2, $3, $4) ON CONFLICT (group_key) DO NOTHING`,
        [rq.kind, rq.groupKey, rq.legacyIds, JSON.stringify(rq.details)]
      );
    }

    // 3f. Questoes globais + versoes + alternativas + legacy_question_map (idempotente)
    const legacyMap = new Map(); // legacy_id -> { questionId, versionId }
    const existingMappings = await pg.query(
      `SELECT legacy_id, question_id, question_version_id FROM legacy_question_map WHERE source_system=$1 AND question_id IS NOT NULL`,
      [SOURCE_SYSTEM]
    );
    for (const m of existingMappings.rows) {
      legacyMap.set(Number(m.legacy_id), { questionId: Number(m.question_id), versionId: Number(m.question_version_id) });
    }

    // Mapa rapido de fingerprint ja inserido no banco
    const fpExisting = new Map(
      (await pg.query(`SELECT fingerprint, question_id, id AS version_id FROM question_versions`)).rows
        .map(r => [r.fingerprint, { questionId: Number(r.question_id), versionId: Number(r.version_id) }])
    );

    let insertedQuestions = 0;
    for (const group of dedup.canonicalGroups) {
      const { canonical, members, exactFp, hasAnswerConflict } = group;
      const r = canonical.row;
      const certId = certMap.get(String(r.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      const topicId = await getTopicId(certId, r.topic);
      const domainId = await getDomainId(certId, r.domain_code);
      const caseStudyId = r.case_id ? (caseStudyMap.get(String(r.case_id)) || null) : null;

      let qid, vid;
      if (fpExisting.has(exactFp)) {
        ({ questionId: qid, versionId: vid } = fpExisting.get(exactFp));
      } else {
        const qRes = await pg.query(
          `INSERT INTO questions(status, origin, license_status, created_at, updated_at)
           VALUES ($1, $2, $3, COALESCE($4, now()), COALESCE($5, now())) RETURNING id`,
          [hasAnswerConflict ? 'review' : 'published', normOrigin(r.origin), classifyLicense(r.source_name), r.created_at, r.updated_at]
        );
        qid = Number(qRes.rows[0].id);

        const interObj = safeJson(r.interaction_json, null);
        const pts = Number.isFinite(Number(r.points)) && Number(r.points) >= 0 ? Number(r.points) : 1;
        const realism = Math.min(5, Math.max(1, parseInt(r.realism_level, 10) || 1));

        const vRes = await pg.query(
          `INSERT INTO question_versions(
             question_id, version_no, fingerprint, question_type, stem, interaction, answer_key,
             points, realism_level, difficulty, topic_id, domain_id, case_study_id,
             explanation, why_correct, exam_keyword, memory_rule, trap, source_name, source_url, verified, created_at
           ) VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, COALESCE($21, now()))
           RETURNING id`,
          [
            qid, exactFp, canonical.fp.questionType, String(r.question),
            interObj ? JSON.stringify(interObj) : null, JSON.stringify(canonical.fp.answerKey),
            pts, realism, normDifficulty(r.difficulty), topicId, domainId, caseStudyId,
            r.explanation || null, r.why_correct || null, r.exam_keyword || null,
            r.memory_rule || null, r.trap || null, r.source_name || null, r.source_url || null,
            Boolean(r.verified), r.created_at,
          ]
        );
        vid = Number(vRes.rows[0].id);
        await pg.query(`UPDATE questions SET current_version_id = $1 WHERE id = $2`, [vid, qid]);

        for (let idx = 0; idx < canonical.fp.options.length; idx++) {
          const opt = canonical.fp.options[idx];
          await pg.query(
            `INSERT INTO question_options(version_id, option_key, position, body, why_wrong)
             VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
            [vid, opt.key, idx, opt.body, opt.whyWrong]
          );
        }
        fpExisting.set(exactFp, { questionId: qid, versionId: vid });
        insertedQuestions++;
      }

      // Vincula todas as certificacoes dos membros e grava legacy_question_map
      for (const m of members) {
        const mr = m.row;
        const mCertId = certMap.get(String(mr.exam || 'DP-300').trim().toUpperCase()) || certId;
        const mDomainId = await getDomainId(mCertId, mr.domain_code);
        await pg.query(
          `INSERT INTO question_certifications(question_id, certification_id, domain_id)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [qid, mCertId, mDomainId]
        );
        const mUid = userMap.get(cleanHandle(mr.user_id)) || null;
        const resultLabel = hasAnswerConflict ? 'conflict_review' : (mr.id === r.id ? 'mapped' : 'merged_duplicate');
        await pg.query(
          `INSERT INTO legacy_question_map(
             source_system, legacy_id, legacy_user, legacy_exam, user_id, certification_id,
             question_id, question_version_id, fingerprint, result, migration_run_id
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (source_system, legacy_id) DO NOTHING`,
          [SOURCE_SYSTEM, mr.id, String(mr.user_id), String(mr.exam), mUid, mCertId, qid, vid, exactFp, resultLabel, runId]
        );
        legacyMap.set(Number(mr.id), { questionId: qid, versionId: vid });
      }
    }

    // 3g. Progresso individual sob demanda em user_questions (consolidando duplicidades do mesmo usuario)
    const attemptedQIds = new Set(scopedAttempts.map(a => legacyMap.get(Number(a.question_id))?.questionId).filter(Boolean));
    const userQState = new Map(); // `${uid}|${qid}` -> { status, last_reviewed, created_at }
    for (const r of scopedQuestions) {
      const m = legacyMap.get(Number(r.id));
      const uid = userMap.get(cleanHandle(r.user_id));
      if (!m || !uid) continue;
      const st = normText(r.status || 'pendente').toLowerCase() || 'pendente';
      const touched = st !== 'pendente' || r.last_reviewed != null || attemptedQIds.has(m.questionId);
      if (!touched) continue;
      const key = `${uid}|${m.questionId}`;
      const prev = userQState.get(key);
      if (!prev) {
        userQState.set(key, { uid, qid: m.questionId, status: st, lastReviewed: r.last_reviewed, firstSeen: r.created_at });
      } else {
        // Politica de consolidacao: prefere status nao-pendente e a revisao mais recente
        const betterStatus = prev.status === 'pendente' && st !== 'pendente' ? st : prev.status;
        const betterDate = (!prev.lastReviewed || (r.last_reviewed && new Date(r.last_reviewed) > new Date(prev.lastReviewed)))
          ? r.last_reviewed : prev.lastReviewed;
        userQState.set(key, { uid, qid: m.questionId, status: betterStatus, lastReviewed: betterDate, firstSeen: prev.firstSeen });
      }
    }
    for (const s of userQState.values()) {
      await pg.query(
        `INSERT INTO user_questions(user_id, question_id, status, first_seen_at, last_reviewed_at)
         VALUES ($1, $2, $3, COALESCE($4, now()), $5)
         ON CONFLICT (user_id, question_id) DO NOTHING`,
        [s.uid, s.qid, s.status, s.firstSeen, s.lastReviewed]
      );
    }

    // 3h. Exam sessions + questions
    const sessionUuidMap = new Map();
    for (const s of scopedExamSessions) {
      const uid = userMap.get(cleanHandle(s.user_id));
      const cid = certMap.get(String(s.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      const res = await pg.query(
        `INSERT INTO exam_sessions(id, user_id, certification_id, mode, status, question_count, duration_minutes,
           started_at, submitted_at, points_earned, points_max, raw_score_pct, legacy_session_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$1)
         ON CONFLICT (legacy_session_id) DO UPDATE SET status = exam_sessions.status RETURNING id`,
        [s.session_id, uid, cid, s.mode || 'real', s.status || 'submitted', s.question_count || 0,
         s.duration_minutes, s.started_at, s.submitted_at, s.points_earned, s.points_max, s.raw_score_pct]
      );
      sessionUuidMap.set(String(s.session_id).toLowerCase(), res.rows[0].id);
    }
    for (const sq of scopedExamSessionQs) {
      const sid = sessionUuidMap.get(String(sq.session_id).toLowerCase());
      const m = legacyMap.get(Number(sq.question_id));
      if (!sid || !m) continue;
      await pg.query(
        `INSERT INTO exam_session_questions(session_id, position, question_id, question_version_id, answer,
           marked_for_review, answered_at, response_ms, is_correct, points_earned, points_max)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (session_id, position) DO NOTHING`,
        [sid, sq.position, m.questionId, m.versionId, safeJson(sq.answer_json, null),
         Boolean(sq.marked_for_review), sq.answered_at, sq.response_ms, sq.is_correct, sq.points_earned, sq.points_max]
      );
    }

    // 3i. Question attempts (preservando historico imutavel e correct_snapshot!)
    let attemptsInserted = 0;
    for (const a of scopedAttempts) {
      const uid = userMap.get(cleanHandle(a.user_id));
      const m = legacyMap.get(Number(a.question_id));
      const cid = certMap.get(String(a.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid || !m) continue;
      const sel = a.selected_json ? safeJson(a.selected_json, [a.selected_answer]) : (a.selected_answer ? [a.selected_answer.trim()] : null);
      const corr = a.correct_json ? safeJson(a.correct_json, [a.correct_answer]) : (a.correct_answer ? [a.correct_answer.trim()] : null);
      const sessId = a.session_id ? (sessionUuidMap.get(String(a.session_id).toLowerCase()) || null) : null;
      const r = await pg.query(
        `INSERT INTO question_attempts(
           user_id, question_id, question_version_id, certification_id, question_type,
           selected, correct_snapshot, is_correct, points_earned, points_max,
           study_mode, exam_session_id, response_ms, answered_at, legacy_attempt_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,COALESCE($14, now()),$15)
         ON CONFLICT (legacy_attempt_id) DO NOTHING`,
        [uid, m.questionId, m.versionId, cid, a.question_type || 'single_choice',
         sel ? JSON.stringify(sel) : null, corr ? JSON.stringify(corr) : null,
         Boolean(a.is_correct), a.points_earned, a.points_max,
         a.study_mode, sessId, a.response_ms, a.answered_at, a.attempt_id]
      );
      if (r.rowCount > 0) attemptsInserted++;
    }

    // 3j. Case study attempts
    for (const ca of scopedCaseAttempts) {
      const uid = userMap.get(cleanHandle(ca.user_id));
      const csid = caseStudyMap.get(String(ca.case_id));
      if (!uid || !csid) continue;
      await pg.query(
        `INSERT INTO case_study_attempts(user_id, case_study_id, attempt_uuid, question_ref, selected, is_correct, answered_at)
         VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, now())) ON CONFLICT (user_id, case_study_id, attempt_uuid) DO NOTHING`,
        [uid, csid, ca.attempt_id, String(ca.question_id), JSON.stringify(safeJson(ca.selected_json, {})), Boolean(ca.is_correct), ca.answered_at]
      );
    }

    // 3k. Study plans, queues, topics, AI focus queues, feedback, notes, chat
    for (const p of studyPlans) {
      const uid = userMap.get(cleanHandle(p.user_id));
      const cid = certMap.get(String(p.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      const days = String(p.study_days || '0,1,2,3,4,5,6').split(',').map(x => parseInt(x.trim(), 10)).filter(n => n >= 0 && n <= 6);
      await pg.query(
        `INSERT INTO study_plans(user_id, certification_id, exam_date, study_days, created_at, updated_at)
         VALUES ($1,$2,$3,$4,COALESCE($5, now()),COALESCE($6, now()))
         ON CONFLICT (user_id, certification_id) DO NOTHING`,
        [uid, cid, p.exam_date, days.length ? days : [0,1,2,3,4,5,6], p.created_at, p.updated_at]
      );
    }

    for (const q of dailyQueues) {
      const uid = userMap.get(cleanHandle(q.user_id));
      const cid = certMap.get(String(q.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      const qRes = await pg.query(
        `INSERT INTO study_daily_queues(user_id, certification_id, study_date, created_at)
         VALUES ($1,$2,$3,COALESCE($4, now()))
         ON CONFLICT (user_id, certification_id, study_date) DO UPDATE SET created_at = study_daily_queues.created_at RETURNING id`,
        [uid, cid, q.study_date, q.created_at]
      );
      const qid = qRes.rows[0].id;
      for (const [kind, raw] of [['new', q.new_ids], ['review', q.review_ids]]) {
        const arr = safeJson(raw, []);
        if (!Array.isArray(arr)) continue;
        let pos = 0;
        for (const oldId of arr) {
          const m = legacyMap.get(Number(oldId));
          if (!m) continue;
          await pg.query(
            `INSERT INTO study_daily_queue_items(queue_id, kind, position, question_id)
             VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
            [qid, kind, pos++, m.questionId]
          );
        }
      }
    }

    for (const t of dailyTopics) {
      const uid = userMap.get(cleanHandle(t.user_id));
      const cid = certMap.get(String(t.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      await pg.query(
        `INSERT INTO study_daily_topics(user_id, certification_id, study_date, topic, updated_at)
         VALUES ($1,$2,$3,$4,COALESCE($5, now())) ON CONFLICT (user_id, certification_id, study_date) DO NOTHING`,
        [uid, cid, t.study_date, t.topic, t.updated_at]
      );
    }

    for (const fq of aiFocusQueues) {
      const uid = userMap.get(cleanHandle(fq.user_id));
      const cid = certMap.get(String(fq.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      const fRes = await pg.query(
        `INSERT INTO study_ai_focus_queues(user_id, certification_id, study_date, title, rationale, updated_at)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6, now()))
         ON CONFLICT (user_id, certification_id, study_date) DO UPDATE SET title = study_ai_focus_queues.title RETURNING id`,
        [uid, cid, fq.study_date, fq.title, fq.rationale, fq.updated_at]
      );
      const fqid = fRes.rows[0].id;
      const arr = safeJson(fq.question_ids, []);
      if (Array.isArray(arr)) {
        let pos = 0;
        for (const oldId of arr) {
          const m = legacyMap.get(Number(oldId));
          if (!m) continue;
          await pg.query(
            `INSERT INTO study_ai_focus_queue_items(queue_id, position, question_id)
             VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
            [fqid, pos++, m.questionId]
          );
        }
      }
    }

    for (const fb of feedbackRows) {
      const uid = userMap.get(cleanHandle(fb.user_id));
      const cid = certMap.get(String(fb.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      const m = fb.question_id ? legacyMap.get(Number(fb.question_id)) : null;
      await pg.query(
        `INSERT INTO study_learning_feedback(user_id, certification_id, topic, difficulty_level, comment, question_id, is_resolved, created_at, updated_at, legacy_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8, now()),COALESCE($9, now()),$10)
         ON CONFLICT (legacy_id) DO NOTHING`,
        [uid, cid, fb.topic, fb.difficulty_level, fb.comment, m ? m.questionId : null, Boolean(fb.is_resolved), fb.created_at, fb.updated_at, fb.id]
      );
    }

    for (const n of notesRows) {
      const uid = userMap.get(cleanHandle(n.user_id));
      if (!uid) continue;
      await pg.query(
        `INSERT INTO study_notes(user_id, note_text) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING`,
        [uid, n.note_text || '']
      );
    }

    for (const ch of chatRows) {
      const uid = userMap.get(cleanHandle(ch.user_id));
      const cid = certMap.get(String(ch.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      await pg.query(
        `INSERT INTO study_chat_requests(request_id, user_id, certification_id, created_at, finished_at, reserved_tokens, actual_tokens)
         VALUES ($1,$2,$3,COALESCE($4, now()),$5,$6,$7) ON CONFLICT (request_id) DO NOTHING`,
        [ch.request_id, uid, cid, ch.created_at, ch.finished_at, ch.reserved_tokens || 0, ch.actual_tokens]
      );
    }

    // 3l. Flashcards + progress
    const cardMap = new Map();
    for (const fc of flashcards) {
      const uid = userMap.get(cleanHandle(fc.user_id));
      const cid = certMap.get(String(fc.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      const m = fc.source_question_id ? legacyMap.get(Number(fc.source_question_id)) : null;
      const res = await pg.query(
        `INSERT INTO flashcards(user_id, certification_id, front, back, topic, source_question_id, created_at, updated_at, legacy_id)
         VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, now()),COALESCE($8, now()),$9)
         ON CONFLICT (legacy_id) DO UPDATE SET front = flashcards.front RETURNING id`,
        [uid, cid, fc.front, fc.back, fc.topic, m ? m.questionId : null, fc.created_at, fc.updated_at, fc.id]
      );
      cardMap.set(Number(fc.id), Number(res.rows[0].id));
    }
    for (const fp of flashcardProgress) {
      const uid = userMap.get(cleanHandle(fp.user_id));
      const newCardId = cardMap.get(Number(fp.card_id));
      if (!uid || !newCardId) continue;
      await pg.query(
        `INSERT INTO flashcard_progress(user_id, flashcard_id, interval_days, ease, repetitions, due_at, last_grade, updated_at)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6, now()),$7,COALESCE($8, now()))
         ON CONFLICT (user_id, flashcard_id) DO NOTHING`,
        [uid, newCardId, fp.interval_days || 0, fp.ease || 2.5, fp.repetitions || 0, fp.due_at, fp.last_grade, fp.updated_at]
      );
    }

    // 3m. Lab progress + MCP user map
    for (const lp of labProgress) {
      const uid = userMap.get(cleanHandle(lp.user_id));
      const cid = certMap.get(String(lp.exam || 'DP-300').trim().toUpperCase()) || certMap.get('DP-300');
      if (!uid) continue;
      await pg.query(
        `INSERT INTO lab_progress(user_id, certification_id, lab_id, status, completed, started_at, completed_at, last_opened_at, notes, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10, now()))
         ON CONFLICT (user_id, certification_id, lab_id) DO NOTHING`,
        [uid, cid, lp.lab_id, lp.status || 'not_started', Boolean(lp.completed), lp.started_at, lp.completed_at, lp.last_opened_at, lp.notes, lp.updated_at]
      );
    }
    for (const mm of mcpUserMap) {
      const uid = userMap.get(cleanHandle(mm.user_id));
      if (!uid) continue;
      await pg.query(
        `INSERT INTO mcp_user_map(auth_sub, user_id, display_name, is_active, created_at, updated_at)
         VALUES ($1,$2,$3,$4,COALESCE($5, now()),COALESCE($6, now()))
         ON CONFLICT (auth_sub) DO NOTHING`,
        [mm.auth_sub, uid, mm.display_name, Boolean(mm.is_active), mm.created_at, mm.updated_at]
      );
    }

    // 3n. Modulo courses.*
    for (const c of coursesRows) {
      await pg.query(
        `INSERT INTO courses.courses(course_id, title, folder_id, access_notice, created_at, updated_at)
         VALUES ($1,$2,$3,$4,COALESCE($5, now()),COALESCE($6, now())) ON CONFLICT (course_id) DO NOTHING`,
        [c.course_id, c.title, c.folder_id, c.access_notice, c.created_at, c.updated_at]
      );
    }
    for (const t of tracksRows) {
      await pg.query(
        `INSERT INTO courses.tracks(course_id, track_number, title) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [t.course_id, t.track_number, t.title]
      );
    }
    for (const m of modulesRows) {
      await pg.query(
        `INSERT INTO courses.modules(module_id, course_id, track_number, module_number, title, folder_id)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (module_id) DO NOTHING`,
        [m.module_id, m.course_id, m.track_number, m.module_number, m.title, m.folder_id]
      );
    }
    for (const l of lessonsRows) {
      await pg.query(
        `INSERT INTO courses.lessons(lesson_id, module_id, sort_order, title, drive_file_id, size_bytes, original_path)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (lesson_id) DO NOTHING`,
        [l.lesson_id, l.module_id, l.sort_order, l.title, l.drive_file_id, l.size_bytes, l.original_path]
      );
    }
    for (const mat of materialsRows) {
      await pg.query(
        `INSERT INTO courses.materials(material_id, module_id, lesson_id, title, drive_file_id, mime_type, extension, size_bytes, original_path, is_reference)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (material_id) DO NOTHING`,
        [mat.material_id, mat.module_id, mat.lesson_id, mat.title, mat.drive_file_id, mat.mime_type, mat.extension, mat.size_bytes, mat.original_path, Boolean(mat.is_reference)]
      );
    }
    for (const lp of lessonProgRows) {
      const uid = userMap.get(cleanHandle(lp.user_id));
      if (!uid) continue;
      await pg.query(
        `INSERT INTO courses.lesson_progress(user_id, lesson_id, completed, favorite, notes, started_at, completed_at, last_opened_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9, now())) ON CONFLICT (user_id, lesson_id) DO NOTHING`,
        [uid, lp.lesson_id, Boolean(lp.completed), Boolean(lp.favorite), lp.notes, lp.started_at, lp.completed_at, lp.last_opened_at, lp.updated_at]
      );
    }
    for (const mp of moduleProgRows) {
      const uid = userMap.get(cleanHandle(mp.user_id));
      if (!uid) continue;
      await pg.query(
        `INSERT INTO courses.module_progress(user_id, module_id, completed, favorite, notes, updated_at)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6, now())) ON CONFLICT (user_id, module_id) DO NOTHING`,
        [uid, mp.module_id, Boolean(mp.completed), Boolean(mp.favorite), mp.notes, mp.updated_at]
      );
    }

    await pg.query('COMMIT');

    // Contagens finais no PostgreSQL para reconciliacao
    const pgTables = [
      'users','certifications','questions','question_versions','question_options','question_certifications',
      'user_certifications','user_questions','question_attempts','case_studies','case_study_attempts',
      'exam_sessions','exam_session_questions','study_plans','study_daily_queues','study_daily_queue_items',
      'study_daily_topics','study_ai_focus_queues','study_ai_focus_queue_items','study_learning_feedback',
      'study_notes','study_chat_requests','flashcards','flashcard_progress','lab_progress','mcp_user_map',
      'legacy_question_map','dedup_review_queue','courses.courses','courses.tracks','courses.modules',
      'courses.lessons','courses.materials','courses.lesson_progress'
    ];
    const destCounts = {};
    for (const t of pgTables) {
      const r = await pg.query(`SELECT count(*)::int AS n FROM ${t}`);
      destCounts[t] = r.rows[0].n;
    }
    metrics.dest_counts = destCounts;
    metrics.newly_inserted_questions = insertedQuestions;
    metrics.newly_inserted_attempts = attemptsInserted;

    await pg.query(
      `UPDATE migration_runs SET status='succeeded', finished_at=now(), metrics=$1 WHERE id=$2`,
      [JSON.stringify(metrics), runId]
    );

    const outDir = path.join(__dirname, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'etl-report.json'), JSON.stringify({ run_id: runId, ...metrics }, null, 2));
    console.log('ETL_OK', JSON.stringify({ run_id: runId, dedup_in_scope: dedup.stats, dest_counts: destCounts }, null, 2));
  } catch (err) {
    await pg.query('ROLLBACK').catch(() => {});
    if (runId) {
      await pg.query(`UPDATE migration_runs SET status='failed', finished_at=now(), error=$1 WHERE id=$2`, [err.message, runId]).catch(() => {});
    }
    console.error('ETL_ERR:', err.message);
    process.exit(1);
  } finally {
    await src.close().catch(() => {});
    await pg.end().catch(() => {});
  }
}

if (require.main === module) runEtl();
module.exports = { runEtl };
