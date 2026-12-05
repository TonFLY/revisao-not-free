-- smoke test do schema: isolamento RLS, imutabilidade e historico
\set ON_ERROR_STOP on
INSERT INTO certifications(code,name) VALUES ('DP-600','Fabric Analytics Engineer');
INSERT INTO users(handle,display_name) VALUES ('wellington','Wellington'),('thiago','Thiago');
INSERT INTO questions(status,origin) VALUES ('published','real');
INSERT INTO question_versions(question_id,version_no,fingerprint,question_type,stem,answer_key)
  VALUES (1,1,repeat('a',64),'single_choice','Q?','["B"]');
UPDATE questions SET current_version_id=1 WHERE id=1;
INSERT INTO question_options(version_id,option_key,position,body) VALUES (1,'A',0,'a'),(1,'B',1,'b');
INSERT INTO question_certifications VALUES (1,1,NULL);

SET ROLE revisao_app;
SET app.user_id = '1';
INSERT INTO question_attempts(user_id,question_id,question_version_id,certification_id,selected,correct_snapshot,is_correct)
  VALUES (1,1,1,1,'["B"]','["B"]',true);
SELECT 'wellington_ve=' || count(*) FROM question_attempts;
SET app.user_id = '2';
SELECT 'thiago_ve=' || count(*) FROM question_attempts;
DO $$ BEGIN
  BEGIN INSERT INTO question_attempts(user_id,question_id,question_version_id,certification_id,is_correct) VALUES (1,1,1,1,true);
    RAISE EXCEPTION 'RLS falhou: thiago inseriu como wellington';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK: insert cruzado bloqueado'; END;
END $$;
DO $$ BEGIN
  BEGIN UPDATE question_attempts SET is_correct=false;
    RAISE EXCEPTION 'append-only falhou';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK: UPDATE de tentativa negado'; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  BEGIN UPDATE question_versions SET stem='mudou' WHERE id=1; RAISE EXCEPTION 'imutabilidade falhou';
  EXCEPTION WHEN restrict_violation THEN RAISE NOTICE 'OK: versao imutavel'; END;
END $$;
-- nova versao nao altera a tentativa antiga
INSERT INTO question_versions(question_id,version_no,fingerprint,question_type,stem,answer_key)
  VALUES (1,2,repeat('b',64),'single_choice','Q corrigida?','["A"]');
UPDATE questions SET current_version_id=2 WHERE id=1;
SELECT 'tentativa_antiga_correta=' || is_correct || ' snapshot=' || correct_snapshot FROM question_attempts;
SELECT 'versoes=' || count(*) || ' questoes=' || (SELECT count(*) FROM questions) FROM question_versions;
