-- Bytes use PostgreSQL, the application's existing asset storage (question_assets.data).
-- Staging receipts survive upload/import failures and support deterministic retries.
CREATE TABLE certiace_media (
  asset_key char(64) PRIMARY KEY,
  exam text NOT NULL REFERENCES certifications(code),
  question_id text NOT NULL,
  reference text NOT NULL,
  sha256 char(64) NOT NULL,
  mime_type text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 3145728),
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (exam, question_id, reference, sha256)
);
CREATE TABLE certiace_import_log (
  exam text NOT NULL,
  question_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('uploaded','imported','failed')),
  question_ids jsonb,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (exam, question_id)
);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='revisao_app') THEN
    GRANT SELECT, INSERT ON certiace_media TO revisao_app;
    GRANT SELECT, INSERT, UPDATE ON certiace_import_log TO revisao_app;
  END IF;
END $$;
