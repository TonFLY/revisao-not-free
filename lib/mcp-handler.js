'use strict';
// Authenticated, allowlisted PostgreSQL MCP tools (never exposes answer keys or credentials).
const crypto = require('crypto');
const { getPool, cleanUid, cleanExam, normalizeExamCode, resolveCertificationId, getUserByHandle, withUserContext } = require('./db');
const { createQuestionVersion } = require('./repositories/questions');
const oauth = require('./mcp-oauth-handler');

const scopes = { read: ['study:read'], write: ['study:write'] };
const tools = [
  { name: 'get_focus_recommendations', description: 'Read AI-curated question IDs scheduled for a given day, without exposing answer keys.', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' }, date: { type: 'string' } }, required: ['user_id', 'exam', 'date'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.read }] },
  { name: 'save_focus_recommendations', description: 'Publish a dated AI-curated queue of existing gradable question IDs.', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' }, date: { type: 'string' }, title: { type: 'string' }, rationale: { type: 'string' }, question_ids: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'integer' } } }, required: ['user_id', 'exam', 'date', 'title', 'question_ids'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.write }] },
  { name: 'list_study_users', description: 'List users, certifications and question counts.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.read }] },
  { name: 'get_study_context', description: 'Read question text, subject, status, attempts and exam settings. Does not disclose answer keys.', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['user_id', 'exam'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.read }] },
  { name: 'get_study_ai_export', description: 'Read paginated study analytics from vw_study_ai_export (no answer keys).', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' }, offset: { type: 'integer', minimum: 0, maximum: 100000 }, limit: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['user_id', 'exam'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.read }] },
  { name: 'get_topic_performance', description: 'Aggregate pending, correct, incorrect and review questions by topic.', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' } }, required: ['user_id', 'exam'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.read }] },
  { name: 'get_learning_feedback', description: 'Read student self-reported learning difficulties.', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' } }, required: ['user_id', 'exam'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.read }] },
  { name: 'get_study_schedule', description: 'Get saved topics and future daily study queues.', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' } }, required: ['user_id', 'exam'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.read }] },
  { name: 'classify_question_topics', description: 'Save AI-reviewed study topics via immutable question versioning, without editing answers.', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' }, overwrite: { type: 'boolean' }, classifications: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', properties: { question_id: { type: 'integer' }, topic: { type: 'string' } }, required: ['question_id', 'topic'], additionalProperties: false } } }, required: ['user_id', 'exam', 'classifications'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.write }] },
  { name: 'save_study_schedule', description: 'Save future daily question queues and one primary topic per day.', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, exam: { type: 'string' }, days: { type: 'array', minItems: 1, maxItems: 60, items: { type: 'object', properties: { date: { type: 'string' }, topic: { type: 'string' }, new_ids: { type: 'array', items: { type: 'integer' } }, review_ids: { type: 'array', items: { type: 'integer' } } }, required: ['date', 'topic', 'new_ids', 'review_ids'], additionalProperties: false } } }, required: ['user_id', 'exam', 'days'], additionalProperties: false }, securitySchemes: [{ type: 'oauth2', scopes: scopes.write }] },
];

const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
function constantEqual(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }
function auth(req) {
  const bearer = String(req.headers?.authorization || '').match(/^Bearer (.+)$/i)?.[1];
  if (!bearer) return null;
  const legacy = process.env.MCP_STUDY_TOKEN;
  if (legacy && constantEqual(bearer, legacy)) return { scope: 'study:read study:write', sub: 'mcp-admin' };
  return oauth.verifyAccessToken(bearer);
}
function parseParams(args) {
  if (!args || typeof args.user_id !== 'string' || !args.user_id.trim() || typeof args.exam !== 'string' || !normalizeExamCode(args.exam)) {
    throw Error('user_id e exam sao obrigatorios');
  }
  const uid = cleanUid(args.user_id), exam = cleanExam(args.exam);
  if (uid !== args.user_id.trim().toLowerCase()) throw Error('user_id invalido');
  return { uid, exam };
}
function dateValid(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T12:00:00Z');
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}
const todayUTC = () => new Date().toISOString().slice(0, 10);

async function callTool(name, args) {
  const pool = getPool();

  if (name === 'list_study_users') {
    const r = await pool.query(
      `SELECT u.handle AS user_id, c.code AS exam,
              COUNT(DISTINCT qc.question_id)::int AS total_questions
       FROM users u
       JOIN user_certifications uc ON uc.user_id = u.id AND (uc.ends_at IS NULL OR uc.ends_at > now())
       JOIN certifications c ON (uc.certification_id IS NULL OR uc.certification_id = c.id)
       LEFT JOIN question_certifications qc ON qc.certification_id = c.id
       WHERE u.status = 'active'
       GROUP BY u.handle, c.code
       ORDER BY u.handle, c.code
       LIMIT 200`
    );
    return r.rows;
  }

  const { uid, exam } = parseParams(args);
  const user = await getUserByHandle(uid);
  if (!user) throw Error('Usuario nao encontrado');
  const certId = await resolveCertificationId(exam);

  if (name === 'get_focus_recommendations') {
    if (!dateValid(args.date)) throw Error('Data invalida');
    return withUserContext(user.id, async (client) => {
      const r = await client.query(
        `SELECT id, title, rationale FROM study_ai_focus_queues WHERE user_id = $1 AND certification_id = $2 AND study_date = $3`,
        [user.id, certId, args.date]
      );
      if (!r.rowCount) return { user_id: uid, exam, date: args.date, queue: null };
      const items = await client.query(`SELECT question_id FROM study_ai_focus_queue_items WHERE queue_id = $1 ORDER BY position`, [r.rows[0].id]);
      return { user_id: uid, exam, date: args.date, queue: { title: r.rows[0].title, rationale: r.rows[0].rationale, question_ids: items.rows.map(x => Number(x.question_id)) } };
    });
  }

  if (name === 'save_focus_recommendations') {
    const ids = args.question_ids;
    if (!dateValid(args.date)) throw Error('Data invalida');
    if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 200) throw Error('Titulo invalido');
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
      throw Error('IDs invalidos ou duplicados');
    }
    return withUserContext(user.id, async (client) => {
      const valid = await client.query(
        `SELECT q.id FROM question_certifications qc JOIN questions q ON q.id = qc.question_id AND q.status = 'published'
         WHERE qc.certification_id = $1 AND q.id = ANY($2::bigint[])`,
        [certId, ids]
      );
      if (valid.rowCount !== ids.length) throw Error('Questao desconhecida ou nao pertencente a certificacao');
      const fq = await client.query(
        `INSERT INTO study_ai_focus_queues(user_id, certification_id, study_date, title, rationale, updated_at)
         VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (user_id, certification_id, study_date)
         DO UPDATE SET title = EXCLUDED.title, rationale = EXCLUDED.rationale, updated_at = now()
         RETURNING id`,
        [user.id, certId, args.date, args.title.trim(), args.rationale || null]
      );
      const qid = fq.rows[0].id;
      await client.query(`DELETE FROM study_ai_focus_queue_items WHERE queue_id = $1`, [qid]);
      for (let i = 0; i < ids.length; i++) {
        await client.query(`INSERT INTO study_ai_focus_queue_items(queue_id, position, question_id) VALUES ($1,$2,$3)`, [qid, i, ids[i]]);
      }
      return { user_id: uid, exam, date: args.date, saved_questions: ids.length, question_ids: ids };
    });
  }

  if (name === 'get_study_context') {
    const offset = args.offset === undefined ? 0 : args.offset;
    const limit = args.limit === undefined ? 50 : args.limit;
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('Paginacao invalida');
    return withUserContext(user.id, async (client) => {
      const r = await client.query(
        `SELECT q.id AS question_id, COALESCE(t.name, 'Outro') AS topic, qv.difficulty,
                COALESCE(uq.status, 'pendente') AS status, qv.question_type, LEFT(qv.stem, 4000) AS question,
                uq.last_reviewed_at AS last_reviewed, to_char(p.exam_date, 'YYYY-MM-DD') AS exam_date, p.study_days,
                (SELECT COUNT(*)::int FROM question_attempts a WHERE a.user_id = $1 AND a.certification_id = $2 AND a.question_id = q.id) AS attempts,
                (SELECT COUNT(*)::int FROM question_attempts a WHERE a.user_id = $1 AND a.certification_id = $2 AND a.question_id = q.id AND a.is_correct) AS correct_attempts,
                (SELECT COUNT(*)::int FROM question_attempts a WHERE a.user_id = $1 AND a.certification_id = $2 AND a.question_id = q.id AND NOT a.is_correct) AS wrong_attempts
         FROM question_certifications qc
         JOIN questions q ON q.id = qc.question_id AND q.status = 'published'
         JOIN question_versions qv ON qv.id = q.current_version_id
         LEFT JOIN topics t ON t.id = qv.topic_id
         LEFT JOIN user_questions uq ON uq.user_id = $1 AND uq.question_id = q.id
         LEFT JOIN study_plans p ON p.user_id = $1 AND p.certification_id = $2
         WHERE qc.certification_id = $2
         ORDER BY q.id LIMIT $3 OFFSET $4`,
        [user.id, certId, limit, offset]
      );
      return { user_id: uid, exam, offset, limit, rows: r.rows };
    });
  }

  if (name === 'get_study_ai_export') {
    const offset = args.offset === undefined ? 0 : args.offset;
    const limit = args.limit === undefined ? 50 : args.limit;
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('Paginacao invalida');
    return withUserContext(user.id, async (client) => {
      const r = await client.query(
        `SELECT * FROM vw_study_ai_export
         WHERE user_id = $1 AND exam = $2 AND lower(ltrim(COALESCE(topic, ''))) NOT LIKE 'decoreba%'
         ORDER BY question_id LIMIT $3 OFFSET $4`,
        [uid, exam, limit, offset]
      );
      return { user_id: uid, exam, offset, limit, rows: r.rows };
    });
  }

  if (name === 'get_topic_performance') {
    return withUserContext(user.id, async (client) => {
      const r = await client.query(
        `SELECT topic,
                COUNT(*)::int AS total_questions,
                COUNT(*) FILTER (WHERE status = 'pendente' OR last_attempt_at IS NULL)::int AS pending,
                COUNT(*) FILTER (WHERE status = 'errei')::int AS incorrect,
                COUNT(*) FILTER (WHERE status = 'revisar')::int AS review,
                COUNT(*) FILTER (WHERE status = 'acertei')::int AS correct,
                COALESCE(SUM(total_attempts), 0)::int AS attempts,
                COALESCE(SUM(correct_attempts), 0)::int AS correct_attempts,
                COALESCE(SUM(wrong_attempts), 0)::int AS wrong_attempts
         FROM v_question_performance
         WHERE user_pk = $1 AND exam = $2 AND lower(ltrim(COALESCE(topic, ''))) NOT LIKE 'decoreba%'
         GROUP BY topic
         ORDER BY wrong_attempts DESC, pending DESC, topic LIMIT 100`,
        [user.id, exam]
      );
      return { user_id: uid, exam, topics: r.rows };
    });
  }

  if (name === 'get_learning_feedback') {
    return withUserContext(user.id, async (client) => {
      const r = await client.query(
        `SELECT id, topic, difficulty_level, comment, question_id, created_at, updated_at
         FROM study_learning_feedback
         WHERE user_id = $1 AND certification_id = $2 AND NOT is_resolved
         ORDER BY updated_at DESC LIMIT 100`,
        [user.id, certId]
      );
      return { user_id: uid, exam, feedback: r.rows };
    });
  }

  if (name === 'get_study_schedule') {
    return withUserContext(user.id, async (client) => {
      const p = await client.query(`SELECT to_char(exam_date, 'YYYY-MM-DD') AS exam_date, study_days FROM study_plans WHERE user_id = $1 AND certification_id = $2`, [user.id, certId]);
      const qs = await client.query(
        `SELECT q.id, to_char(q.study_date, 'YYYY-MM-DD') AS date,
                COALESCE(array_agg(i.question_id ORDER BY i.position) FILTER (WHERE i.kind = 'new'), '{}') AS new_ids,
                COALESCE(array_agg(i.question_id ORDER BY i.position) FILTER (WHERE i.kind = 'review'), '{}') AS review_ids
         FROM study_daily_queues q
         LEFT JOIN study_daily_queue_items i ON i.queue_id = q.id
         WHERE q.user_id = $1 AND q.certification_id = $2 AND q.study_date >= $3
         GROUP BY q.id, q.study_date ORDER BY q.study_date LIMIT 90`,
        [user.id, certId, todayUTC()]
      );
      const t = await client.query(
        `SELECT to_char(study_date, 'YYYY-MM-DD') AS date, topic FROM study_daily_topics WHERE user_id = $1 AND certification_id = $2 AND study_date >= $3`,
        [user.id, certId, todayUTC()]
      );
      const topicMap = new Map(t.rows.map(x => [x.date, x.topic]));
      return {
        user_id: uid, exam,
        plan: p.rows[0] || null,
        days: qs.rows.map(d => ({ date: d.date, topic: topicMap.get(d.date) || null, new_ids: d.new_ids.map(Number), review_ids: d.review_ids.map(Number) })),
        write_preflight: { engine: 'postgresql', classification_ready: true, schedule_ready: true },
      };
    });
  }

  if (name === 'classify_question_topics') {
    const items = args.classifications;
    if (!Array.isArray(items) || !items.length || items.length > 100) throw Error('Classificacoes invalidas');
    let saved = 0;
    for (const x of items) {
      if (!x || !Number.isSafeInteger(x.question_id) || x.question_id <= 0 || typeof x.topic !== 'string' || !x.topic.trim()) throw Error('Questao ou assunto invalido');
      const v = await createQuestionVersion({ actorUserId: user.id, questionId: x.question_id, examCode: exam, patch: { topic: x.topic.trim() } });
      if (v) saved++;
    }
    return { user_id: uid, exam, saved, skipped: items.length - saved };
  }

  if (name === 'save_study_schedule') {
    const days = args.days;
    if (!Array.isArray(days) || !days.length || days.length > 60) throw Error('Dias invalidos');
    const today = todayUTC();
    return withUserContext(user.id, async (client) => {
      for (const d of days) {
        if (!d || !dateValid(d.date) || d.date <= today) throw Error('Data invalida ou nao futura');
        const qRow = await client.query(
          `INSERT INTO study_daily_queues(user_id, certification_id, study_date)
           VALUES ($1,$2,$3) ON CONFLICT (user_id, certification_id, study_date) DO UPDATE SET study_date = study_daily_queues.study_date RETURNING id`,
          [user.id, certId, d.date]
        );
        const qid = qRow.rows[0].id;
        await client.query(`DELETE FROM study_daily_queue_items WHERE queue_id = $1`, [qid]);
        for (let i = 0; i < (d.new_ids || []).length; i++) {
          await client.query(`INSERT INTO study_daily_queue_items(queue_id, kind, position, question_id) VALUES ($1,'new',$2,$3)`, [qid, i, d.new_ids[i]]);
        }
        for (let i = 0; i < (d.review_ids || []).length; i++) {
          await client.query(`INSERT INTO study_daily_queue_items(queue_id, kind, position, question_id) VALUES ($1,'review',$2,$3)`, [qid, i, d.review_ids[i]]);
        }
        await client.query(
          `INSERT INTO study_daily_topics(user_id, certification_id, study_date, topic, updated_at)
           VALUES ($1,$2,$3,$4,now())
           ON CONFLICT (user_id, certification_id, study_date) DO UPDATE SET topic = EXCLUDED.topic, updated_at = now()`,
          [user.id, certId, d.date, d.topic.trim()]
        );
      }
      return { user_id: uid, exam, saved_days: days.length, topics: days.map(d => ({ date: d.date, topic: d.topic })) };
    });
  }

  throw Error('Ferramenta desconhecida');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const identity = auth(req);
  if (!identity) {
    res.setHeader('WWW-Authenticate', 'Bearer resource_metadata="' + oauth.origin + '/.well-known/oauth-protected-resource", scope="study:read study:write"');
    return res.status(401).json({ error: 'Autenticacao OAuth necessaria' });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST (MCP stateless)' });
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.jsonrpc !== '2.0') return res.status(400).json(rpcError(null, -32600, 'Invalid Request'));
  const { id, method } = body;
  if (id === undefined || id === null) return res.status(202).end();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (method === 'initialize') return res.json(reply(id, { protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'guia-estudos-postgresql', version: '2.0.0' } }));
  if (method === 'ping') return res.json(reply(id, {}));
  if (method === 'tools/list') return res.json(reply(id, { tools }));
  if (method === 'tools/call') {
    const name = body.params?.name, args = body.params?.arguments || {};
    const tool = tools.find(t => t.name === name);
    if (!tool) return res.json(rpcError(id, -32602, 'Ferramenta desconhecida'));
    const granted = new Set(String(identity.scope || '').split(' ').filter(Boolean));
    if (!tool.securitySchemes[0].scopes.every(scope => granted.has(scope))) {
      res.setHeader('WWW-Authenticate', 'Bearer error="insufficient_scope", scope="study:read study:write", resource_metadata="' + oauth.origin + '/.well-known/oauth-protected-resource"');
      return res.status(403).json({ error: 'insufficient_scope' });
    }
    try {
      const result = await callTool(name, args);
      if (name === 'get_study_schedule') result.oauth_permissions = { study_read: granted.has('study:read'), study_write: granted.has('study:write') };
      return res.json(reply(id, { content: [{ type: 'text', text: JSON.stringify(result) }] }));
    } catch (e) {
      console.error('[study-mcp]', { tool: name, code: e?.code || null, message: String(e?.message || e).slice(0, 300) });
      return res.json(reply(id, { isError: true, content: [{ type: 'text', text: e.message || 'Falha na operacao PostgreSQL.' }] }));
    }
  }
  return res.json(rpcError(id, -32601, 'Method not found'));
};
