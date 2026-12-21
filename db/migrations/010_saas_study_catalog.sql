-- Commercial study catalogue. No inherited personal content is made public.
CREATE TABLE public.study_materials (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 certification_id smallint NOT NULL REFERENCES public.certifications(id),
 assigned_user_id bigint REFERENCES public.users(id),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 summary text NOT NULL DEFAULT '' CHECK(length(summary)<=2000),
 kind text NOT NULL CHECK(kind IN ('guide','reference','lesson','lab')),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','retired')),
 license_status text NOT NULL DEFAULT 'unreviewed' CHECK(license_status IN ('unreviewed','authorized','restricted','rejected')),
 license_note text,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(status<>'published' OR (license_status='authorized' AND nullif(btrim(license_note),'') IS NOT NULL))
);
CREATE INDEX study_materials_cert_ix ON public.study_materials(certification_id,assigned_user_id,status);
CREATE TABLE public.study_material_contents (
 material_id uuid PRIMARY KEY REFERENCES public.study_materials(id) ON DELETE CASCADE,
 body_text text,
 file_data bytea,
 mime_type text,
 CHECK ((body_text IS NOT NULL AND length(body_text) BETWEEN 1 AND 200000 AND file_data IS NULL AND mime_type IS NULL)
  OR (body_text IS NULL AND file_data IS NOT NULL AND mime_type IS NOT NULL AND mime_type='application/pdf' AND octet_length(file_data) BETWEEN 5 AND 10485760))
);
CREATE TABLE public.study_material_progress (
 user_id bigint NOT NULL REFERENCES public.users(id),
 material_id uuid NOT NULL REFERENCES public.study_materials(id),
 completed boolean NOT NULL DEFAULT false,
 notes text NOT NULL DEFAULT '' CHECK(length(notes)<=10000),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,material_id)
);
CREATE TABLE public.certification_notes (
 user_id bigint NOT NULL REFERENCES public.users(id),
 certification_id smallint NOT NULL REFERENCES public.certifications(id),
 note_text text NOT NULL DEFAULT '' CHECK(length(note_text)<=100000),
 version bigint NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,certification_id)
);
ALTER TABLE public.study_materials ENABLE ROW LEVEL SECURITY;
CREATE POLICY material_read ON public.study_materials FOR SELECT USING
 (status='published' AND license_status='authorized' AND public.app_has_certification_access(certification_id)
 AND (assigned_user_id IS NULL OR assigned_user_id=public.app_user_id()));
ALTER TABLE public.study_material_contents ENABLE ROW LEVEL SECURITY;
CREATE POLICY material_content_read ON public.study_material_contents FOR SELECT USING
 (EXISTS(SELECT 1 FROM public.study_materials m WHERE m.id=material_id));
ALTER TABLE public.study_material_progress ENABLE ROW LEVEL SECURITY;
CREATE POLICY material_progress_own ON public.study_material_progress USING
 (user_id=public.app_user_id() AND EXISTS(SELECT 1 FROM public.study_materials m WHERE m.id=material_id))
 WITH CHECK(user_id=public.app_user_id() AND EXISTS(SELECT 1 FROM public.study_materials m WHERE m.id=material_id));
ALTER TABLE public.certification_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY cert_notes_own ON public.certification_notes USING
 (user_id=public.app_user_id() AND public.app_has_certification_access(certification_id))
 WITH CHECK(user_id=public.app_user_id() AND public.app_has_certification_access(certification_id));

-- Explicit review needed for all pre-commercial approvals (which previously could
-- be inferred from a source string). Preserve records, versions and history.
UPDATE public.questions SET license_status='unreviewed',status=CASE WHEN status='published' THEN 'review' ELSE status END WHERE license_status='authorized';
UPDATE public.case_studies SET license_status='unreviewed' WHERE license_status='authorized';

-- Old Drive catalogue is not a commercial data source. Filter even direct DB
-- reads by mapped entitlement, and revoke sensitive identifiers from runtime.
ALTER TABLE courses.course_certifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY course_mapping_read ON courses.course_certifications FOR SELECT
 USING(public.app_has_certification_access(certification_id));
ALTER TABLE courses.courses ENABLE ROW LEVEL SECURITY;
CREATE POLICY course_read ON courses.courses FOR SELECT USING(public.app_has_course_access(course_id));
ALTER TABLE courses.tracks ENABLE ROW LEVEL SECURITY;
CREATE POLICY course_read ON courses.tracks FOR SELECT USING(public.app_has_course_access(course_id));
ALTER TABLE courses.modules ENABLE ROW LEVEL SECURITY;
CREATE POLICY course_read ON courses.modules FOR SELECT USING(public.app_has_course_access(course_id));
ALTER TABLE courses.lessons ENABLE ROW LEVEL SECURITY;
CREATE POLICY course_read ON courses.lessons FOR SELECT USING(EXISTS(SELECT 1 FROM courses.modules m WHERE m.module_id=lessons.module_id));
ALTER TABLE courses.materials ENABLE ROW LEVEL SECURITY;
CREATE POLICY course_read ON courses.materials FOR SELECT USING(EXISTS(SELECT 1 FROM courses.modules m WHERE m.module_id=materials.module_id));

-- Imported image staging is inaccessible without an approved question and cert.
ALTER TABLE public.certiace_media ENABLE ROW LEVEL SECURITY;
CREATE POLICY media_editor ON public.certiace_media FOR ALL USING(public.app_is_editor()) WITH CHECK(public.app_is_editor());
CREATE POLICY media_read ON public.certiace_media FOR SELECT USING(EXISTS(
 SELECT 1 FROM public.certifications c JOIN public.question_certifications qc ON qc.certification_id=c.id
 JOIN public.questions q ON q.id=qc.question_id JOIN public.question_assets a ON a.version_id=q.current_version_id
 WHERE c.code=certiace_media.exam AND public.app_has_certification_access(c.id)
 AND q.status='published' AND q.license_status='authorized'
 AND a.storage_uri='/api/questions/certiace?asset='||certiace_media.asset_key::text));
ALTER TABLE public.certiace_import_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_log_editor ON public.certiace_import_log FOR ALL USING(public.app_is_editor()) WITH CHECK(public.app_is_editor());

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_app') THEN
   GRANT SELECT ON public.study_materials,public.study_material_contents TO revisao_app;
   GRANT SELECT,INSERT,UPDATE ON public.study_material_progress,public.certification_notes TO revisao_app;
   REVOKE SELECT ON courses.courses,courses.modules,courses.lessons,courses.materials FROM revisao_app;
   GRANT SELECT(course_id,title,created_at,updated_at) ON courses.courses TO revisao_app;
   GRANT SELECT(module_id,course_id,track_number,module_number,title) ON courses.modules TO revisao_app;
   GRANT SELECT(lesson_id,module_id,sort_order,title,size_bytes) ON courses.lessons TO revisao_app;
   GRANT SELECT(material_id,module_id,lesson_id,title,mime_type,extension,size_bytes,is_reference) ON courses.materials TO revisao_app;
 END IF;
END $$;

-- Deduplicated questions can belong to several certifications, but the student's
-- progress must not carry over between them. Keep the old table intact as history.
CREATE TABLE public.certification_question_progress (
 user_id bigint NOT NULL REFERENCES public.users(id),
 certification_id smallint NOT NULL REFERENCES public.certifications(id),
 question_id bigint NOT NULL REFERENCES public.questions(id),
 status text NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','acertei','errei')),
 favorite boolean NOT NULL DEFAULT false,
 discarded_options text[] NOT NULL DEFAULT '{}',
 last_reviewed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,certification_id,question_id),
 FOREIGN KEY(question_id,certification_id) REFERENCES public.question_certifications(question_id,certification_id)
);
CREATE TRIGGER cert_question_progress_updated BEFORE UPDATE ON public.certification_question_progress
 FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
INSERT INTO public.certification_question_progress(user_id,certification_id,question_id,status,last_reviewed_at)
SELECT DISTINCT ON (a.user_id,a.certification_id,a.question_id) a.user_id,a.certification_id,a.question_id,
 CASE WHEN a.is_correct THEN 'acertei' ELSE 'errei' END,a.answered_at
FROM public.question_attempts a JOIN public.question_certifications qc
 ON qc.question_id=a.question_id AND qc.certification_id=a.certification_id
ORDER BY a.user_id,a.certification_id,a.question_id,a.answered_at DESC,a.id DESC;
ALTER TABLE public.certification_question_progress ENABLE ROW LEVEL SECURITY;
CREATE POLICY cert_question_progress_own ON public.certification_question_progress USING
 (user_id=public.app_user_id() AND public.app_has_certification_access(certification_id)
 AND EXISTS(SELECT 1 FROM public.questions q WHERE q.id=question_id AND q.status='published' AND q.license_status='authorized'))
 WITH CHECK(user_id=public.app_user_id() AND public.app_has_certification_access(certification_id)
 AND EXISTS(SELECT 1 FROM public.questions q WHERE q.id=question_id AND q.status='published' AND q.license_status='authorized'));
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_app') THEN
  GRANT SELECT,INSERT,UPDATE ON public.certification_question_progress TO revisao_app;
  REVOKE ALL ON public.user_questions FROM revisao_app;
 END IF;
END $$;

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
LEFT JOIN public.certification_question_progress uq ON uq.user_id=u.id AND uq.question_id=q.id AND uq.certification_id=c.id
LEFT JOIN public.question_attempts a ON a.user_id=u.id AND a.question_id=q.id AND a.certification_id=c.id
WHERE u.id=public.app_user_id()
GROUP BY u.handle,u.id,c.code,q.id,t.name,d.code,qv.question_type,q.origin,qv.difficulty,uq.status;
