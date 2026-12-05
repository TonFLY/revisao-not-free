-- 004_app_catalog_grants.sql — privilegios minimos adicionais para importacao/versionamento via API
-- e seed inicial de certificacoes basicas.

INSERT INTO certifications(code, name) VALUES
  ('DP-300', 'Administering Microsoft Azure SQL Solutions'),
  ('DP-600', 'Implementing Analytics Solutions Using Microsoft Fabric'),
  ('DP-700', 'Implementing Data Engineering Solutions Using Microsoft Fabric'),
  ('DP-800', 'Microsoft Fabric / Azure SQL (DP-800)')
ON CONFLICT (code) DO NOTHING;

-- Seed do administrador inicial (wellington) com acesso a todas as certificacoes
DO $$
DECLARE v_uid bigint; v_admin smallint; v_student smallint;
BEGIN
  INSERT INTO users(handle, display_name) VALUES ('wellington', 'Wellington')
  ON CONFLICT (lower(handle)) DO UPDATE SET display_name = users.display_name
  RETURNING id INTO v_uid;

  SELECT id INTO v_admin FROM roles WHERE code = 'admin';
  SELECT id INTO v_student FROM roles WHERE code = 'student';
  INSERT INTO user_roles(user_id, role_id) VALUES (v_uid, v_admin), (v_uid, v_student) ON CONFLICT DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM user_certifications WHERE user_id = v_uid AND certification_id IS NULL) THEN
    INSERT INTO user_certifications(user_id, certification_id, source) VALUES (v_uid, NULL, 'admin');
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'revisao_app') THEN
    -- Importacao e versionamento controlado pelo servidor (sem UPDATE/DELETE em question_versions/question_options/question_attempts)
    GRANT INSERT ON certifications, certification_domains, topics, case_studies,
      questions, question_versions, question_options, question_certifications,
      question_assets, dedup_review_queue TO revisao_app;
    GRANT SELECT ON dedup_review_queue, legacy_question_map TO revisao_app;
    GRANT UPDATE (current_version_id, status, license_status, updated_at) ON questions TO revisao_app;
    GRANT UPDATE (name) ON certifications, certification_domains, topics TO revisao_app;
    GRANT UPDATE (title, document, status) ON case_studies TO revisao_app;
    GRANT DELETE ON flashcards, flashcard_progress, study_learning_feedback TO revisao_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO revisao_app;
  END IF;
END $$;
