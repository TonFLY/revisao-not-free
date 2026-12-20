-- SaaS only: additive migration; never apply to the personal database.
-- Runtime revisao_app is NOT the owner and must have NOBYPASSRLS.
ALTER TABLE public.user_certifications ADD COLUMN revoked_at timestamptz;
ALTER TABLE public.user_certifications ADD COLUMN revoked_reason text;
CREATE INDEX user_certifications_active_ix
  ON public.user_certifications(user_id, certification_id, starts_at, ends_at)
  WHERE revoked_at IS NULL;

-- Invalid / absent context fails closed. The server alone sets the transaction-local GUC.
CREATE OR REPLACE FUNCTION public.app_user_id() RETURNS bigint LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN current_setting('app.user_id', true) ~ '^[1-9][0-9]{0,18}$'
   THEN CASE WHEN current_setting('app.user_id', true)::numeric <= 9223372036854775807
   THEN current_setting('app.user_id', true)::bigint ELSE NULL END ELSE NULL END
$$;

CREATE FUNCTION public.app_subject_active() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT EXISTS (SELECT 1 FROM public.users WHERE id = public.app_user_id() AND status = 'active')
$$;

-- Single source of truth: no role or uid supplied by the browser; no legacy grant.
-- Uses invoker permissions and existing RLS of user_certifications.
CREATE FUNCTION public.app_has_certification_access(p_cert smallint) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT public.app_subject_active()
 AND EXISTS (SELECT 1 FROM public.certifications WHERE id = p_cert AND status = 'active')
 AND (
   EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
           WHERE ur.user_id = public.app_user_id() AND r.code = 'admin')
   OR EXISTS (SELECT 1 FROM public.user_certifications uc
       WHERE uc.user_id = public.app_user_id()
         AND (uc.certification_id IS NULL OR uc.certification_id = p_cert)
         AND uc.source <> 'legacy' AND uc.revoked_at IS NULL
         AND uc.starts_at <= now() AND (uc.ends_at IS NULL OR uc.ends_at > now()))
 )
$$;

-- Existing permissive ownership policies are preserved. Restrictive policies are ANDed.
-- An expired grant hides premium progress without deleting history.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['exam_sessions','question_attempts','study_plans','study_daily_queues',
      'study_daily_topics','study_ai_focus_queues','study_learning_feedback','flashcards','lab_progress','study_chat_requests']
  LOOP
    EXECUTE format('CREATE POLICY saas_cert ON public.%I AS RESTRICTIVE USING (public.app_has_certification_access(certification_id)) WITH CHECK (public.app_has_certification_access(certification_id))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['user_questions','case_study_attempts','study_notes','flashcard_progress','payment_orders','user_certifications']
  LOOP
    EXECUTE format('CREATE POLICY saas_active ON public.%I AS RESTRICTIVE USING (public.app_subject_active()) WITH CHECK (public.app_subject_active())', t);
  END LOOP;
END $$;

CREATE POLICY saas_question ON public.user_questions AS RESTRICTIVE
 USING (EXISTS (SELECT 1 FROM public.question_certifications qc
   WHERE qc.question_id = user_questions.question_id AND public.app_has_certification_access(qc.certification_id)))
 WITH CHECK (EXISTS (SELECT 1 FROM public.question_certifications qc
   WHERE qc.question_id = user_questions.question_id AND public.app_has_certification_access(qc.certification_id)));

CREATE POLICY saas_case ON public.case_study_attempts AS RESTRICTIVE
 USING (EXISTS (SELECT 1 FROM public.case_studies cs WHERE cs.id = case_study_id
   AND public.app_has_certification_access(cs.certification_id)))
 WITH CHECK (EXISTS (SELECT 1 FROM public.case_studies cs WHERE cs.id = case_study_id
   AND public.app_has_certification_access(cs.certification_id)));

CREATE POLICY saas_flashcard ON public.flashcard_progress AS RESTRICTIVE
 USING (EXISTS (SELECT 1 FROM public.flashcards f WHERE f.id = flashcard_id AND f.user_id = flashcard_progress.user_id))
 WITH CHECK (EXISTS (SELECT 1 FROM public.flashcards f WHERE f.id = flashcard_id AND f.user_id = flashcard_progress.user_id));

-- Cross-reference integrity in addition to user ownership.
CREATE POLICY saas_attempt_refs ON public.question_attempts AS RESTRICTIVE FOR INSERT
 WITH CHECK (
   EXISTS (SELECT 1 FROM public.question_certifications qc
           WHERE qc.question_id = question_attempts.question_id AND qc.certification_id = question_attempts.certification_id)
   AND EXISTS (SELECT 1 FROM public.question_versions qv WHERE qv.id = question_version_id AND qv.question_id = question_attempts.question_id)
   AND (exam_session_id IS NULL OR EXISTS (SELECT 1 FROM public.exam_sessions es WHERE es.id = exam_session_id
       AND es.user_id = question_attempts.user_id AND es.certification_id = question_attempts.certification_id))
 );
CREATE POLICY saas_session_question_refs ON public.exam_session_questions AS RESTRICTIVE
 WITH CHECK (EXISTS (
   SELECT 1 FROM public.exam_sessions es
   JOIN public.question_certifications qc ON qc.certification_id = es.certification_id
   JOIN public.question_versions qv ON qv.question_id = qc.question_id
   WHERE es.id = session_id AND qc.question_id = exam_session_questions.question_id AND qv.id = question_version_id
 ));

-- Course-to-cert mapping is deliberately empty: only explicitly mapped courses can be released.
CREATE TABLE courses.course_certifications (
  course_id text NOT NULL REFERENCES courses.courses(course_id),
  certification_id smallint NOT NULL REFERENCES public.certifications(id),
  PRIMARY KEY(course_id, certification_id)
);
CREATE FUNCTION public.app_has_course_access(p_course text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, courses AS $$
 SELECT EXISTS (SELECT 1 FROM courses.course_certifications cc
   WHERE cc.course_id = p_course AND public.app_has_certification_access(cc.certification_id))
$$;
CREATE POLICY saas_course ON courses.module_progress AS RESTRICTIVE
 USING (EXISTS (SELECT 1 FROM courses.modules m WHERE m.module_id = module_progress.module_id AND public.app_has_course_access(m.course_id)))
 WITH CHECK (EXISTS (SELECT 1 FROM courses.modules m WHERE m.module_id = module_progress.module_id AND public.app_has_course_access(m.course_id)));
CREATE POLICY saas_course ON courses.lesson_progress AS RESTRICTIVE
 USING (EXISTS (SELECT 1 FROM courses.lessons l JOIN courses.modules m ON m.module_id = l.module_id
   WHERE l.lesson_id = lesson_progress.lesson_id AND public.app_has_course_access(m.course_id)))
 WITH CHECK (EXISTS (SELECT 1 FROM courses.lessons l JOIN courses.modules m ON m.module_id = l.module_id
   WHERE l.lesson_id = lesson_progress.lesson_id AND public.app_has_course_access(m.course_id)));

-- Owner-executed views must not bypass RLS. Also remove duplicate aggregate rows from
-- overlapping grants and ensure the context is checked even during owner queries.
CREATE OR REPLACE VIEW public.v_question_performance WITH (security_invoker = true) AS
SELECT u.handle AS user_id, u.id AS user_pk, c.code AS exam, q.id AS question_id,
 COALESCE(t.name,'Sem assunto') AS topic, d.code AS domain_code, qv.question_type, q.origin, qv.difficulty,
 COALESCE(uq.status,'pendente') AS status, COUNT(a.id) AS total_attempts,
 COALESCE(SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END),0) AS correct_attempts,
 COALESCE(SUM(CASE WHEN NOT a.is_correct THEN 1 ELSE 0 END),0) AS wrong_attempts,
 CASE WHEN COUNT(a.id)=0 THEN NULL ELSE ROUND(100.0*SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END)/COUNT(a.id),2) END AS historical_accuracy_pct,
 MAX(a.answered_at) AS last_attempt_at, MAX(CASE WHEN NOT a.is_correct THEN a.answered_at END) AS last_wrong_at,
 MAX(CASE WHEN a.is_correct THEN a.answered_at END) AS last_correct_at
FROM public.users u
JOIN public.certifications c ON public.app_has_certification_access(c.id)
JOIN public.question_certifications qc ON qc.certification_id=c.id
JOIN public.questions q ON q.id=qc.question_id AND q.status='published' AND q.license_status='authorized'
JOIN public.question_versions qv ON qv.id=q.current_version_id
LEFT JOIN public.topics t ON t.id=qv.topic_id
LEFT JOIN public.certification_domains d ON d.id=COALESCE(qc.domain_id,qv.domain_id)
LEFT JOIN public.user_questions uq ON uq.user_id=u.id AND uq.question_id=q.id
LEFT JOIN public.question_attempts a ON a.user_id=u.id AND a.question_id=q.id AND a.certification_id=c.id
WHERE u.id=public.app_user_id()
GROUP BY u.handle,u.id,c.code,q.id,t.name,d.code,qv.question_type,q.origin,qv.difficulty,uq.status;
ALTER VIEW public.vw_study_ai_export SET (security_invoker = true);
ALTER VIEW public.vw_study_ai_feedback_export SET (security_invoker = true);

-- Business role cannot assign itself admin or create paid grants. Registration has a
-- narrowly scoped SECURITY DEFINER function with fixed search_path and student-only role.
CREATE FUNCTION public.app_register_student(p_handle text, p_name text, p_email text, p_password_hash text)
RETURNS TABLE(id bigint, public_id uuid, handle text, display_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE new_id bigint;
BEGIN
 INSERT INTO public.users(handle,display_name,email,password_hash)
 VALUES(p_handle,p_name,p_email,p_password_hash) RETURNING users.id INTO new_id;
 INSERT INTO public.user_roles(user_id,role_id)
 SELECT new_id,r.id FROM public.roles r WHERE r.code='student';
 RETURN QUERY SELECT u.id,u.public_id,u.handle,u.display_name FROM public.users u WHERE u.id=new_id;
END $$;
REVOKE ALL ON FUNCTION public.app_register_student(text,text,text,text) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='revisao_app') THEN
   REVOKE INSERT, UPDATE, DELETE ON public.user_roles FROM revisao_app;
   REVOKE INSERT, UPDATE, DELETE ON public.users FROM revisao_app;
   REVOKE UPDATE (display_name,email,password_hash,status) ON public.users FROM revisao_app;
   REVOKE INSERT, UPDATE, DELETE ON public.user_certifications FROM revisao_app;
   REVOKE INSERT, UPDATE, DELETE ON public.payment_orders FROM revisao_app;
   GRANT EXECUTE ON FUNCTION public.app_register_student(text,text,text,text) TO revisao_app;
   GRANT SELECT ON courses.course_certifications TO revisao_app;
 END IF;
END $$;

-- Shared catalogue: RLS on read AND editorial write. The runtime is trusted to hold
-- raw answer keys for authorized content, but must never see other certification content.
CREATE FUNCTION public.app_is_editor() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT public.app_subject_active() AND EXISTS (
   SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id
   WHERE ur.user_id=public.app_user_id() AND r.code IN ('admin','editor'))
$$;

ALTER TABLE public.question_certifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY saas_catalog_read ON public.question_certifications FOR SELECT
 USING (public.app_is_editor() OR public.app_has_certification_access(certification_id));
CREATE POLICY saas_catalog_editor ON public.question_certifications FOR ALL
 USING (public.app_is_editor()) WITH CHECK (public.app_is_editor());

ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY saas_catalog_read ON public.questions FOR SELECT USING (
 (status='published' AND license_status='authorized' AND EXISTS (
   SELECT 1 FROM public.question_certifications qc WHERE qc.question_id=questions.id
     AND public.app_has_certification_access(qc.certification_id))));
CREATE POLICY saas_catalog_editor ON public.questions FOR ALL
 USING (public.app_is_editor()) WITH CHECK (public.app_is_editor());

ALTER TABLE public.question_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY saas_catalog_read ON public.question_versions FOR SELECT USING (
 EXISTS (SELECT 1 FROM public.questions q WHERE q.id=question_versions.question_id));
CREATE POLICY saas_catalog_editor ON public.question_versions FOR ALL
 USING (public.app_is_editor()) WITH CHECK (public.app_is_editor());

ALTER TABLE public.question_options ENABLE ROW LEVEL SECURITY;
CREATE POLICY saas_catalog_read ON public.question_options FOR SELECT USING (
 EXISTS (SELECT 1 FROM public.question_versions v WHERE v.id=question_options.version_id));
CREATE POLICY saas_catalog_editor ON public.question_options FOR ALL
 USING (public.app_is_editor()) WITH CHECK (public.app_is_editor());

ALTER TABLE public.question_assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY saas_catalog_read ON public.question_assets FOR SELECT USING (
 EXISTS (SELECT 1 FROM public.question_versions v WHERE v.id=question_assets.version_id));
CREATE POLICY saas_catalog_editor ON public.question_assets FOR ALL
 USING (public.app_is_editor()) WITH CHECK (public.app_is_editor());

ALTER TABLE public.case_studies ENABLE ROW LEVEL SECURITY;
CREATE POLICY saas_catalog_read ON public.case_studies FOR SELECT
 USING (status='published' AND license_status='authorized' AND public.app_has_certification_access(certification_id));
CREATE POLICY saas_catalog_editor ON public.case_studies FOR ALL
 USING (public.app_is_editor()) WITH CHECK (public.app_is_editor());
