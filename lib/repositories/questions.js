'use strict';
// Repositorio do catalogo global de questoes + progresso individual isolado por RLS.
const { cleanExam, resolveCertificationId, lookupCertificationId, hasCertificationAccess, withTransaction, withUserContext } = require('../db');
const { normText, fingerprintQuestion, classifyLicense, stableStringify } = require('../dedup');
const { evaluateQuestion } = require('../evaluator');
const { legacyAttemptLetter } = require('../attempt-legacy');
const { isReinforcement } = require('../../public/study-metrics');

const ALLOWED_QTYPES = new Set(['single_choice','multi_select','hotspot_dropdown','build_list','drag_drop','hot_area','yes_no_matrix']);
const ALLOWED_ORIGINS = new Set(['legacy','real','ai','import','editorial']);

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
function normOrigin(v, qtype) {
  const s = normText(v).toLowerCase();
  if (ALLOWED_ORIGINS.has(s)) return s;
  return qtype === 'single_choice' ? 'legacy' : 'real';
}
function safeJson(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return null; }
}

async function ensureTopic(client, certId, name) {
  const clean = normText(name);
  if (!clean) return null;
  let r = await client.query(`SELECT id FROM topics WHERE certification_id = $1 AND name = $2`, [certId, clean]);
  if (!r.rowCount) {
    await client.query(`INSERT INTO topics(certification_id, name) VALUES ($1, $2) ON CONFLICT (certification_id, name) DO NOTHING`, [certId, clean]);
    r = await client.query(`SELECT id FROM topics WHERE certification_id = $1 AND name = $2`, [certId, clean]);
  }
  return Number(r.rows[0].id);
}

async function ensureDomain(client, certId, code) {
  const clean = normText(code);
  if (!clean) return null;
  let r = await client.query(`SELECT id FROM certification_domains WHERE certification_id = $1 AND code = $2`, [certId, clean]);
  if (!r.rowCount) {
    await client.query(`INSERT INTO certification_domains(certification_id, code, name) VALUES ($1, $2, $2) ON CONFLICT (certification_id, code) DO NOTHING`, [certId, clean]);
    r = await client.query(`SELECT id FROM certification_domains WHERE certification_id = $1 AND code = $2`, [certId, clean]);
  }
  return Number(r.rows[0].id);
}

/**
 * Converte uma linha normalizada (question + current_version + options + user_questions)
 * no formato compativel com o frontend, ocultando gabarito quando includeAnswers=false.
 */
function mergeInteractionWithOptions(interaction, options) {
  const opts = Array.isArray(options) ? options : [];
  const baseInter = interaction && typeof interaction === 'object' ? { ...interaction } : null;
  if (!opts.length) return baseInter;
  const existingById = new Map();
  if (baseInter && Array.isArray(baseInter.options)) {
    for (const o of baseInter.options) {
      if (!o || typeof o !== 'object') continue;
      const id = String(o.id ?? o.key ?? o.option_key ?? '').toUpperCase().trim();
      if (id) existingById.set(id, o);
    }
  }
  const mergedOptions = opts.map(o => {
    const id = String(o.option_key || o.key || o.id || '').toUpperCase().trim();
    const prev = existingById.get(id) || {};
    return { ...prev, id, text: o.body ?? o.text ?? prev.text ?? '' };
  });
  return { ...(baseInter || {}), options: mergedOptions };
}

function formatQuestionForApi(row, options, { includeAnswers = false } = {}) {
  const optMap = new Map((options || []).map(o => [o.option_key, o]));
  const answerKey = row.answer_key;
  const singleCorrect = row.question_type === 'single_choice'
    ? (Array.isArray(answerKey) ? answerKey[0] : (answerKey?.selected || null))
    : null;
  const hydratedInteraction = mergeInteractionWithOptions(row.interaction, options);

  const base = {
    id: Number(row.id),
    public_id: row.public_id,
    version_id: Number(row.version_id),
    version_no: Number(row.version_no),
    exam: row.exam_code,
    question: row.stem,
    option_a: optMap.get('A')?.body ?? null,
    option_b: optMap.get('B')?.body ?? null,
    option_c: optMap.get('C')?.body ?? null,
    option_d: optMap.get('D')?.body ?? null,
    option_e: optMap.get('E')?.body ?? null,
    option_f: optMap.get('F')?.body ?? null,
    options: (options || []).map(o => ({
      key: o.option_key,
      id: o.option_key,
      position: o.position,
      body: o.body,
      text: o.body,
      ...(includeAnswers ? { why_wrong: o.why_wrong || null } : {}),
    })),
    topic: row.topic_name || 'Outro',
    difficulty: row.difficulty,
    status: row.user_status || 'pendente',
    favorite: Boolean(row.favorite),
    discarded_options: row.discarded_options || [],
    last_reviewed: row.last_reviewed_at || null,
    question_type: row.question_type,
    origin: row.origin,
    domain_code: row.domain_code || null,
    interaction_json: hydratedInteraction ? JSON.stringify(hydratedInteraction) : null,
    interaction: hydratedInteraction || null,
    points: Number(row.points || 1),
    realism_level: Number(row.realism_level || 1),
    source_name: row.source_name || null,
    source_url: row.source_url || null,
    verified: Boolean(row.verified),
    is_examtopics: Boolean(row.is_examtopics),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };

  if (includeAnswers) {
    base.correct = singleCorrect;
    base.correct_json = row.question_type !== 'single_choice' ? JSON.stringify(answerKey) : null;
    base.explanation = row.explanation || '';
    base.why_correct = row.why_correct || null;
    base.why_a_wrong = optMap.get('A')?.why_wrong ?? null;
    base.why_b_wrong = optMap.get('B')?.why_wrong ?? null;
    base.why_c_wrong = optMap.get('C')?.why_wrong ?? null;
    base.why_d_wrong = optMap.get('D')?.why_wrong ?? null;
    base.why_e_wrong = optMap.get('E')?.why_wrong ?? null;
    base.why_f_wrong = optMap.get('F')?.why_wrong ?? null;
    base.exam_keyword = row.exam_keyword || null;
    base.memory_rule = row.memory_rule || null;
    base.trap = row.trap || null;
  }

  return base;
}

async function listQuestionsForUser({ user, examCode, origin = 'legacy', includeAnswers = false, limit = 500, offset = 0 }) {
  const exam = cleanExam(examCode);
  return withUserContext(user.id, async (client) => {
    const certId = await lookupCertificationId(exam, client);
    const allowed = await hasCertificationAccess(client, user.id, certId, user.roles);
    if (!allowed) {
      const err = new Error('Sem permissao de acesso a esta certificacao.');
      err.status = 403;
      throw err;
    }

    let originClause = `AND q.origin <> 'real'`;
    if (origin === 'all') originClause = '';
    if (origin === 'real') originClause = `AND q.origin = 'real'`;

    const qRes = await client.query(
      `SELECT q.id, q.public_id, q.origin, q.created_at, q.updated_at,
              qv.id AS version_id, qv.version_no, qv.question_type, qv.stem, qv.interaction, qv.answer_key,
              qv.points, qv.realism_level, qv.difficulty, qv.explanation, qv.why_correct,
              qv.exam_keyword, qv.memory_rule, qv.trap, qv.source_name, qv.source_url, qv.verified,
              t.name AS topic_name, d.code AS domain_code, c.code AS exam_code,
              uq.status AS user_status, uq.favorite, uq.discarded_options, uq.last_reviewed_at,
              EXISTS (SELECT 1 FROM question_attempts a WHERE a.user_id=$1 AND a.certification_id=$2 AND a.question_version_id=qv.id AND a.question_id=q.id AND a.selected IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM exam_sessions es JOIN exam_session_questions sq ON sq.session_id=es.id WHERE es.user_id=$1 AND es.certification_id=$2 AND es.status='in_progress' AND sq.question_id=q.id) AS has_attempt,
              EXISTS (
                SELECT 1 FROM question_versions qv0
                WHERE qv0.question_id = q.id
                  AND (COALESCE(qv0.source_name, '') ~* 'ExamTopics'
                    OR COALESCE(qv0.interaction::text, '') ~* 'examtopics')
              ) AS is_examtopics
       FROM question_certifications qc
       JOIN certifications c ON c.id = qc.certification_id
       JOIN questions q ON q.id = qc.question_id AND q.status = 'published' AND q.license_status = 'authorized'
       JOIN question_versions qv ON qv.id = q.current_version_id
       LEFT JOIN topics t ON t.id = qv.topic_id
       LEFT JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
       LEFT JOIN user_questions uq ON uq.user_id = $1 AND uq.question_id = q.id
       WHERE qc.certification_id = $2 ${originClause}
       ORDER BY q.created_at DESC, q.id DESC
       LIMIT $3 OFFSET $4`,
      [user.id, certId, Math.min(1000, Math.max(1, Number(limit) || 500)), Math.max(0, Number(offset) || 0)]
    );

    if (!qRes.rows.length) return [];

    const versionIds = qRes.rows.map(r => Number(r.version_id));
    const optRes = await client.query(
      `SELECT version_id, option_key, position, body, why_wrong
       FROM question_options WHERE version_id = ANY($1::bigint[])
       ORDER BY version_id, position`,
      [versionIds]
    );
    const byVersion = new Map();
    for (const o of optRes.rows) {
      const vid = Number(o.version_id);
      if (!byVersion.has(vid)) byVersion.set(vid, []);
      byVersion.get(vid).push(o);
    }

    const isAdmin = Array.isArray(user.roles) && user.roles.includes('admin');
    return qRes.rows.map(row => {
      // Only a persisted attempt for this exact certification/version unlocks the answer.
      const reveal = Boolean(includeAnswers && (isAdmin || row.has_attempt));
      return formatQuestionForApi(row, byVersion.get(Number(row.version_id)) || [], { includeAnswers: reveal });
    });
  });
}

async function getQuestionForUser({ user, examCode, questionId, includeAnswers = false }) {
  const exam = cleanExam(examCode);
  return withUserContext(user.id, async (client) => {
    const certId = await lookupCertificationId(exam, client);
    const allowed = await hasCertificationAccess(client, user.id, certId, user.roles);
    if (!allowed) {
      const err = new Error('Sem permissao de acesso a esta certificacao.');
      err.status = 403;
      throw err;
    }
    const qRes = await client.query(
      `SELECT q.id, q.public_id, q.origin, q.created_at, q.updated_at,
              qv.id AS version_id, qv.version_no, qv.question_type, qv.stem, qv.interaction, qv.answer_key,
              qv.points, qv.realism_level, qv.difficulty, qv.explanation, qv.why_correct,
              qv.exam_keyword, qv.memory_rule, qv.trap, qv.source_name, qv.source_url, qv.verified,
              t.name AS topic_name, d.code AS domain_code, c.code AS exam_code,
              uq.status AS user_status, uq.favorite, uq.discarded_options, uq.last_reviewed_at,
              EXISTS (SELECT 1 FROM question_attempts a WHERE a.user_id=$1 AND a.certification_id=$2 AND a.question_version_id=qv.id AND a.question_id=q.id AND a.selected IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM exam_sessions es JOIN exam_session_questions sq ON sq.session_id=es.id WHERE es.user_id=$1 AND es.certification_id=$2 AND es.status='in_progress' AND sq.question_id=q.id) AS has_attempt
       FROM questions q
       JOIN question_certifications qc ON qc.question_id = q.id AND qc.certification_id = $2
       JOIN certifications c ON c.id = qc.certification_id
       JOIN question_versions qv ON qv.id = q.current_version_id
       LEFT JOIN topics t ON t.id = qv.topic_id
       LEFT JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
       LEFT JOIN user_questions uq ON uq.user_id = $1 AND uq.question_id = q.id
       WHERE q.id = $3 AND q.status = 'published' AND q.license_status = 'authorized'`,
      [user.id, certId, questionId]
    );
    if (!qRes.rows.length) return null;
    const row = qRes.rows[0];
    const optRes = await client.query(
      `SELECT option_key, position, body, why_wrong FROM question_options WHERE version_id = $1 ORDER BY position`,
      [row.version_id]
    );
    const isAdmin = Array.isArray(user.roles) && user.roles.includes('admin');
    const reveal = Boolean(includeAnswers && (isAdmin || row.has_attempt));
    return formatQuestionForApi(row, optRes.rows, { includeAnswers: reveal });
  });
}

/**
 * Importacao global com deduplicacao SHA-256.
 * Nunca duplica questoes identicas no catalogo; vincula a certificacao e registra conflitos de gabarito.
 */
async function importQuestions({ actorUserId, defaultExam, items }) {
  return withUserContext(actorUserId, async (client) => {
    let inserted = 0;
    let reactivated = 0;
    let reusedExisting = 0;
    let published = 0;
    let conflicts = 0;
    let rejected = 0;
    const questionIds = [];

    const certCache = new Map();
    const domainCache = new Map();
    const topicCache = new Map();

    const getCertId = async (exam) => {
      if (certCache.has(exam)) return certCache.get(exam);
      const id = await resolveCertificationId(exam, client);
      certCache.set(exam, id);
      return id;
    };
    const getDomainId = async (certId, code) => {
      const key = `${certId}:${normText(code)}`;
      if (domainCache.has(key)) return domainCache.get(key);
      const id = await ensureDomain(client, certId, code);
      domainCache.set(key, id);
      return id;
    };
    const getTopicId = async (certId, name) => {
      const key = `${certId}:${normText(name)}`;
      if (topicCache.has(key)) return topicCache.get(key);
      const id = await ensureTopic(client, certId, name);
      topicCache.set(key, id);
      return id;
    };

    const prepared = [];
    for (const raw of items) {
      const stem = String(raw.question ?? raw.stem ?? '').trim();
      if (stem.length < 3) { rejected++; continue; }
      const exam = cleanExam(raw.exam || defaultExam);
      const fp = fingerprintQuestion(raw);
      prepared.push({ raw, stem, exam, fp });
    }

    const existingMap = new Map();
    if (prepared.length) {
      const allFps = Array.from(new Set(prepared.map(p => p.fp.exactFp)));
      const existingRes = await client.query(
        `SELECT qv.fingerprint, qv.question_id, qv.id AS version_id, q.status, q.current_version_id
         FROM question_versions qv
         JOIN questions q ON q.id = qv.question_id
         WHERE qv.fingerprint = ANY($1::char(64)[])
         ORDER BY (q.status = 'published') DESC, (q.current_version_id = qv.id) DESC, qv.id DESC`,
        [allFps]
      );
      for (const row of existingRes.rows) {
        const key = String(row.fingerprint).trim();
        if (!existingMap.has(key)) {
          existingMap.set(key, {
            questionId: Number(row.question_id),
            versionId: Number(row.version_id),
            status: row.status,
            currentVersionId: row.current_version_id ? Number(row.current_version_id) : null,
          });
        }
      }
    }

    for (const { raw, stem, exam, fp } of prepared) {
      const certId = await getCertId(exam);
      const qtype = normQType(fp.questionType);
      const origin = normOrigin(raw.origin, qtype);
      const domainId = await getDomainId(certId, raw.domain_code);

      // 1. Verifica se o fingerprint exato ja existe no catalogo global
      if (existingMap.has(fp.exactFp)) {
        const existing = existingMap.get(fp.exactFp);
        const qid = existing.questionId;
        let shouldPublish = existing.status === 'retired' || existing.status === 'draft';
        let stillInReview = false;

        if (existing.status === 'review') {
          const activeConflict = await client.query(
            `SELECT qv.answer_key
             FROM question_versions qv
             JOIN questions q ON q.id = qv.question_id
               AND q.current_version_id = qv.id
               AND q.status = 'published'
             WHERE md5(lower(regexp_replace(btrim(qv.stem), '\\s+', ' ', 'g'))) = md5(lower($1))
               AND lower(regexp_replace(btrim(qv.stem), '\\s+', ' ', 'g')) = lower($1)
               AND qv.question_type = $2
               AND q.id <> $3
             LIMIT 5`,
            [normText(stem), qtype, qid]
          );
          const hasActiveConflict = activeConflict.rows.some(
            cand => stableStringify(cand.answer_key) !== stableStringify(fp.answerKey)
          );
          if (hasActiveConflict) stillInReview = true;
          else shouldPublish = true;
        }

        if (shouldPublish) {
          await client.query(
            `UPDATE questions
             SET status = 'published',
                 current_version_id = COALESCE(current_version_id, $2)
             WHERE id = $1 AND status <> 'published'`,
            [qid, existing.versionId]
          );
          existing.status = 'published';
          if (!existing.currentVersionId) existing.currentVersionId = existing.versionId;
        }

        await client.query(
          `INSERT INTO question_certifications(question_id, certification_id, domain_id)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [qid, certId, domainId]
        );

        if (shouldPublish) { reactivated++; published++; }
        else if (stillInReview) conflicts++;
        else { reusedExisting++; published++; }

        questionIds.push(qid);
        continue;
      }

      // 2. Verifica duplicata semantica ou conflito de gabarito apenas contra questoes ATIVAS (published) na versao atual
      const sameStem = await client.query(
        `SELECT qv.question_id, qv.id AS version_id, qv.answer_key
         FROM question_versions qv
         JOIN questions q ON q.id = qv.question_id
           AND q.current_version_id = qv.id
           AND q.status = 'published'
         WHERE md5(lower(regexp_replace(btrim(qv.stem), '\\s+', ' ', 'g'))) = md5(lower($1))
           AND lower(regexp_replace(btrim(qv.stem), '\\s+', ' ', 'g')) = lower($1)
           AND qv.question_type = $2
         LIMIT 5`,
        [normText(stem), qtype]
      );
      let matchedActiveId = null;
      let hasConflict = false;
      for (const cand of sameStem.rows) {
        if (stableStringify(cand.answer_key) === stableStringify(fp.answerKey)) {
          if (cand.version_id) {
            const candOptsRes = await client.query(
              `SELECT option_key, body FROM question_options WHERE version_id = $1 ORDER BY position`,
              [Number(cand.version_id)]
            );
            const candKey = JSON.stringify(candOptsRes.rows.map(o => [String(o.option_key).trim().toUpperCase(), normText(o.body)]));
            const incomingKey = JSON.stringify(fp.options.map(o => [String(o.key).trim().toUpperCase(), normText(o.body)]));
            if (candKey === incomingKey) {
              matchedActiveId = Number(cand.question_id);
              break;
            }
          }
        } else {
          hasConflict = true;
          conflicts++;
          await client.query(
            `INSERT INTO dedup_review_queue(kind, group_key, legacy_ids, details)
             VALUES ('answer_conflict', $1, '{}', $2)
             ON CONFLICT (group_key) DO NOTHING`,
            [
              'import:' + fp.stemOptsNoAnswerFp,
              JSON.stringify({
                existing_question_id: Number(cand.question_id),
                existing_answer: cand.answer_key,
                incoming_answer: fp.answerKey,
                stem_preview: normText(stem).slice(0, 200),
              }),
            ]
          );
          break;
        }
      }
      if (matchedActiveId != null) {
        await client.query(
          `INSERT INTO question_certifications(question_id, certification_id, domain_id)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [matchedActiveId, certId, domainId]
        );
        reusedExisting++;
        published++;
        questionIds.push(matchedActiveId);
        continue;
      }

      // 3. Insere nova questao global + versao 1 + N opcoes em lote + vinculo de certificacao
      const topicId = await getTopicId(certId, raw.topic || 'Outro');
      const initialStatus = hasConflict ? 'review' : 'published';
      const qRes = await client.query(
        `INSERT INTO questions(status, origin, license_status)
         VALUES ($1, $2, $3) RETURNING id`,
        [initialStatus, origin, classifyLicense(raw.source_name)]
      );
      const qid = Number(qRes.rows[0].id);

      const rawInter = safeJson(raw.interaction_json) || safeJson(raw.interaction);
      const interObj = mergeInteractionWithOptions(rawInter, fp.options);
      const pts = Number.isFinite(Number(raw.points)) && Number(raw.points) >= 0 ? Number(raw.points) : 1;
      const realism = Math.min(5, Math.max(1, parseInt(raw.realism_level || 1, 10)));

      const vRes = await client.query(
        `INSERT INTO question_versions(
           question_id, version_no, fingerprint, question_type, stem, interaction, answer_key,
           points, realism_level, difficulty, topic_id, domain_id,
           explanation, why_correct, exam_keyword, memory_rule, trap, source_name, source_url, verified
         ) VALUES ($1,1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         RETURNING id`,
        [
          qid, fp.exactFp, qtype, stem,
          interObj ? JSON.stringify(interObj) : null, JSON.stringify(fp.answerKey),
          pts, realism, normDifficulty(raw.difficulty), topicId, domainId,
          raw.explanation || null, raw.why_correct || null, raw.exam_keyword || null,
          raw.memory_rule || null, raw.trap || null, raw.source_name || null, raw.source_url || null,
          Boolean(raw.verified),
        ]
      );
      const vid = Number(vRes.rows[0].id);
      await client.query(`UPDATE questions SET current_version_id = $1 WHERE id = $2`, [vid, qid]);

      if (fp.options.length) {
        const keys = fp.options.map(o => o.key);
        const positions = fp.options.map((_, i) => i);
        const bodies = fp.options.map(o => o.body);
        const whyWrongs = fp.options.map(o => o.whyWrong);
        await client.query(
          `INSERT INTO question_options(version_id, option_key, position, body, why_wrong)
           SELECT $1, k, p, b, w
           FROM UNNEST($2::text[], $3::smallint[], $4::text[], $5::text[]) AS t(k, p, b, w)`,
          [vid, keys, positions, bodies, whyWrongs]
        );
      }

      await client.query(
        `INSERT INTO question_certifications(question_id, certification_id, domain_id)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [qid, certId, domainId]
      );

      existingMap.set(fp.exactFp, {
        questionId: qid,
        versionId: vid,
        status: initialStatus,
        currentVersionId: vid,
      });
      inserted++;
      if (!hasConflict) published++;
      questionIds.push(qid);
    }

    if (actorUserId) {
      await client.query(
        `INSERT INTO audit_logs(actor_user_id, action, entity_type, details)
         VALUES ($1, 'questions.import', 'questions', $2)`,
        [actorUserId, JSON.stringify({ exam: defaultExam, received: items.length, inserted, reactivated, reused_existing: reusedExisting, published, conflicts, rejected })]
      );
    }

    return { received: items.length, inserted, reactivated, reused_existing: reusedExisting, published, conflicts, rejected, question_ids: questionIds };
  });
}

/**
 * Cria uma nova versao imutavel de uma questao (nunca altera versoes anteriores nem tentativas historicas).
 */
async function createQuestionVersion({ actorUserId, questionId, examCode, patch }) {
  return withUserContext(actorUserId, async (client) => {
    const qRes = await client.query(
      `SELECT q.id, q.origin, qv.version_no, qv.question_type, qv.stem, qv.interaction, qv.answer_key,
              qv.points, qv.realism_level, qv.difficulty, qv.topic_id, qv.domain_id,
              qv.explanation, qv.why_correct, qv.exam_keyword, qv.memory_rule, qv.trap,
              qv.source_name, qv.source_url, qv.verified
       FROM questions q
       JOIN question_versions qv ON qv.id = q.current_version_id
       WHERE q.id = $1`,
      [questionId]
    );
    if (!qRes.rows.length) return null;
    const cur = qRes.rows[0];
    const certId = await resolveCertificationId(examCode || 'DP-300', client);
    const merged = {
      question: patch.question ?? cur.stem,
      question_type: patch.question_type ?? cur.question_type,
      option_a: patch.option_a,
      option_b: patch.option_b,
      option_c: patch.option_c,
      option_d: patch.option_d,
      option_e: patch.option_e,
      option_f: patch.option_f,
      options: patch.options,
      correct: patch.correct,
      correct_json: patch.correct_json ?? patch.correct_payload ?? (patch.correct ? null : cur.answer_key),
      interaction: patch.interaction ?? patch.interaction_json ?? cur.interaction,
      why_a_wrong: patch.why_a_wrong,
      why_b_wrong: patch.why_b_wrong,
      why_c_wrong: patch.why_c_wrong,
      why_d_wrong: patch.why_d_wrong,
      why_e_wrong: patch.why_e_wrong,
      why_f_wrong: patch.why_f_wrong,
    };
    const fp = fingerprintQuestion(merged);
    const topicId = patch.topic ? await ensureTopic(client, certId, patch.topic) : cur.topic_id;
    const domainId = patch.domain_code ? await ensureDomain(client, certId, patch.domain_code) : cur.domain_id;
    const nextVersionNo = Number(cur.version_no) + 1;

    // Se o conteudo nao mudou (mesmo fingerprint), gera fingerprint com sufixo de versao apenas se metadados mudaram
    const versionFp = fp.exactFp === (await client.query(`SELECT fingerprint FROM question_versions WHERE question_id=$1 AND version_no=$2`, [questionId, cur.version_no])).rows[0]?.fingerprint
      ? require('../dedup').sha256(`${fp.exactFp}:v${nextVersionNo}:${patch.explanation || ''}:${patch.why_correct || ''}`)
      : fp.exactFp;

    const vRes = await client.query(
      `INSERT INTO question_versions(
         question_id, version_no, fingerprint, question_type, stem, interaction, answer_key,
         points, realism_level, difficulty, topic_id, domain_id,
         explanation, why_correct, exam_keyword, memory_rule, trap, source_name, source_url, verified
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       RETURNING id`,
      [
        questionId, nextVersionNo, versionFp, normQType(fp.questionType), String(merged.question),
        merged.interaction ? JSON.stringify(safeJson(merged.interaction) || merged.interaction) : null,
        JSON.stringify(fp.answerKey),
        Number(patch.points ?? cur.points ?? 1),
        Math.min(5, Math.max(1, parseInt(patch.realism_level ?? cur.realism_level ?? 1, 10))),
        normDifficulty(patch.difficulty ?? cur.difficulty),
        topicId, domainId,
        patch.explanation ?? cur.explanation, patch.why_correct ?? cur.why_correct,
        patch.exam_keyword ?? cur.exam_keyword, patch.memory_rule ?? cur.memory_rule,
        patch.trap ?? cur.trap, patch.source_name ?? cur.source_name,
        patch.source_url ?? cur.source_url, patch.verified !== undefined ? Boolean(patch.verified) : Boolean(cur.verified),
      ]
    );
    const vid = Number(vRes.rows[0].id);
    for (let i = 0; i < fp.options.length; i++) {
      const opt = fp.options[i];
      await client.query(
        `INSERT INTO question_options(version_id, option_key, position, body, why_wrong) VALUES ($1,$2,$3,$4,$5)`,
        [vid, opt.key, i, opt.body, opt.whyWrong]
      );
    }
    await client.query(`UPDATE questions SET current_version_id = $1 WHERE id = $2`, [vid, questionId]);

    if (actorUserId) {
      await client.query(
        `INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id, details)
         VALUES ($1, 'questions.new_version', 'questions', $2, $3)`,
        [actorUserId, String(questionId), JSON.stringify({ version_no: nextVersionNo, version_id: vid })]
      );
    }
    return { question_id: Number(questionId), version_id: vid, version_no: nextVersionNo };
  });
}

/**
 * Avalia e grava tentativa imutavel (append-only) com snapshot do gabarito e progresso RLS sob demanda.
 */
async function evaluateAndRecordAttempt({ user, examCode, questionId, rawAnswer, studyMode = 'study', responseMs = null, sessionId = null }) {
  if (sessionId !== null || String(studyMode).toLowerCase() === 'simulado') throw Object.assign(new Error('Use o endpoint de simulado.'), {status:400});
  const exam = cleanExam(examCode);
  return withUserContext(user.id, async (client) => {
    const certId = await lookupCertificationId(exam, client);
    const allowed = await hasCertificationAccess(client, user.id, certId, user.roles);
    if (!allowed) {
      const err = new Error('Sem permissao de acesso a esta certificacao.');
      err.status = 403;
      throw err;
    }

    const qr = await client.query(
      `SELECT q.id, qv.id AS version_id, qv.question_type, qv.answer_key, qv.points,
              qv.explanation, qv.why_correct, qv.memory_rule, qv.trap, t.name AS topic
       FROM questions q
       JOIN question_certifications qc ON qc.question_id = q.id AND qc.certification_id = $2
       JOIN question_versions qv ON qv.id = q.current_version_id
       LEFT JOIN topics t ON t.id = qv.topic_id
       WHERE q.id = $1 AND q.status = 'published' AND q.license_status = 'authorized'`,
      [questionId, certId]
    );
    if (!qr.rows.length) {
      const err = new Error('Questao nao encontrada para esta certificacao.');
      err.status = 404;
      throw err;
    }
    const q = qr.rows[0];
    const activeExam = await client.query(`SELECT 1 FROM exam_sessions es JOIN exam_session_questions sq ON sq.session_id=es.id
      WHERE es.user_id=$1 AND es.certification_id=$2 AND es.status='in_progress' AND sq.question_id=$3 LIMIT 1`,
      [user.id,certId,questionId]);
    if (activeExam.rowCount) throw Object.assign(new Error('Questao em simulado ativo.'),{status:409});
    const optRes = await client.query(
      `SELECT option_key, why_wrong FROM question_options WHERE version_id = $1`,
      [q.version_id]
    );
    const whyMap = new Map(optRes.rows.map(o => [o.option_key, o.why_wrong]));

    const type = q.question_type || 'single_choice';
    const singleCorrect = type === 'single_choice'
      ? (Array.isArray(q.answer_key) ? q.answer_key[0] : (q.answer_key?.selected || null))
      : null;

    const evalInput = {
      topic: q.topic || 'Outro',
      question_type: type,
      correct: singleCorrect,
      correct_json: type !== 'single_choice' ? JSON.stringify(q.answer_key) : null,
      points: Number(q.points || 1),
    };
    const reinforcement = isReinforcement(evalInput);
    const requestedMode = String(studyMode || 'study').slice(0, 30);
    const effectiveMode = reinforcement ? 'decoreba' : (requestedMode.toLowerCase() === 'decoreba' ? 'study' : requestedMode);
    const evaluation = evaluateQuestion(evalInput, rawAnswer);
    const status = evaluation.isCorrect ? 'acertei' : 'errei';

    await client.query(
      `INSERT INTO question_attempts(
         user_id, question_id, question_version_id, certification_id, question_type,
         selected, correct_snapshot, is_correct, points_earned, points_max,
         study_mode, exam_session_id, response_ms
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        user.id, questionId, q.version_id, certId, type,
        JSON.stringify(rawAnswer), JSON.stringify(evaluation.correctPayload),
        evaluation.isCorrect,
        reinforcement ? null : evaluation.pointsEarned,
        reinforcement ? null : evaluation.pointsMax,
        effectiveMode, sessionId || null,
        Number.isFinite(Number(responseMs)) ? Math.max(0, Math.floor(Number(responseMs))) : null,
      ]
    );

    await client.query(
      `INSERT INTO user_questions(user_id, question_id, status, last_reviewed_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (user_id, question_id)
       DO UPDATE SET status = EXCLUDED.status, last_reviewed_at = now()`,
      [user.id, questionId, status]
    );

    const sr = await client.query(
      `SELECT COUNT(*)::int AS attempts,
              COALESCE(SUM(CASE WHEN is_correct THEN 1 ELSE 0 END), 0)::int AS correct_count,
              COALESCE(SUM(CASE WHEN NOT is_correct THEN 1 ELSE 0 END), 0)::int AS wrong_count,
              ROUND(100.0 * COALESCE(SUM(CASE WHEN is_correct THEN 1 ELSE 0 END), 0) / NULLIF(COUNT(*), 0), 2) AS accuracy_pct
       FROM question_attempts
       WHERE user_id = $1 AND question_id = $2 AND certification_id = $3`,
      [user.id, questionId, certId]
    );
    const stats = sr.rows[0] || {};

    return {
      ok: true,
      question_id: Number(questionId),
      question_version_id: Number(q.version_id),
      question_type: type,
      selected_answer: type === 'single_choice' ? legacyAttemptLetter(rawAnswer.selected) : null,
      correct_answer: type === 'single_choice' ? legacyAttemptLetter(singleCorrect) : null,
      selected: rawAnswer,
      correct_payload: evaluation.correctPayload,
      is_correct: evaluation.isCorrect,
      points_earned: reinforcement ? null : evaluation.pointsEarned,
      points_max: reinforcement ? null : evaluation.pointsMax,
      status,
      counts_toward_performance: !reinforcement,
      reinforcement: reinforcement ? { reviews: stats.attempts || 0 } : null,
      history: reinforcement ? null : {
        attempts: stats.attempts || 0,
        correct: stats.correct_count || 0,
        wrong: stats.wrong_count || 0,
        accuracy_pct: Number(stats.accuracy_pct || 0),
      },
      explanation: {
        explanation: q.explanation || null,
        why_correct: q.why_correct || null,
        why_a_wrong: whyMap.get('A') || null,
        why_b_wrong: whyMap.get('B') || null,
        why_c_wrong: whyMap.get('C') || null,
        why_d_wrong: whyMap.get('D') || null,
        why_e_wrong: whyMap.get('E') || null,
        why_f_wrong: whyMap.get('F') || null,
        memory_rule: q.memory_rule || null,
        trap: q.trap || null,
      },
    };
  });
}

module.exports = {
  listQuestionsForUser,
  getQuestionForUser,
  importQuestions,
  createQuestionVersion,
  evaluateAndRecordAttempt,
};

