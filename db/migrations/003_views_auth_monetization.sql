-- 003_views_auth_monetization.sql — sessoes de autenticacao, preparacao Mercado Pago e views analiticas

-- ===================== autenticacao (sessoes server-side) =====================
CREATE TABLE user_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      bigint      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   char(64)    NOT NULL UNIQUE,
  user_agent   text,
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX user_sessions_user_ix ON user_sessions (user_id, expires_at DESC);
CREATE INDEX user_sessions_exp_ix  ON user_sessions (expires_at) WHERE revoked_at IS NULL;

-- ===================== preparacao para monetizacao (Mercado Pago exclusivo) =====================
-- Sem cobrancas reais nesta fase; estrutura pronta para validacao server-side.
CREATE TABLE billing_plans (
  id               smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code             text    NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_-]+$'),
  name             text    NOT NULL,
  kind             text    NOT NULL CHECK (kind IN ('single_certification','all_access_subscription')),
  certification_id smallint REFERENCES certifications(id),
  price_cents      integer NOT NULL CHECK (price_cents > 0),
  currency         char(3) NOT NULL DEFAULT 'BRL' CHECK (currency = 'BRL'),
  duration_days    integer CHECK (duration_days IS NULL OR duration_days > 0),
  is_active        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'single_certification' AND certification_id IS NOT NULL) OR
         (kind = 'all_access_subscription' AND certification_id IS NULL))
);

CREATE TABLE payment_orders (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id             uuid    NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  user_id               bigint  NOT NULL REFERENCES users(id),
  plan_id               smallint NOT NULL REFERENCES billing_plans(id),
  provider              text    NOT NULL DEFAULT 'mercado_pago' CHECK (provider = 'mercado_pago'),
  provider_preference_id text   UNIQUE,
  provider_payment_id   text    UNIQUE,
  idempotency_key       text    NOT NULL UNIQUE,
  amount_cents          integer NOT NULL CHECK (amount_cents > 0),
  currency              char(3) NOT NULL DEFAULT 'BRL',
  status                text    NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','approved','rejected','cancelled','refunded','chargeback')),
  webhook_payload       jsonb,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  paid_at               timestamptz
);
CREATE INDEX payment_orders_user_ix ON payment_orders (user_id, created_at DESC);
CREATE TRIGGER payment_orders_updated BEFORE UPDATE ON payment_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE payment_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY payment_orders_own ON payment_orders
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

-- ===================== views analiticas (sem expor gabaritos) =====================
CREATE OR REPLACE VIEW v_question_performance AS
SELECT
  u.handle                                    AS user_id,
  u.id                                        AS user_pk,
  c.code                                      AS exam,
  q.id                                        AS question_id,
  COALESCE(t.name, 'Sem assunto')             AS topic,
  d.code                                      AS domain_code,
  qv.question_type,
  q.origin,
  qv.difficulty,
  COALESCE(uq.status, 'pendente')             AS status,
  COUNT(a.id)                                 AS total_attempts,
  COALESCE(SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END), 0) AS correct_attempts,
  COALESCE(SUM(CASE WHEN NOT a.is_correct THEN 1 ELSE 0 END), 0) AS wrong_attempts,
  CASE WHEN COUNT(a.id) = 0 THEN NULL
       ELSE ROUND(100.0 * SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) / COUNT(a.id), 2)
  END                                         AS historical_accuracy_pct,
  MAX(a.answered_at)                          AS last_attempt_at,
  MAX(CASE WHEN NOT a.is_correct THEN a.answered_at END) AS last_wrong_at,
  MAX(CASE WHEN a.is_correct THEN a.answered_at END)     AS last_correct_at
FROM users u
JOIN user_certifications uc
  ON uc.user_id = u.id
 AND (uc.ends_at IS NULL OR uc.ends_at > now())
JOIN certifications c
  ON (uc.certification_id IS NULL OR uc.certification_id = c.id)
JOIN question_certifications qc
  ON qc.certification_id = c.id
JOIN questions q
  ON q.id = qc.question_id AND q.status = 'published'
JOIN question_versions qv
  ON qv.id = q.current_version_id
LEFT JOIN topics t ON t.id = qv.topic_id
LEFT JOIN certification_domains d ON d.id = COALESCE(qc.domain_id, qv.domain_id)
LEFT JOIN user_questions uq ON uq.user_id = u.id AND uq.question_id = q.id
LEFT JOIN question_attempts a ON a.user_id = u.id AND a.question_id = q.id AND a.certification_id = c.id
GROUP BY u.handle, u.id, c.code, q.id, t.name, d.code, qv.question_type, q.origin, qv.difficulty, uq.status;

CREATE OR REPLACE VIEW vw_study_ai_export AS
SELECT
  v.user_id,
  v.exam,
  v.question_id,
  v.topic,
  v.domain_code,
  v.question_type,
  v.difficulty,
  v.status,
  v.total_attempts,
  v.correct_attempts,
  v.wrong_attempts,
  v.historical_accuracy_pct,
  v.last_attempt_at,
  v.last_wrong_at,
  v.last_correct_at,
  LEFT(qv.stem, 1500) AS stem_preview
FROM v_question_performance v
JOIN questions q ON q.id = v.question_id
JOIN question_versions qv ON qv.id = q.current_version_id;

CREATE OR REPLACE VIEW vw_study_ai_feedback_export AS
SELECT
  f.id,
  u.handle AS user_id,
  c.code   AS exam,
  f.topic,
  f.difficulty_level,
  f.comment,
  f.question_id,
  f.is_resolved,
  f.created_at,
  f.updated_at
FROM study_learning_feedback f
JOIN users u ON u.id = f.user_id
JOIN certifications c ON c.id = f.certification_id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'revisao_app') THEN
    GRANT SELECT, INSERT, UPDATE ON user_sessions TO revisao_app;
    GRANT SELECT ON billing_plans TO revisao_app;
    GRANT SELECT, INSERT ON payment_orders TO revisao_app;
    GRANT SELECT ON v_question_performance, vw_study_ai_export, vw_study_ai_feedback_export TO revisao_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO revisao_app;
  END IF;
END $$;
