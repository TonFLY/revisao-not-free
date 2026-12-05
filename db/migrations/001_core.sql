-- 001_core.sql — modelo normalizado (PostgreSQL 17)
-- Catalogo global de questoes separado do progresso individual.
-- Idempotente nao: cada migration roda uma vez, registrada em schema_migrations pelo runner.

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% em % e proibido (historico imutavel)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'restrict_violation'; END $$;

-- ===================== identidade e acesso =====================
CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id     uuid        NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  handle        text        NOT NULL CHECK (handle ~ '^[a-z0-9_-]{1,100}$'),
  display_name  text        NOT NULL,
  email         text        CHECK (email IS NULL OR position('@' in email) > 1),
  password_hash text,
  status        text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_handle_uq ON users (lower(handle));
CREATE UNIQUE INDEX users_email_uq  ON users (lower(email)) WHERE email IS NOT NULL;
CREATE TRIGGER users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE roles (
  id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z_]+$'),
  description text
);
CREATE TABLE user_roles (
  user_id    bigint      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id    smallint    NOT NULL REFERENCES roles(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by bigint      REFERENCES users(id),
  PRIMARY KEY (user_id, role_id)
);
INSERT INTO roles(code, description) VALUES
  ('student','Usuario comum'), ('admin','Administrador'), ('editor','Editor do catalogo');

-- ===================== certificacoes e taxonomia =====================
CREATE TABLE certifications (
  id         smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{2,4}-[0-9]{3}$'),
  name       text NOT NULL,
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active','hidden','retired')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE certification_domains (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  certification_id smallint NOT NULL REFERENCES certifications(id),
  code             text NOT NULL,
  name             text NOT NULL,
  UNIQUE (certification_id, code)
);
CREATE TABLE topics (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  certification_id smallint NOT NULL REFERENCES certifications(id),
  name             text NOT NULL,
  UNIQUE (certification_id, name)
);

-- ===================== conteudo global =====================
CREATE TABLE case_studies (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  certification_id smallint NOT NULL REFERENCES certifications(id),
  fingerprint      char(64) NOT NULL UNIQUE,
  legacy_case_key  text,
  title            text NOT NULL,
  document         jsonb NOT NULL,           -- estrutura realmente dinamica (abas, anexos, enunciados)
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','published','retired')),
  license_status   text NOT NULL DEFAULT 'unreviewed' CHECK (license_status IN ('unreviewed','authorized','restricted','rejected')),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE questions (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id          uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','published','retired')),
  origin             text NOT NULL DEFAULT 'legacy' CHECK (origin IN ('legacy','real','ai','import','editorial')),
  license_status     text NOT NULL DEFAULT 'unreviewed' CHECK (license_status IN ('unreviewed','authorized','restricted','rejected')),
  current_version_id bigint,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER questions_updated BEFORE UPDATE ON questions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE question_versions (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question_id      bigint   NOT NULL REFERENCES questions(id),
  version_no       integer  NOT NULL CHECK (version_no >= 1),
  fingerprint      char(64) NOT NULL,        -- SHA-256 do conteudo normalizado
  question_type    text     NOT NULL CHECK (question_type IN
    ('single_choice','multi_select','hotspot_dropdown','build_list','drag_drop','hot_area','yes_no_matrix')),
  stem             text     NOT NULL,
  interaction      jsonb,                    -- estrutura de interacao (drag/drop, hot area, matriz)
  answer_key       jsonb    NOT NULL,        -- gabarito; nunca exposto ao cliente antes da resposta
  points           numeric(6,2) NOT NULL DEFAULT 1 CHECK (points >= 0),
  realism_level    smallint NOT NULL DEFAULT 1 CHECK (realism_level BETWEEN 1 AND 5),
  difficulty       text     NOT NULL DEFAULT 'medio' CHECK (difficulty IN ('facil','medio','dificil')),
  topic_id         integer  REFERENCES topics(id),
  domain_id        integer  REFERENCES certification_domains(id),
  case_study_id    bigint   REFERENCES case_studies(id),
  explanation      text,
  why_correct      text,
  exam_keyword     text,
  memory_rule      text,
  trap             text,
  source_name      text,
  source_url       text,
  verified         boolean  NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, version_no),
  UNIQUE (question_id, fingerprint)
);
CREATE INDEX question_versions_fp_ix ON question_versions (fingerprint);
CREATE INDEX question_versions_case_ix ON question_versions (case_study_id) WHERE case_study_id IS NOT NULL;
CREATE INDEX question_versions_topic_ix ON question_versions (topic_id);
-- conteudo de uma versao nunca muda: corrigir = nova versao
CREATE TRIGGER question_versions_immutable BEFORE UPDATE OR DELETE ON question_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
ALTER TABLE questions ADD CONSTRAINT questions_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES question_versions(id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE question_options (
  version_id bigint   NOT NULL REFERENCES question_versions(id),
  option_key text     NOT NULL CHECK (option_key ~ '^[A-Z]{1,2}$'),
  position   smallint NOT NULL CHECK (position >= 0),
  body       text     NOT NULL,
  why_wrong  text,
  PRIMARY KEY (version_id, option_key),
  UNIQUE (version_id, position)
);
CREATE TRIGGER question_options_immutable BEFORE UPDATE OR DELETE ON question_options
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE question_certifications (
  question_id      bigint   NOT NULL REFERENCES questions(id),
  certification_id smallint NOT NULL REFERENCES certifications(id),
  domain_id        integer  REFERENCES certification_domains(id),
  PRIMARY KEY (question_id, certification_id)
);
CREATE INDEX question_certifications_cert_ix ON question_certifications (certification_id, question_id);

CREATE TABLE question_assets (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version_id  bigint   NOT NULL REFERENCES question_versions(id),
  kind        text     NOT NULL CHECK (kind IN ('image','attachment')),
  mime_type   text     NOT NULL,
  sha256      char(64) NOT NULL,
  byte_size   integer  NOT NULL CHECK (byte_size >= 0),
  storage_uri text,
  data        bytea,
  alt_text    text,
  CHECK (storage_uri IS NOT NULL OR data IS NOT NULL),
  UNIQUE (version_id, sha256)
);

CREATE TABLE question_comments (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question_id       bigint NOT NULL REFERENCES questions(id),
  option_key        text   NOT NULL CHECK (option_key ~ '^[A-Z]{1,2}$'),
  author_user_id    bigint REFERENCES users(id),
  author_name       text   NOT NULL,
  body              text   NOT NULL CHECK (char_length(btrim(body)) BETWEEN 3 AND 1500),
  delete_token_hash char(64),
  created_at        timestamptz NOT NULL DEFAULT now(),
  legacy_id         bigint UNIQUE
);
CREATE INDEX question_comments_lookup_ix ON question_comments (question_id, option_key, created_at DESC);

-- ===================== acesso comercial =====================
CREATE TABLE user_certifications (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          bigint   NOT NULL REFERENCES users(id),
  certification_id smallint REFERENCES certifications(id),   -- NULL = todas (assinatura)
  source           text     NOT NULL CHECK (source IN ('legacy','manual','admin','purchase','subscription')),
  starts_at        timestamptz NOT NULL DEFAULT now(),
  ends_at          timestamptz,
  payment_ref      text,                                     -- referencia Mercado Pago (futuro)
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX user_certifications_lookup_ix ON user_certifications (user_id, certification_id, ends_at);
CREATE UNIQUE INDEX user_certifications_payment_uq ON user_certifications (payment_ref) WHERE payment_ref IS NOT NULL;

-- ===================== progresso individual =====================
CREATE TABLE user_questions (
  user_id           bigint NOT NULL REFERENCES users(id),
  question_id       bigint NOT NULL REFERENCES questions(id),
  status            text   NOT NULL DEFAULT 'pendente',
  favorite          boolean NOT NULL DEFAULT false,
  discarded_options text[] NOT NULL DEFAULT '{}',
  first_seen_at     timestamptz NOT NULL DEFAULT now(),
  last_reviewed_at  timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, question_id)
);
CREATE INDEX user_questions_status_ix ON user_questions (user_id, status);
CREATE INDEX user_questions_fav_ix ON user_questions (user_id) WHERE favorite;
CREATE TRIGGER user_questions_updated BEFORE UPDATE ON user_questions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE exam_sessions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          bigint   NOT NULL REFERENCES users(id),
  certification_id smallint NOT NULL REFERENCES certifications(id),
  mode             text     NOT NULL,
  status           text     NOT NULL,
  question_count   integer  NOT NULL CHECK (question_count >= 0),
  duration_minutes integer,
  started_at       timestamptz NOT NULL,
  submitted_at     timestamptz,
  points_earned    numeric(10,2),
  points_max       numeric(10,2),
  raw_score_pct    numeric(6,2),
  legacy_session_id uuid UNIQUE
);
CREATE INDEX exam_sessions_user_ix ON exam_sessions (user_id, certification_id, started_at DESC);

CREATE TABLE exam_session_questions (
  session_id          uuid     NOT NULL REFERENCES exam_sessions(id),
  position            integer  NOT NULL CHECK (position >= 1),
  question_id         bigint   NOT NULL REFERENCES questions(id),
  question_version_id bigint   NOT NULL REFERENCES question_versions(id),
  answer              jsonb,
  marked_for_review   boolean  NOT NULL DEFAULT false,
  answered_at         timestamptz,
  response_ms         integer,
  is_correct          boolean,
  points_earned       numeric(10,2),
  points_max          numeric(10,2),
  PRIMARY KEY (session_id, position)
);
CREATE INDEX exam_session_questions_q_ix ON exam_session_questions (question_id);

CREATE TABLE question_attempts (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id             bigint   NOT NULL REFERENCES users(id),
  question_id         bigint   NOT NULL REFERENCES questions(id),
  question_version_id bigint   NOT NULL REFERENCES question_versions(id),
  certification_id    smallint NOT NULL REFERENCES certifications(id),
  question_type       text,
  selected            jsonb,
  correct_snapshot    jsonb,                 -- gabarito vigente no momento: tentativa historica nao muda
  is_correct          boolean  NOT NULL,
  points_earned       numeric(10,2),
  points_max          numeric(10,2),
  study_mode          text,
  exam_session_id     uuid REFERENCES exam_sessions(id),
  response_ms         integer,
  answered_at         timestamptz NOT NULL DEFAULT now(),
  legacy_attempt_id   bigint UNIQUE
);
CREATE INDEX question_attempts_user_q_ix    ON question_attempts (user_id, question_id, answered_at DESC);
CREATE INDEX question_attempts_user_cert_ix ON question_attempts (user_id, certification_id, answered_at DESC);
CREATE INDEX question_attempts_session_ix   ON question_attempts (exam_session_id) WHERE exam_session_id IS NOT NULL;
CREATE TRIGGER question_attempts_no_update BEFORE UPDATE OR DELETE ON question_attempts
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE case_study_attempts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES users(id),
  case_study_id bigint NOT NULL REFERENCES case_studies(id),
  attempt_uuid  uuid   NOT NULL,
  question_ref  text   NOT NULL,             -- id interno da questao dentro do documento do caso
  selected      jsonb  NOT NULL,
  is_correct    boolean NOT NULL,
  answered_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, case_study_id, attempt_uuid)
);
CREATE INDEX case_study_attempts_ix ON case_study_attempts (user_id, case_study_id, question_ref, answered_at DESC);

-- ===================== planejamento de estudos =====================
CREATE TABLE study_plans (
  user_id          bigint   NOT NULL REFERENCES users(id),
  certification_id smallint NOT NULL REFERENCES certifications(id),
  exam_date        date     NOT NULL,
  study_days       smallint[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}' CHECK (study_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, certification_id)
);
CREATE TRIGGER study_plans_updated BEFORE UPDATE ON study_plans FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE study_daily_queues (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          bigint   NOT NULL REFERENCES users(id),
  certification_id smallint NOT NULL REFERENCES certifications(id),
  study_date       date     NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, certification_id, study_date)
);
CREATE TABLE study_daily_queue_items (
  queue_id    bigint   NOT NULL REFERENCES study_daily_queues(id) ON DELETE CASCADE,
  kind        text     NOT NULL CHECK (kind IN ('new','review')),
  position    integer  NOT NULL CHECK (position >= 0),
  question_id bigint   NOT NULL REFERENCES questions(id),
  PRIMARY KEY (queue_id, kind, position)
);
CREATE INDEX study_daily_queue_items_q_ix ON study_daily_queue_items (question_id);

CREATE TABLE study_daily_topics (
  user_id          bigint   NOT NULL REFERENCES users(id),
  certification_id smallint NOT NULL REFERENCES certifications(id),
  study_date       date     NOT NULL,
  topic            text     NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, certification_id, study_date)
);

CREATE TABLE study_ai_focus_queues (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          bigint   NOT NULL REFERENCES users(id),
  certification_id smallint NOT NULL REFERENCES certifications(id),
  study_date       date     NOT NULL,
  title            text     NOT NULL,
  rationale        text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, certification_id, study_date)
);
CREATE TABLE study_ai_focus_queue_items (
  queue_id    bigint  NOT NULL REFERENCES study_ai_focus_queues(id) ON DELETE CASCADE,
  position    integer NOT NULL CHECK (position >= 0),
  question_id bigint  NOT NULL REFERENCES questions(id),
  PRIMARY KEY (queue_id, position)
);

CREATE TABLE study_learning_feedback (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          bigint   NOT NULL REFERENCES users(id),
  certification_id smallint NOT NULL REFERENCES certifications(id),
  topic            text     NOT NULL,
  difficulty_level text     NOT NULL CHECK (difficulty_level IN ('difficulty','uncertain','review')),
  comment          text     CHECK (comment IS NULL OR char_length(comment) <= 1000),
  question_id      bigint   REFERENCES questions(id),
  is_resolved      boolean  NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  legacy_id        integer UNIQUE
);
CREATE INDEX study_learning_feedback_user_ix ON study_learning_feedback (user_id, certification_id, is_resolved, updated_at DESC);

CREATE TABLE study_notes (
  user_id    bigint PRIMARY KEY REFERENCES users(id),
  note_text  text   NOT NULL,
  version    bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE flashcards (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id            bigint   NOT NULL REFERENCES users(id),
  certification_id   smallint NOT NULL REFERENCES certifications(id),
  front              text     NOT NULL,
  back               text     NOT NULL,
  topic              text,
  source_question_id bigint   REFERENCES questions(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  legacy_id          integer UNIQUE
);
CREATE INDEX flashcards_user_ix ON flashcards (user_id, certification_id);
CREATE TABLE flashcard_progress (
  user_id       bigint NOT NULL REFERENCES users(id),
  flashcard_id  bigint NOT NULL REFERENCES flashcards(id) ON DELETE CASCADE,
  interval_days integer NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  ease          double precision NOT NULL DEFAULT 2.5,
  repetitions   integer NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  due_at        timestamptz NOT NULL DEFAULT now(),
  last_grade    text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, flashcard_id)
);
CREATE INDEX flashcard_progress_due_ix ON flashcard_progress (user_id, due_at);

CREATE TABLE lab_progress (
  user_id          bigint   NOT NULL REFERENCES users(id),
  certification_id smallint NOT NULL REFERENCES certifications(id),
  lab_id           text     NOT NULL,
  status           text     NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','completed')),
  completed        boolean  NOT NULL DEFAULT false,
  started_at       timestamptz,
  completed_at     timestamptz,
  last_opened_at   timestamptz,
  notes            text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, certification_id, lab_id)
);

-- ===================== MCP / OAuth =====================
CREATE TABLE mcp_user_map (
  auth_sub     text PRIMARY KEY,
  user_id      bigint NOT NULL REFERENCES users(id),
  display_name text,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE mcp_oauth_codes (
  code_hash    char(64) PRIMARY KEY,
  client_id    text NOT NULL,
  redirect_uri text NOT NULL,
  challenge    text NOT NULL,
  resource     text NOT NULL,
  scope        text NOT NULL,
  expires_at   timestamptz NOT NULL
);
CREATE TABLE mcp_oauth_refresh (
  token_hash char(64) PRIMARY KEY,
  client_id  text NOT NULL,
  resource   text NOT NULL,
  scope      text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX mcp_oauth_codes_exp_ix ON mcp_oauth_codes (expires_at);
CREATE INDEX mcp_oauth_refresh_exp_ix ON mcp_oauth_refresh (expires_at);

-- ===================== migracao e auditoria =====================
CREATE TABLE migration_runs (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at         timestamptz NOT NULL DEFAULT now(),
  finished_at        timestamptz,
  status             text NOT NULL DEFAULT 'running' CHECK (status IN ('running','succeeded','failed','rolled_back')),
  source_system      text NOT NULL,
  source_snapshot_at timestamptz,
  git_sha            text,
  params             jsonb NOT NULL DEFAULT '{}',
  metrics            jsonb NOT NULL DEFAULT '{}',
  error              text
);

CREATE TABLE legacy_question_map (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_system       text    NOT NULL,
  legacy_id           integer NOT NULL,
  legacy_user         text    NOT NULL,
  legacy_exam         text    NOT NULL,
  user_id             bigint  REFERENCES users(id),
  certification_id    smallint REFERENCES certifications(id),
  question_id         bigint  REFERENCES questions(id),
  question_version_id bigint  REFERENCES question_versions(id),
  fingerprint         char(64),
  result              text    NOT NULL CHECK (result IN ('mapped','merged_duplicate','conflict_review','rejected','excluded_scope')),
  notes               text,
  migration_run_id    bigint  REFERENCES migration_runs(id),
  UNIQUE (source_system, legacy_id)
);
CREATE INDEX legacy_question_map_q_ix ON legacy_question_map (question_id);

CREATE TABLE dedup_review_queue (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('answer_conflict','near_duplicate','option_order','case_mismatch')),
  group_key   text NOT NULL UNIQUE,
  legacy_ids  integer[] NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}',
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved','dismissed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_by bigint REFERENCES users(id),
  resolved_at timestamptz
);

CREATE TABLE audit_logs (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  actor_user_id bigint REFERENCES users(id),
  action        text NOT NULL,
  entity_type   text NOT NULL,
  entity_id     text,
  ip            inet,
  details       jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_logs_entity_ix ON audit_logs (entity_type, entity_id, occurred_at DESC);
CREATE INDEX audit_logs_actor_ix  ON audit_logs (actor_user_id, occurred_at DESC);
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ===================== Row-Level Security (isolamento por usuario) =====================
-- A aplicacao define SET LOCAL app.user_id = '<id autenticado>' em cada transacao.
CREATE OR REPLACE FUNCTION app_user_id() RETURNS bigint LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.user_id', true), '')::bigint $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['user_questions','exam_sessions','question_attempts','case_study_attempts','study_plans',
    'study_daily_queues','study_daily_topics','study_ai_focus_queues','study_learning_feedback','study_notes',
    'flashcards','flashcard_progress','lab_progress','user_certifications']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())', t || '_own', t);
  END LOOP;
END $$;
-- itens de simulado e filas: acesso via dono do pai
ALTER TABLE exam_session_questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY exam_session_questions_own ON exam_session_questions
  USING (EXISTS (SELECT 1 FROM exam_sessions s WHERE s.id = session_id AND s.user_id = app_user_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM exam_sessions s WHERE s.id = session_id AND s.user_id = app_user_id()));
ALTER TABLE study_daily_queue_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY study_daily_queue_items_own ON study_daily_queue_items
  USING (EXISTS (SELECT 1 FROM study_daily_queues q WHERE q.id = queue_id AND q.user_id = app_user_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM study_daily_queues q WHERE q.id = queue_id AND q.user_id = app_user_id()));
ALTER TABLE study_ai_focus_queue_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY study_ai_focus_queue_items_own ON study_ai_focus_queue_items
  USING (EXISTS (SELECT 1 FROM study_ai_focus_queues q WHERE q.id = queue_id AND q.user_id = app_user_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM study_ai_focus_queues q WHERE q.id = queue_id AND q.user_id = app_user_id()));

-- ===================== privilegios do papel da aplicacao =====================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'revisao_app') THEN
    -- catalogo: leitura
    GRANT SELECT ON certifications, certification_domains, topics, case_studies, questions, question_versions,
      question_options, question_certifications, question_assets, roles TO revisao_app;
    -- usuarios e papeis: leitura e cadastro (alteracao de papeis fica com o migrator/admin)
    GRANT SELECT, INSERT ON users, user_roles TO revisao_app;
    GRANT UPDATE (display_name, email, password_hash, status) ON users TO revisao_app;
    -- progresso: leitura e escrita; tentativas sao append-only (sem UPDATE/DELETE)
    GRANT SELECT, INSERT, UPDATE ON user_questions, exam_sessions, exam_session_questions, study_plans, study_daily_topics,
      study_ai_focus_queues, study_learning_feedback, study_notes, flashcards, flashcard_progress, lab_progress,
      study_daily_queues TO revisao_app;
    GRANT SELECT, INSERT, DELETE ON study_daily_queue_items, study_ai_focus_queue_items TO revisao_app;
    GRANT SELECT, INSERT ON question_attempts, case_study_attempts, question_comments, audit_logs TO revisao_app;
    GRANT DELETE ON question_comments TO revisao_app;
    GRANT SELECT ON user_certifications TO revisao_app;           -- concessao de acesso so pelo servidor de pagamentos/admin
    GRANT SELECT, INSERT, UPDATE, DELETE ON mcp_user_map, mcp_oauth_codes, mcp_oauth_refresh TO revisao_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO revisao_app;
  END IF;
END $$;
